import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitOverlayMaterial } from './overlay.material.js';

const CAPACITY = 48;

function makeWetTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  // A soft, irregular film, not a hard circular decal.
  const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 56);
  gradient.addColorStop(0, 'rgba(175,175,175,0.72)');
  gradient.addColorStop(.72, 'rgba(190,190,190,0.50)');
  gradient.addColorStop(1, 'rgba(190,190,190,0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  for (let i = 0; i <= 96; i++) {
    const a = i / 96 * Math.PI * 2;
    const r = 48 + Math.sin(a * 3) * 4 + Math.cos(a * 5) * 3;
    const x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r * .86;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  const texture = linearMipmap(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  const n = canvas.width;
  const heights = new Float32Array(n * n);
  // A smooth meniscus around a nearly flat film. No fake craters or ripples.
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (x - 64) / 49, dy = (y - 64) / 42;
    const angle = Math.atan2(dy, dx);
    const radius = Math.hypot(dx, dy) / (1 + .06 * Math.sin(angle * 3) + .04 * Math.cos(angle * 5));
    const t = Math.max(0, Math.min(1, (1 - radius) / .2));
    heights[y * n + x] = t * t * (3 - 2 * t);
  }
  const makeData = (sample) => {
    const data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const rgb = sample(x, y);
      data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
    }
    const map = linearMipmap(new THREE.DataTexture(data, n, n));
    // Match CanvasTexture UV orientation; data maps must stay linear.
    map.flipY = true; map.colorSpace = THREE.NoColorSpace; map.needsUpdate = true;
    return map;
  };
  const heightAt = (x, y) => heights[Math.max(0, Math.min(n - 1, y)) * n + Math.max(0, Math.min(n - 1, x))];
  const height = makeData((x, y) => { const h = Math.round(heightAt(x, y) * 255); return [h, h, h]; });
  const normal = makeData((x, y) => {
    const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * 2;
    const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * 2;
    const length = Math.hypot(dx, dy, 1);
    return [Math.round((.5 - dx / length * .5) * 255), Math.round((.5 + dy / length * .5) * 255), Math.round((.5 + .5 / length) * 255)];
  });
  const roughness = makeData((x, y) => {
    const wet = heightAt(x, y);
    const r = Math.round((.85 * (1 - wet) + .16 * wet) * 255);
    return [r, r, r];
  });
  return { texture, height, normal, roughness };

}

/** Marks are attached to their supporting surface, never to the moving jelly. */
export class WetFootprints {
  constructor({ plate, room, config = {} }) {
    this.plate = plate; this.room = room; this.config = config;
    this.tint = new THREE.Color(); this.hsl = {};
    this.enabled = true; this.disposed = false; this.last = null; this.body = null;
    this.maps = makeWetTexture();
    this.texture = this.maps.texture;
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.beadGeometry = new THREE.SphereGeometry(1, 10, 6);
    this.point = new THREE.Vector3();
    this.plateGroup = new THREE.Group(); this.plateGroup.name = 'jellyPlateWetTrail';
    this.floorGroup = new THREE.Group(); this.floorGroup.name = 'jellyFloorWetTrail';
    plate.add(this.plateGroup); room.group.add(this.floorGroup);
    this.records = [];
    for (const parent of [this.plateGroup, this.floorGroup]) {
      for (let i = 0; i < CAPACITY; i++) {
        const group = new THREE.Group(); group.visible = false; parent.add(group);
        const material = makeLitOverlayMaterial({ map: this.texture, roughness: 1,
          normalMap: this.maps.normal, normalScale: new THREE.Vector2(.6, .6),
          roughnessMap: this.maps.roughness,
          envMapIntensity: .85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const stain = new THREE.Mesh(this.geometry, material);
        stain.rotation.x = -Math.PI / 2; stain.raycast = () => {}; group.add(stain);
        const beadMaterial = new THREE.MeshPhysicalNodeMaterial({ color: 0xc6e7ed,
          roughness: .08, metalness: 0, clearcoat: 1, transparent: true, opacity: .72, depthWrite: false });
        const beads = [];
        for (let j = 0; j < 3; j++) {
          const bead = new THREE.Mesh(this.beadGeometry, beadMaterial);
          bead.raycast = () => {}; group.add(bead); beads.push(bead);
        }
        this.records.push({ group, stain, beads, material, beadMaterial, age: 0, life: 16, parent });
      }
    }
    this.indices = [0, 0];
    this.depositCount = 0;
  }

  clear() {
    this.last = null; this.body = null; this.depositCount = 0;
    for (const r of this.records) r.group.visible = false;
  }

  setEnabled(value) { this.enabled = value !== false; if (!this.enabled) this.clear(); }

  _contact(body) {
    const solver = body?.solver, nodes = solver?.x;
    const support = body?._activeGroundTop;
    if (!nodes || !solver.nodeCount || !Number.isFinite(support)) return null;
    body.group.updateWorldMatrix(true, false);
    const p = this.point, matrix = body.group.matrixWorld;
    let bottom = Infinity;
    for (let i = 0; i < solver.nodeCount; i++) {
      p.fromArray(nodes, i * 3).applyMatrix4(matrix);
      bottom = Math.min(bottom, p.y);
    }
    if (!Number.isFinite(bottom) || bottom - support > .18 || bottom < support - .3) return null;
    const band = Math.min(.14, Math.max(.04, Math.abs(body.group.scale.y) * .09));
    let n = 0, x = 0, z = 0, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < solver.nodeCount; i++) {
      p.fromArray(nodes, i * 3).applyMatrix4(matrix);
      if (p.y > bottom + band) continue;
      x += p.x; z += p.z; n++;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    if (!n) return null;
    const radius = (body.bodyRadius || 3.2) * Math.abs(body.group.scale.x);
    return { x: x / n, y: support, z: z / n,
      radius: Math.min(radius, Math.max(radius * .22, Math.hypot(maxX - minX, maxZ - minZ) * .42)) };
  }

  _wetProfile() {
    // jellyWater is the existing 0..100 artistic material control, not a
    // measured free-water fraction. Keep this coupling visual and bounded.
    const value = Number.isFinite(this.config.jellyWater) ? this.config.jellyWater : 23;
    const water = Math.max(0, Math.min(100, value)) / 100;
    const amount = Math.min(1.6, Math.sqrt(water / .23));
    return { water, radius: .65 + .35 * amount,
      opacity: .72 * Math.min(1.2, amount), normal: .6 * Math.min(1.3, amount),
      life: 8 + 20 * amount, spacing: 1.5 - .5 * Math.min(1.5, amount),
      beadEvery: Math.max(2, Math.round(7 - 3 * amount)) };
  }

  _waterColor() {
    const cfg = this.config;
    if (cfg.wetColorMode === 'custom') return this.tint.set(cfg.wetColor || '#a9c9d1');
    // Pale tinted moisture, not opaque juice: body 80%, topping 20%.
    this.tint.copy(cfg.colorMode === 'solid' && cfg.solidColor?.isColor ? cfg.solidColor : (cfg.colorBody?.isColor ? cfg.colorBody : new THREE.Color('#fff8f0')));
    if (cfg.colorMode !== 'solid' && cfg.colorTop?.isColor) this.tint.lerp(cfg.colorTop, .2);
    this.tint.getHSL(this.hsl);
    this.tint.setHSL(this.hsl.h, Math.min(.28, this.hsl.s * .4), .72);
    return this.tint;
  }

  _stamp(c, onPlate, moving = false) {
    const profile = this._wetProfile();
    if (profile.water <= 0) return;
    const parent = onPlate ? this.plateGroup : this.floorGroup;
    const position = this.point.set(c.x, c.y + .002, c.z);
    parent.updateWorldMatrix(true, false); parent.worldToLocal(position);
    // Fit the whole mark inside the plate; never hang a plane off its rim.
    let radius = c.radius * profile.radius;
    if (onPlate) {
      const edge = this.plate.geometry.parameters.radiusTop;
      radius = Math.min(radius / Math.max(.001, Math.abs(this.plate.scale.x)),
        (edge - Math.hypot(position.x, position.z)) * .85);
    }
    if (radius < .07) return;
    const lane = onPlate ? 0 : 1;
    const r = this.records[lane * CAPACITY + this.indices[lane]++ % CAPACITY];
    const tint = this._waterColor();
    r.material.color.copy(tint); r.beadMaterial.color.copy(tint);
    r.group.position.copy(position); r.group.rotation.y = Math.random() * Math.PI * 2;
    r.stain.scale.set(radius * 2, radius * 1.75, 1);
    // A thin film is the default. Only occasional sustained contact travel
    // leaves one tiny sessile droplet; a touchdown alone does not create beads.
    const surfaceScale = onPlate ? Math.max(.001, Math.abs(this.plate.scale.x)) : 1;
    const leaveBead = moving && profile.water >= .1 && (++this.depositCount % profile.beadEvery === 0);
    for (let j = 0; j < r.beads.length; j++) {
      const bead = r.beads[j];
      bead.visible = leaveBead && j === 0;
      const size = Math.min(radius * .012, .025 / surfaceScale);
      const a = .4 + this.depositCount * 2.399;
      const height = size * .25;
      bead.position.set(Math.cos(a) * radius * .64, height, Math.sin(a) * radius * .58);
      bead.scale.set(size, height, size);
      bead.userData.radius = size;
    }
    // Snapshot each deposit: changing the jelly cannot retroactively wet or
    // dry marks it has already left behind.
    r.age = 0; r.life = profile.life * (.86 + Math.random() * .28);
    r.wetOpacity = profile.opacity; r.wetNormal = profile.normal;
    r.material.opacity = r.wetOpacity; r.material.normalScale.setScalar(r.wetNormal); r.material.roughness = 1;
    r.beadMaterial.opacity = .38;
    r.group.visible = true;
  }

  update(dt, body, reducedMotion = false) {
    if (this.disposed) return;
    if (!this.enabled || reducedMotion) { this.clear(); return; }
    if (this.body && body !== this.body) this.clear();
    this.body = body;
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, .1)) : 0;
    // Drying continues while the jelly is lifted, hidden, or away from the surface.
    for (const r of this.records) {
      if (!r.group.visible) continue;
      r.age += step;
      const fade = Math.max(0, 1 - r.age / r.life);
      r.material.opacity = r.wetOpacity * fade ** 1.15;
      r.material.normalScale.setScalar(r.wetNormal * fade);
      r.material.roughness = 1 + (1 - fade) * 3;
      r.beadMaterial.opacity = .38 * fade;
      for (const bead of r.beads) {
        if (!bead.visible) continue;
        const size = bead.userData.radius * Math.cbrt(fade);
        bead.scale.set(size, size * .25, size);
        bead.position.y = size * .25;
      }
      if (!fade) r.group.visible = false;
    }
    if (!body?.group?.visible) { this.last = null; return; }
    const profile = this._wetProfile();
    if (profile.water <= 0) { this.last = null; return; }
    const c = this._contact(body);
    if (!c) { this.last = null; return; }
    const onPlate = this.plate.visible && body.plateTopWorldY != null && Math.abs(c.y - body.plateTopWorldY) < .025;
    if (!onPlate && !this.room.group.visible) { this.last = null; return; }
    // Compare surface-local positions: shaking the plate must not paint a trail
    // beneath a jelly that is resting on, and moving together with, that plate.
    const x = onPlate ? (c.x - this.plate.position.x) / this.plate.scale.x : c.x;
    const z = onPlate ? (c.z - this.plate.position.z) / this.plate.scale.z : c.z;
    const spacing = Math.max(.3, c.radius * .65 * profile.spacing / (onPlate ? Math.abs(this.plate.scale.x) : 1));
    if (!this.last || this.last.plate !== onPlate || Math.hypot(x - this.last.x, z - this.last.z) >= spacing) {
      this._stamp(c, onPlate, !!this.last && this.last.plate === onPlate);
      this.last = { x, z, plate: onPlate };
    }
  }

  dispose() {
    if (this.disposed) return;
    this.clear();
    for (const r of this.records) { r.material.dispose(); r.beadMaterial.dispose(); }
    this.geometry.dispose(); this.beadGeometry.dispose();
    for (const map of Object.values(this.maps)) map.dispose();
    this.plateGroup.removeFromParent(); this.floorGroup.removeFromParent(); this.disposed = true;
  }
}
