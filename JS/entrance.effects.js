import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { uniform } from 'three/tsl';
import { makeLitBillboardMaterial } from './overlay.material.js';

const PARTICLE_COUNT = 64;
const ATLAS_CELLS = 4;
const PASTELS = ['#ffafd1', '#ffe2b3', '#e0c8ff', '#c5eee4', '#fff1ca', '#ffc9df'];

// A single reusable draw for the entire arrival: rounded stars, hearts, wrapped
// sweets and sugar pearls. The roomy atlas cells prevent adjacent-shape bleed.
function makeCandyAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Plump five-point star with softened tips.
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5 - Math.PI / 2;
    const r = i % 2 ? 12 : 23;
    const x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.lineWidth = 5; ctx.stroke(); ctx.fill();
  // Chubby heart.
  ctx.beginPath(); ctx.moveTo(96, 53);
  ctx.bezierCurveTo(58, 32, 77, 6, 96, 21);
  ctx.bezierCurveTo(115, 6, 134, 32, 96, 53);
  ctx.closePath(); ctx.fill();
  // Wrapped bonbon, with softly rounded wrapper ends.
  ctx.beginPath();
  ctx.moveTo(148, 26); ctx.lineTo(138, 20); ctx.quadraticCurveTo(134, 20, 136, 25);
  ctx.lineTo(139, 32); ctx.lineTo(136, 39); ctx.quadraticCurveTo(134, 44, 139, 43);
  ctx.lineTo(148, 38); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(172, 26); ctx.lineTo(182, 20); ctx.quadraticCurveTo(186, 20, 184, 25);
  ctx.lineTo(181, 32); ctx.lineTo(184, 39); ctx.quadraticCurveTo(186, 44, 181, 43);
  ctx.lineTo(172, 38); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.ellipse(160, 32, 14, 16, 0, 0, Math.PI * 2); ctx.fill();
  // Round sugar pearl, rather than another sharp spark.
  ctx.beginPath(); ctx.arc(224, 32, 16, 0, Math.PI * 2); ctx.fill();
  return canvas;
}

// Build the mold from the animal's rest surface, including ears and horns.
// Inner ear colour patches are overlays, not another physical mold surface.
// Clip both halves at x=0, with a shallow inner wall and a finished split edge.
function makeMoldGeometries(body) {
  const data = body._bodyData;
  const source = data?.mesh?.geometry;
  if (!source?.attributes.position) return [];
  const positions = data.basePos || source.attributes.position.array;
  const normals = data.baseNorm || source.attributes.normal?.array;
  const optical = source.attributes.opticalPart;
  const index = source.index?.array;
  const count = index?.length || positions.length / 3;
  const bottom = body.localBottom ?? source.boundingBox?.min.y ?? -Infinity;
  const vertex = i => ({
    p: new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]),
    n: normals ? new THREE.Vector3(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]).normalize() : new THREE.Vector3(0, 1, 0),
  });
  const clip = (triangle, direction) => {
    const polygon = [];
    for (let i = 0; i < triangle.length; i++) {
      const a = triangle[i], b = triangle[(i + 1) % triangle.length];
      const insideA = a.p.x * direction >= 0, insideB = b.p.x * direction >= 0;
      if (insideA) polygon.push(a);
      if (insideA !== insideB) {
        const t = a.p.x / (a.p.x - b.p.x);
        const p = a.p.clone().lerp(b.p, t); p.x = 0;
        polygon.push({ p, n: a.n.clone().lerp(b.n, t).normalize() });
      }
    }
    return polygon;
  };
  return [1, -1].map(direction => {
    const output = [], normalOutput = [];
    const push = (p, n) => { output.push(p.x, p.y, p.z); normalOutput.push(n.x, n.y, n.z); };
    const surfacePoint = (v, offset) => {
      const p = v.p.clone().addScaledVector(v.n, offset);
      if (Math.abs(v.p.x) < 1e-7) p.x = 0;
      return p;
    };
    for (let i = 0; i < count; i += 3) {
      const ids = [0, 1, 2].map(k => index ? index[i + k] : i + k);
      if (optical && ids.some(id => optical.getX(id) < 0)) continue;
      const triangle = ids.map(vertex);
      // Leave the bottom of the body open, like a real release mold.
      if (triangle.every(v => v.p.y <= bottom + 0.015)) continue;
      const polygon = clip(triangle, direction);
      if (polygon.length < 3) continue;
      for (let k = 1; k < polygon.length - 1; k++) {
        const vertices = [polygon[0], polygon[k], polygon[k + 1]];
        for (const v of vertices) push(surfacePoint(v, 0.11), v.n);
        for (const v of vertices.slice().reverse()) push(surfacePoint(v, 0.025), v.n.clone().negate());
      }
      for (let k = 0; k < polygon.length; k++) {
        const a = polygon[k], b = polygon[(k + 1) % polygon.length];
        const splitEdge = Math.abs(a.p.x) < 1e-7 && Math.abs(b.p.x) < 1e-7;
        const bottomEdge = a.p.y <= bottom + 0.015 && b.p.y <= bottom + 0.015;
        if (!splitEdge && !bottomEdge) continue;
        const ao = surfacePoint(a, 0.11), bo = surfacePoint(b, 0.11);
        const ai = surfacePoint(a, 0.025), bi = surfacePoint(b, 0.025);
        const n = splitEdge ? new THREE.Vector3(-direction, 0, 0) : new THREE.Vector3(0, -1, 0);
        for (const p of [ao, ai, bo, bo, ai, bi]) push(p, n);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(output, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normalOutput, 3));
    geometry.computeBoundingSphere();
    return geometry;
  });
}

export class EntranceEffects {
  constructor(scene, camera, { onBurst = null, onDemold = null } = {}) {
    this.camera = camera;
    this.onBurst = onBurst;
    this.onDemold = onDemold;
    this.body = null;
    this.age = 0;
    this.landed = false;
    this.particles = [];
    this.texture = linearMipmap(new THREE.CanvasTexture(makeCandyAtlas()));
    this.texture.colorSpace = THREE.SRGBColorSpace;
    linearMipmap(this.texture);
    const geometry = this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(PARTICLE_COUNT * 4 * 3);
    this.colors = new Float32Array(PARTICLE_COUNT * 4 * 4);
    this.uvs = new Float32Array(PARTICLE_COUNT * 4 * 2);
    const indices = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const n = i * 4;
      indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    geometry.setIndex(indices);
    this.material = makeLitBillboardMaterial({
      map: this.texture, vertexColors: true,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'jellyEntranceEffects';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    scene.add(this.mesh);
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.moldGeometries = [];
    this.moldMaterial = new THREE.MeshStandardNodeMaterial({
      color: '#f9e2d8', metalness: 0.16, roughness: 0.32,
      transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true,
    });
    this.mold = new THREE.Group();
    this.mold.name = 'jellyEntranceMold';
    this.moldHalves = [];
    this.mold.visible = false;
    scene.add(this.mold);
    this.releaseAge = 0;
    this.demolded = false;
    this.reveal = uniform(0);
    this.revealMeshes = [];
    this.revealMaterials = [];
    this.fillings = null;
    this.fillingsAge = -1;
    this.fillingsDone = false;
  }

  // 内馅在出场时延后于果冻本体出现（先果冻、后内馅）
  resetFillings() {
    const f = this.fillings;
    if (f) {
      if (f.group) f.group.visible = true;
      if (f.setOpacity) f.setOpacity(1);
    }
    this.fillings = null;
    this.fillingsAge = -1;
    this.fillingsDone = false;
  }

  // Temporary copies keep alpha-node decals and the transmissive body on the
  // same reveal curve. Restore the original materials before the physical fall.
  startReveal(body) {
    const copies = new Map();
    body.group.traverse(object => {
      if (!object.isMesh || !object.material) return;
      if (object.userData && object.userData.isFilling) return;
      const original = object.material;
      const copy = material => {
        if (!copies.has(material)) {
          const faded = material.clone();
          faded.transparent = true;
          faded.depthWrite = false;
          if (material.opacityNode) faded.opacityNode = material.opacityNode.mul(this.reveal);
          else faded.opacityNode = this.reveal.mul(material.opacity);
          copies.set(material, faded);
        }
        return copies.get(material);
      };
      object.material = Array.isArray(original) ? original.map(copy) : copy(original);
      this.revealMeshes.push({ object, original, faded: object.material });
    });
    this.revealMaterials = [...copies.values()];
    this.reveal.value = 0;
    this.fillings = body.fillings || null;
    this.fillingsAge = -1;
    this.fillingsDone = false;
    if (this.fillings && this.fillings.group) {
      this.fillings.group.visible = false;
      if (this.fillings.setOpacity) this.fillings.setOpacity(0);
    }
  }

  finishReveal() {
    for (const { object, original, faded } of this.revealMeshes) {
      if (object.material === faded) object.material = original;
    }
    for (const material of this.revealMaterials) material.dispose();
    this.revealMeshes.length = 0;
    this.revealMaterials.length = 0;
    this.reveal.value = 1;
  }

  start(body) {
    this.clear();
    this.body = body;
    const scale = Math.abs(body.group.scale.x) || 1;
    this.moldRadius = Math.max(0.2, (body.bodyRadius || 3.2) * scale);
    this.moldHeight = Math.max(0.3, (body.heightRange || body.physProfile?.height || 3) * Math.abs(body.group.scale.y));
    this.moldBaseY = body.group.position.y + (body.localBottom || 0) * Math.abs(body.group.scale.y);
    this.moldStartY = body.group.position.y;
    this.mold.position.copy(body.group.position);
    this.mold.quaternion.copy(body.group.quaternion);
    this.mold.scale.copy(body.group.scale);
    this.startReveal(body);
    this.moldMaterial.opacity = 0;
    this.moldGeometries = makeMoldGeometries(body);
    this.moldHalves = this.moldGeometries.map(geometry => {
      const half = new THREE.Mesh(geometry, this.moldMaterial);
      half.raycast = () => {};
      this.mold.add(half);
      return half;
    });
    this.mold.visible = this.moldHalves.length > 0;
  }

  clear() {
    this.finishReveal();
    this.resetFillings();
    this.body = null;
    this.particles.length = 0;
    this.mesh.visible = false;
    this.age = 0;
    this.landed = false;
    this.releaseAge = 0;
    this.demolded = false;
    this.mold.visible = false;
    for (const half of this.moldHalves) half.removeFromParent();
    for (const geometry of this.moldGeometries) geometry.dispose();
    this.moldHalves.length = 0;
    this.moldGeometries.length = 0;
  }

  demold() {
    if (!this.body || this.demolded) return;
    this.demolded = true;
    const body = this.body;
    const radius = this.moldRadius;
    const y = this.moldBaseY + 0.08 * this.moldHeight;
    // A single low sugar ring reuses the candy pool. Landing replaces it with
    // the full celebration, so the mesh count stays constant throughout.
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI * 2 / 24;
      this.particles.push({ shape: 3, color: new THREE.Color(PASTELS[i % PASTELS.length]),
        x: body.group.position.x + Math.cos(a) * radius,
        z: body.group.position.z + Math.sin(a) * radius,
        y, vx: Math.cos(a) * radius * 0.28, vz: Math.sin(a) * radius * 0.28,
        vy: 0.45, size: Math.max(0.045, radius * 0.055), angle: a, spin: 0,
        sway: 0, phase: a, gravity: 0.24, delay: 0, life: 0.65,
      });
      this.uvs.set([0.75, 0, 1, 0, 1, 1, 0.75, 1], i * 8);
    }
    this.geometry.setDrawRange(0, this.particles.length * 6);
    this.geometry.attributes.uv.needsUpdate = true;
    this.onDemold?.(body);
  }

  updateMold(body) {
    const opening = THREE.MathUtils.smoothstep(this.releaseAge, 0.08, 0.38);
    this.mold.position.x = body.group.position.x;
    this.mold.position.z = body.group.position.z;
    // Keep the modest lift: the animal already starts above the plate.
    this.mold.position.y = this.moldStartY + opening * this.moldHeight * 0.18;
    for (let i = 0; i < this.moldHalves.length; i++) {
      const direction = i === 0 ? 1 : -1;
      this.moldHalves[i].position.x = direction * opening * (body.bodyRadius || 3.2) * 0.40;
      this.moldHalves[i].rotation.z = -direction * opening * 0.10;
    }
    const fade = this.landed ? THREE.MathUtils.smoothstep(this.age, 0.55, 1.1) : 0;
    const fadeIn = THREE.MathUtils.smoothstep(this.releaseAge, 0.04, 0.30);
    this.moldMaterial.opacity = 0.88 * fadeIn * (1 - fade);
    this.mold.visible = this.moldHalves.length > 0 && fade < 1;
  }

  burst() {
    if (!this.body || this.landed) return;
    const body = this.body, scale = Math.abs(body.group.scale.x);
    const radius = (body.bodyRadius || 3.2) * scale;
    const base = body._activeGroundTop ?? body.plateTopWorldY ?? 0;
    const height = body.physProfile.height * scale;
    const unit = Math.min(0.54, Math.max(0.24, height * 0.12));
    this.particles.length = 0;
    this.geometry.setDrawRange(0, PARTICLE_COUNT * 6);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Three overlapping waves: a lush low skirt, floating sweets around the
      // cheeks, then a small heart-and-star crown. Keep the face itself clear.
      const wave = i < 28 ? 0 : i < 52 ? 1 : 2;
      const local = i - (wave === 0 ? 0 : wave === 1 ? 28 : 52);
      const count = wave === 0 ? 28 : wave === 1 ? 24 : 12;
      const a = local * Math.PI * 2 / count + wave * 0.53;
      const shape = wave === 2 ? local % 2 : [0, 1, 2, 3][local % 4];
      const r = radius * (wave === 0 ? 0.88 + (local % 3) * 0.08 : wave === 1 ? 0.95 : 0.68);
      const speed = (wave === 0 ? 0.72 : 0.26) * Math.max(0.65, scale);
      const color = new THREE.Color(PASTELS[(local + wave * 2) % PASTELS.length]);
      this.particles.push({ shape, color,
        x: body.group.position.x + Math.cos(a) * r,
        z: body.group.position.z + Math.sin(a) * r,
        y: base + (wave === 0 ? 0.18 : height * (wave === 1 ? 0.34 + (local % 4) * 0.13 : 0.92 + (local % 3) * 0.08)),
        vx: Math.cos(a) * speed,
        vz: Math.sin(a) * speed,
        vy: (wave === 0 ? 1.05 : 0.65) + (local % 4) * 0.10,
        size: unit * (shape === 3 ? 0.42 : shape === 2 ? 1.08 : 0.80 + (local % 3) * 0.13),
        angle: shape === 1 ? (local % 3 - 1) * 0.16 : a,
        spin: (local % 2 ? 1 : -1) * (shape === 1 ? 0.16 : 0.42),
        sway: unit * (0.22 + (local % 3) * 0.10), phase: a,
        gravity: wave === 0 ? 0.38 : 0.09,
        delay: wave * 0.14 + (local % 4) * 0.025,
        life: (wave === 0 ? 1.85 : 2.25) + (local % 3) * 0.08,
      });
      const u = shape / ATLAS_CELLS, u1 = (shape + 1) / ATLAS_CELLS;
      this.uvs.set([u, 0, u1, 0, u1, 1, u, 1], i * 8);
    }
    this.geometry.attributes.uv.needsUpdate = true;
    this.landed = true;
    this.age = 0;
    this.onBurst?.(body);
  }

  update(dt, body, reducedMotion = false) {
    if (!this.body) return;
    if (body !== this.body || body.isDragging || reducedMotion) { this.clear(); return; }
    this.releaseAge += dt;
    this.age += dt;
    if (this.revealMeshes.length) {
      this.reveal.value = THREE.MathUtils.smoothstep(this.releaseAge, 0, 0.34);
      if (this.reveal.value >= 1) this.finishReveal();
    }
    // 果冻本体基本显形后，内馅再淡入（先绘制果冻，再绘制内馅）
    if (this.fillings && !this.fillingsDone) {
      const g = this.fillings.group;
      if (this.fillingsAge < 0) {
        if (this.releaseAge >= 0.34) {
          this.fillingsAge = 0;
          if (g) g.visible = true;
          if (this.fillings.setOpacity) this.fillings.setOpacity(0);
        }
      } else {
        this.fillingsAge += dt;
        const k = THREE.MathUtils.smoothstep(this.fillingsAge, 0, 0.28);
        if (this.fillings.setOpacity) this.fillings.setOpacity(k);
        if (k >= 1) this.fillingsDone = true;
      }
    }
    if (!this.demolded && this.releaseAge >= 0.18) this.demold();
    if (!this.landed) {
      if (body.lastLandAt > 0) this.burst();
      else if (this.releaseAge > 5) { this.clear(); return; }
    }
    this.updateMold(body);
    this.camera.updateWorldMatrix(true, false);
    const m = this.camera.matrixWorld.elements;
    this.right.set(m[0], m[1], m[2]);
    this.up.set(m[4], m[5], m[6]);
    let alive = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i], t = (this.landed ? this.age : this.releaseAge - 0.18) - p.delay;
      const active = t >= 0 && t < p.life;
      const progress = Math.max(0, Math.min(1, t / p.life));
      const opacity = active ? Math.min(1, t / 0.10) * (1 - Math.pow(progress, 2)) : 0;
      alive ||= t < p.life;
      const time = Math.max(0, t);
      const bloom = Math.min(1, time / 0.24);
      const size = p.size * (0.45 + 0.55 * Math.sin(bloom * Math.PI / 2)) * (1 - 0.18 * progress);
      const angle = p.angle + time * p.spin, c = Math.cos(angle), s = Math.sin(angle);
      const sway = (Math.sin(time * 2.5 + p.phase) - Math.sin(p.phase)) * p.sway;
      const x = p.x + p.vx * time + this.right.x * sway;
      const z = p.z + p.vz * time + this.right.z * sway;
      const y = p.y + p.vy * time - p.gravity * time * time;
      for (let k = 0; k < 4; k++) {
        const dx = (k === 0 || k === 3 ? -0.5 : 0.5) * size;
        const dy = (k < 2 ? -0.5 : 0.5) * size;
        const rx = dx * c - dy * s, ry = dx * s + dy * c;
        const j = (i * 4 + k) * 3, q = (i * 4 + k) * 4;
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
    if (this.landed && !alive && !this.mold.visible) this.clear();
  }

  dispose() {
    this.clear(); this.mesh.removeFromParent(); this.mold.removeFromParent();
    this.geometry.dispose(); this.material.dispose(); this.texture.dispose();
    this.moldMaterial.dispose();
  }
}
