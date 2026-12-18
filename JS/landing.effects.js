import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitBillboardMaterial } from './overlay.material.js';

const CAPACITY = 64;
const CELLS = 4;
const MIN_IMPACT = 0.35;
const PALETTE = ['#fff3df', '#e3f5f0', '#ffe29a', '#ffc4de', '#decaff'];
const clamp01 = (value) => Math.max(0, Math.min(1, value));

// Shape-only atlas: puffy dust, a tiny star, a dizzy spiral and a squash chip.
// Each cell has a transparent border, so linear filtering cannot bleed its neighbour.
function makeLandingAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(12, 45);
  ctx.bezierCurveTo(2, 42, 4, 28, 15, 27);
  ctx.bezierCurveTo(13, 10, 34, 7, 39, 22);
  ctx.bezierCurveTo(53, 15, 61, 29, 54, 38);
  ctx.bezierCurveTo(60, 49, 42, 55, 35, 49);
  ctx.bezierCurveTo(25, 55, 15, 52, 12, 45);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? 10 : 22;
    const x = 96 + Math.cos(a) * r, y = 32 + Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.lineWidth = 3; ctx.stroke(); ctx.fill();
  ctx.beginPath(); ctx.lineWidth = 4.5;
  for (let i = 0; i <= 72; i++) {
    const t = i / 72, a = t * Math.PI * 4.3, r = 2 + 20 * t;
    const x = 160 + Math.cos(a) * r, y = 32 + Math.sin(a) * r * 0.84;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(207, 46); ctx.quadraticCurveTo(205, 41, 212, 29);
  ctx.lineTo(226, 11); ctx.quadraticCurveTo(231, 6, 234, 12);
  ctx.lineTo(242, 34); ctx.quadraticCurveTo(244, 40, 237, 42);
  ctx.lineTo(214, 49); ctx.quadraticCurveTo(209, 51, 207, 46);
  ctx.closePath(); ctx.fill();
  return canvas;
}

/** One burst per released grab. Call arm(body) after release(), then land() only
 * from the body's real 'land' impact callback. A fresh lastLandAt is required;
 * taps, stale impacts, entrance animations and subsequent bounces cannot trigger it.
 * Call clear() on a new grab/model reset, and update() each rendered frame. */
export class LandingEffects {
  constructor(scene, camera) {
    this.camera = camera;
    this.body = null;
    this.armed = false;
    this.age = 0;
    this.waitAge = 0;
    this.count = 0;
    this.disposed = false;
    this.landAt = null;
    this.palette = PALETTE.map((hex) => new THREE.Color(hex));
    // Both the GPU buffers and simulation records are reused for every landing.
    this.particles = Array.from({ length: CAPACITY }, () => ({}));
    this.point = new THREE.Vector3();
    this.contact = new THREE.Vector3();
    this.contactRadius = 0;
    this.supportY = 0;
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.texture = linearMipmap(new THREE.CanvasTexture(makeLandingAtlas()));
    this.texture.colorSpace = THREE.SRGBColorSpace;
    linearMipmap(this.texture);
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(CAPACITY * 12);
    this.colors = new Float32Array(CAPACITY * 16);
    this.uvs = new Float32Array(CAPACITY * 8);
    const indices = [];
    for (let i = 0; i < CAPACITY; i++) {
      const n = i * 4;
      indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setIndex(indices);
    this.geometry.setDrawRange(0, 0);
    this.material = makeLitBillboardMaterial({
      map: this.texture, vertexColors: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'jellyLandingEffects';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    scene.add(this.mesh);
  }

  clear() {
    this.body = null;
    this.armed = false;
    this.count = 0;
    this.age = 0;
    this.waitAge = 0;
    this.landAt = null;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }

  arm(body, reducedMotion = false) {
    this.clear();
    if (this.disposed || !body || body.isDragging || reducedMotion) return false;
    this.body = body;
    this.landAt = body.lastLandAt;
    this.armed = true;
    return true;
  }

  // Find the lowest solved nodes in world space, then average the patch close to
  // that support plane. This follows tilted / deformed bodies and floor landings
  // outside the plate, without estimating contact from the model's origin.
  _findContact(body) {
    const solver = body.solver;
    const support = body._activeGroundTop ?? body.plateTopWorldY ?? body.floorY;
    if (!solver?.x || !(solver.nodeCount > 0) || !Number.isFinite(support)) return false;
    body.group.updateWorldMatrix(true, false);
    const matrix = body.group.matrixWorld, nodes = solver.x;
    let bottom = Infinity;
    for (let i = 0; i < solver.nodeCount; i++) {
      this.point.set(nodes[i * 3], nodes[i * 3 + 1], nodes[i * 3 + 2]).applyMatrix4(matrix);
      bottom = Math.min(bottom, this.point.y);
    }
    // Also reject an externally forwarded impact while this body is still aloft.
    if (!Number.isFinite(bottom) || bottom - support > 0.16) return false;
    const band = Math.min(0.12, Math.max(0.035, Math.abs(body.group.scale.y) * 0.08));
    let count = 0, x = 0, z = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < solver.nodeCount; i++) {
      this.point.set(nodes[i * 3], nodes[i * 3 + 1], nodes[i * 3 + 2]).applyMatrix4(matrix);
      if (this.point.y > bottom + band) continue;
      x += this.point.x; z += this.point.z; count++;
      minX = Math.min(minX, this.point.x); maxX = Math.max(maxX, this.point.x);
      minZ = Math.min(minZ, this.point.z); maxZ = Math.max(maxZ, this.point.z);
    }
    if (!count) return false;
    this.contact.set(x / count, support, z / count);
    const radius = (body.bodyRadius || 3.2) * Math.abs(body.group.scale.x);
    this.contactRadius = Math.min(radius, Math.max(radius * 0.20, Math.hypot(maxX - minX, maxZ - minZ) * 0.40));
    this.supportY = support;
    return true;
  }

  land(body, strength, reducedMotion = false) {
    if (this.disposed) return false;
    if (reducedMotion) { this.clear(); return false; }
    if (!this.armed || body !== this.body || body.isDragging) return false;
    const stamp = body.lastLandAt;
    if (!Number.isFinite(stamp) || stamp === this.landAt) return false;
    // The first real contact consumes the release, including a gentle touchdown.
    // Its later bounce must not unexpectedly become a second burst.
    this.armed = false;
    if (!Number.isFinite(strength) || strength < MIN_IMPACT || !this._findContact(body)) {
      this.clear(); return false;
    }
    const power = clamp01((strength - MIN_IMPACT) / 0.85);
    const scale = Math.abs(body.group.scale.x);
    const unit = Math.min(0.50, Math.max(0.16, (body.bodyRadius || 3.2) * scale * 0.12));
    this.count = Math.min(CAPACITY, 20 + Math.round(power * 32));
    this.age = 0;
    for (let i = 0; i < this.count; i++) {
      const p = this.particles[i], a = i * 2.399963229728653;
      const shape = i % 8 < 4 ? 0 : i % 8 < 6 ? 1 : i % 8 === 6 ? 2 : 3;
      const radius = this.contactRadius * (0.72 + (i % 3) * 0.13);
      const speed = unit * (shape === 0 ? 2.5 : 2.0) * (1 + power * 1.4);
      p.shape = shape;
      p.color = this.palette[shape === 0 ? i % 2 : shape === 1 ? 2 : shape === 2 ? 4 : 3];
      p.x = this.contact.x + Math.cos(a) * radius;
      p.z = this.contact.z + Math.sin(a) * radius;
      p.y = this.supportY + unit * (shape === 0 ? 0.50 : 0.75);
      p.vx = Math.cos(a) * speed; p.vz = Math.sin(a) * speed;
      p.vy = unit * (shape === 0 ? 0.65 : 2.5 + (i % 3) * 0.45) * (1 + power * 0.65);
      p.size = unit * (shape === 0 ? 1.5 + (i % 3) * 0.17 : shape === 2 ? 1.05 : 0.62 + (i % 3) * 0.10);
      p.angle = shape === 0 ? (i % 3 - 1) * 0.15 : a;
      p.spin = (i % 2 ? -1 : 1) * (shape === 0 ? 0.16 : shape === 2 ? 3.8 : 2.2);
      p.delay = shape === 0 ? (i % 3) * 0.015 : 0.045 + (i % 3) * 0.025;
      p.life = (shape === 0 ? 0.62 : 0.80) + power * 0.16 + (i % 3) * 0.045;
      const u = shape / CELLS, u1 = (shape + 1) / CELLS;
      this.uvs.set([u, 0, u1, 0, u1, 1, u, 1], i * 8);
    }
    this.geometry.attributes.uv.needsUpdate = true;
    this.geometry.setDrawRange(0, this.count * 6);
    // Populate positions before making the mesh visible, even if the caller
    // renders immediately after its collision callback.
    this.update(0, body, false);
    return true;
  }

  update(dt, body, reducedMotion = false) {
    if (this.disposed || !this.body) return;
    if (body !== this.body || body.isDragging || reducedMotion) { this.clear(); return; }
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (this.armed) {
      this.waitAge += step;
      if (this.waitAge > 12) this.clear();
      return;
    }
    if (!this.count) return;
    this.age += step;
    this.camera.updateWorldMatrix(true, false);
    const m = this.camera.matrixWorld.elements;
    this.right.set(m[0], m[1], m[2]); this.up.set(m[4], m[5], m[6]);
    let alive = false;
    for (let i = 0; i < this.count; i++) {
      const p = this.particles[i], t = Math.max(0, this.age - p.delay);
      const progress = clamp01(t / p.life);
      const active = this.age >= p.delay && t < p.life;
      const opacity = active ? Math.min(1, t / 0.045) * (1 - progress) ** 1.5 * (p.shape === 0 ? 0.72 : 0.95) : 0;
      alive ||= this.age < p.delay + p.life;
      const bloom = Math.sin(Math.min(1, t / 0.14) * Math.PI / 2);
      const size = p.size * (0.36 + bloom * 0.64) * (p.shape === 0 ? 1 + progress * 0.65 : 1 - progress * 0.22);
      const angle = p.angle + t * p.spin, c = Math.cos(angle), s = Math.sin(angle);
      // Soft drag makes the puffs stop quickly; stars arc up and drop a little.
      const travel = (1 - Math.exp(-3.2 * t)) / 3.2;
      const x = p.x + p.vx * travel, z = p.z + p.vz * travel;
      const y = Math.max(this.supportY + size * 0.52,
        p.y + p.vy * t - (p.shape === 0 ? 0 : p.size * 1.6 * t * t));
      for (let k = 0; k < 4; k++) {
        const dx = (k === 0 || k === 3 ? -0.5 : 0.5) * size * (p.shape === 0 ? 1.3 : 1);
        const dy = (k < 2 ? -0.5 : 0.5) * size * (p.shape === 0 ? 0.78 : 1);
        const rx = dx * c - dy * s, ry = dx * s + dy * c;
        const j = i * 12 + k * 3, q = i * 16 + k * 4;
        this.positions[j] = x + this.right.x * rx + this.up.x * ry;
        this.positions[j + 1] = y + this.right.y * rx + this.up.y * ry;
        this.positions[j + 2] = z + this.right.z * rx + this.up.z * ry;
        this.colors[q] = p.color.r; this.colors[q + 1] = p.color.g;
        this.colors[q + 2] = p.color.b; this.colors[q + 3] = opacity;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.mesh.visible = alive;
    if (!alive) this.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.clear(); this.mesh.removeFromParent();
    this.geometry.dispose(); this.material.dispose(); this.texture.dispose();
    this.disposed = true;
  }
}
