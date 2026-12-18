import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitBillboardMaterial } from './overlay.material.js';

const CAPACITY = 28;
const TAU = Math.PI * 2;
const STYLES = ['none', 'sparkles', 'hearts', 'bubbles', 'petals'];
const COUNTS = [0, 28, 24, 24, 28];
const NO_RAYCAST = () => {};

// White artwork carries alpha; the batch supplies each particle's pastel tint.
function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4 - Math.PI / 2;
    const radius = i % 2 ? 13 : 49;
    const x = 64 + Math.cos(angle) * radius;
    const y = 64 + Math.sin(angle) * radius;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(192, 109);
  ctx.bezierCurveTo(111, 60, 151, 5, 192, 38);
  ctx.bezierCurveTo(233, 5, 273, 60, 192, 109);
  ctx.closePath();
  ctx.fill();

  // A faint interior, a bright rim and two highlights read as soap bubbles.
  const glow = ctx.createRadialGradient(308, 43, 3, 320, 64, 48);
  glow.addColorStop(0, 'rgba(255,255,255,0.12)');
  glow.addColorStop(0.8, 'rgba(255,255,255,0.035)');
  glow.addColorStop(1, 'rgba(255,255,255,0.24)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(320, 64, 47, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(320, 64, 47, 0, TAU); ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(320, 64, 36, Math.PI * 1.12, Math.PI * 1.43); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.beginPath(); ctx.arc(343, 88, 4, 0, TAU); ctx.fill();

  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(448, 15);
  ctx.bezierCurveTo(503, 36, 495, 95, 448, 113);
  ctx.bezierCurveTo(401, 95, 393, 36, 448, 15);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(448, 99); ctx.quadraticCurveTo(432, 61, 448, 30); ctx.stroke();

  const texture = linearMipmap(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  linearMipmap(texture);
  return texture;
}

/** Ambient world-space ornaments, independent of facial decals and physics.
 * Call update after the body's physics step and before rendering/capturing.
 */
export class JellyEffects {
  constructor(scene, camera) {
    this.camera = camera;
    this._style = 'none';
    this._styleIndex = 0;
    this._time = 0;
    this._disposed = false;
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.halfExtent = new THREE.Vector3();
    this.positions = new Float32Array(CAPACITY * 4 * 3);
    this.colors = new Float32Array(CAPACITY * 4 * 4);
    this.uvs = new Float32Array(CAPACITY * 4 * 2);
    const indices = new Uint16Array(CAPACITY * 6);
    for (let i = 0; i < CAPACITY; i++) {
      const v = i * 4, j = i * 6;
      indices[j] = v; indices[j + 1] = v + 1; indices[j + 2] = v + 2;
      indices[j + 3] = v; indices[j + 4] = v + 2; indices[j + 5] = v + 3;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.setDrawRange(0, 0);
    this.texture = makeAtlas();
    this.material = makeLitBillboardMaterial({
      map: this.texture, vertexColors: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'jellyEffects';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = NO_RAYCAST;
    scene.add(this.mesh);
    // Construct colors once; update only copies their linear RGB components.
    this._palette = [
      new THREE.Color('#fff2a8'), new THREE.Color('#ffe0ec'), new THREE.Color('#fff9df'),
      new THREE.Color('#ff9fc7'), new THREE.Color('#ffc4dc'), new THREE.Color('#ffb0bf'),
      new THREE.Color('#c7f5ff'), new THREE.Color('#e7d7ff'), new THREE.Color('#d9fff2'),
      new THREE.Color('#ffbfd6'), new THREE.Color('#ffe0e9'), new THREE.Color('#fff0d1'),
    ];
  }

  get style() { return this._style; }

  setStyle(style) {
    if (this._disposed) return;
    const index = STYLES.indexOf(style);
    const next = index < 0 ? 0 : index;
    if (this._styleIndex === next) return;
    this._styleIndex = next;
    this._style = STYLES[next];
    this._time = 0;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, COUNTS[next] * 6);
    if (!next) return;
    // Half-pixel inset prevents neighboring atlas cells leaking at their edges.
    const left = ((next - 1) * 128 + 0.5) / 512;
    const right = (next * 128 - 0.5) / 512;
    for (let i = 0; i < COUNTS[next]; i++) {
      const j = i * 8;
      this.uvs[j] = left; this.uvs[j + 1] = 0.5 / 128;
      this.uvs[j + 2] = right; this.uvs[j + 3] = 0.5 / 128;
      this.uvs[j + 4] = right; this.uvs[j + 5] = 127.5 / 128;
      this.uvs[j + 6] = left; this.uvs[j + 7] = 127.5 / 128;
    }
    this.geometry.attributes.uv.needsUpdate = true;
  }

  // Solver nodes are local to the group's coordinate frame. Read their current
  // extent, including stretched/tilted bodies, without touching solver state.
  _measure(body) {
    const group = body.group;
    group.updateWorldMatrix(true, false);
    const m = group.matrixWorld.elements;
    const nodes = body.solver?.x;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if (nodes && nodes.length >= 3) {
      for (let i = 0; i + 2 < nodes.length; i += 3) {
        const x = nodes[i], y = nodes[i + 1], z = nodes[i + 2];
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (!Number.isFinite(wx + wy + wz)) continue;
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
    if (minX === Infinity) {
      const radius = body.bodyRadius || 3.2;
      const height = body.physProfile?.height || body.heightRange || radius * 1.5;
      const bottom = body.bottomY ?? -height * 0.5;
      // The same path also supports integrations without an exposed solver.
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? radius : -radius;
        const y = i & 2 ? bottom + height : bottom;
        const z = i & 4 ? radius : -radius;
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
    this.center.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    this.halfExtent.set((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5);
  }

  update(dt, body, reducedMotion = false) {
    if (this._disposed) return;
    if (!this._styleIndex || reducedMotion || !body?.group || body.group.visible === false) {
      this.mesh.visible = false;
      return;
    }
    if (Number.isFinite(dt) && dt > 0) this._time = (this._time + Math.min(dt, 0.1)) % 3600;
    this._measure(body);
    this.camera.updateWorldMatrix(true, false);
    const m = this.camera.matrixWorld.elements;
    this.right.set(m[0], m[1], m[2]).normalize();
    this.up.set(m[4], m[5], m[6]).normalize();
    this.forward.set(m[8], m[9], m[10]).normalize();
    const r = this.right, u = this.up, f = this.forward, h = this.halfExtent;
    const halfW = Math.max(0.05, Math.abs(r.x) * h.x + Math.abs(r.y) * h.y + Math.abs(r.z) * h.z);
    const halfH = Math.max(0.05, Math.abs(u.x) * h.x + Math.abs(u.y) * h.y + Math.abs(u.z) * h.z);
    const depth = Math.abs(f.x) * h.x + Math.abs(f.y) * h.y + Math.abs(f.z) * h.z;
    const unit = Math.max(0.1, Math.min(halfW, halfH));
    const t = this._time, style = this._styleIndex, count = COUNTS[style];
    for (let i = 0; i < count; i++) {
      const seed = ((i * 0.61803398875) % 1);
      const phase = seed * TAU;
      let x, y, z, angle, width, height, alpha;
      const size = unit * (0.14 + (i % 4) * 0.025);
      if (style === 1) {
        const orbit = i * TAU / count + t * (i % 2 ? 0.18 : -0.14);
        const ring = 1.14 + (i % 3) * 0.09;
        x = Math.cos(orbit) * (halfW * ring + size);
        y = Math.sin(orbit) * (halfH * ring + size) + Math.sin(t * 1.1 + phase) * unit * 0.06;
        z = Math.sin(orbit * 2 + phase) * depth * 0.25;
        const twinkle = 0.5 + 0.5 * Math.sin(t * (2.1 + seed) + phase);
        width = height = size * (0.65 + twinkle * 0.6);
        angle = phase * 0.15 + t * (i % 2 ? 0.22 : -0.22);
        alpha = 0.25 + twinkle * 0.65;
      } else {
        const speed = style === 2 ? 0.13 : style === 3 ? 0.095 : 0.085;
        const cycle = (seed + t * speed) % 1;
        const side = i % 2 ? 1 : -1;
        const sway = Math.sin(t * (0.65 + seed * 0.4) + phase);
        // Side lanes leave the face and main silhouette clear. Every sixth
        // particle crosses above the crown for a loose, continuous halo.
        x = side * (halfW + size + unit * (0.13 + (i % 3) * 0.13 + sway * 0.09));
        y = (cycle * 2.55 - 1.05) * halfH;
        if (i % 6 === 0) {
          x = Math.sin(phase + t * 0.2) * halfW * 0.85;
          y = halfH + unit * (0.25 + cycle * 0.65);
        }
        z = Math.sin(phase + t * 0.3) * depth * 0.35;
        alpha = Math.min(1, cycle * 8, (1 - cycle) * 8);
        angle = sway * 0.16;
        width = height = size * 1.45;
        if (style === 2) {
          x += side * cycle * unit * 0.15;
          alpha *= 0.8;
          width *= 0.85 + cycle * 0.2;
          height = width;
        } else if (style === 3) {
          width = height = size * (1.4 + cycle * 0.9);
          alpha *= 0.68;
          angle = 0;
        } else {
          y = -y + halfH * 0.35;
          x += Math.sin(t * 1.6 + phase) * unit * 0.12;
          angle = phase + t * (i % 2 ? 0.65 : -0.55);
          width = size * (0.32 + 0.68 * Math.abs(Math.cos(t * 1.8 + phase)));
          height = size * 1.55;
          alpha *= 0.85;
        }
      }
      const wx = this.center.x + r.x * x + u.x * y + f.x * z;
      const wy = this.center.y + r.y * x + u.y * y + f.y * z;
      const wz = this.center.z + r.z * x + u.z * y + f.z * z;
      const c = Math.cos(angle), s = Math.sin(angle);
      const color = this._palette[(style - 1) * 3 + i % 3];
      for (let k = 0; k < 4; k++) {
        const dx = (k === 0 || k === 3 ? -0.5 : 0.5) * width;
        const dy = (k < 2 ? -0.5 : 0.5) * height;
        const rx = dx * c - dy * s, ry = dx * s + dy * c;
        const p = (i * 4 + k) * 3, q = (i * 4 + k) * 4;
        this.positions[p] = wx + r.x * rx + u.x * ry;
        this.positions[p + 1] = wy + r.y * rx + u.y * ry;
        this.positions[p + 2] = wz + r.z * rx + u.z * ry;
        this.colors[q] = color.r; this.colors[q + 1] = color.g;
        this.colors[q + 2] = color.b; this.colors[q + 3] = alpha;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.mesh.visible = true;
  }

  clear() {
    if (this._disposed) return;
    this.setStyle('none');
    this._time = 0;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }

  dispose() {
    if (this._disposed) return;
    this.clear();
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this._disposed = true;
  }
}
