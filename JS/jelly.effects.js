import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitBillboardMaterial } from './overlay.material.js';

const CAPACITY = 28;
const TAU = Math.PI * 2;
const STYLES = [
  'none', 'sparkles', 'hearts', 'bubbles', 'petals',
  'candies', 'strawberries', 'cherries', 'puddings', 'marshmallows',
  'ribbons', 'notes', 'confetti', 'donuts',
];
const COUNTS = [0, 28, 24, 24, 28, 24, 22, 22, 20, 22, 20, 20, 28, 20];
// Use a power-of-two atlas width (16 cells) so mipmaps stay safe on every backend.
const CELL = 128;
const ATLAS_COLS = 16;
const ATLAS_W = ATLAS_COLS * CELL;
// One palette per style; a particle picks its tint by index, so styles may have
// three colors (pastel trio) or more (confetti sprinkles).
const PALETTES = [
  null,
  ['#fff2a8', '#ffe0ec', '#fff9df'],
  ['#ff9fc7', '#ffc4dc', '#ffb0bf'],
  ['#c7f5ff', '#e7d7ff', '#d9fff2'],
  ['#ffbfd6', '#ffe0e9', '#fff0d1'],
  ['#ffc4dc', '#c7f5ff', '#fff2a8'],
  ['#ff8fa3', '#ffa6b8', '#ffb8c8'],
  ['#ff7a93', '#ff95ad', '#ffb3c4'],
  ['#ffe6a8', '#ffd98a', '#fff0c4'],
  ['#ffffff', '#ffe0ec', '#e7d7ff'],
  ['#ffb3d1', '#e7d7ff', '#ffc4dc'],
  ['#cdb8ff', '#c7f5ff', '#ffd6a5'],
  ['#ffb3c1', '#ffe680', '#b8e6ff', '#c8f5d4', '#f0c4ff'],
  ['#ffd1dc', '#ffe0b2', '#ffe6f0'],
];
// Per-style motion settings. Styles 1-4 keep their original motion; the newer
// dessert-themed icons rise gently with a soft rocking tilt instead of tumbling.
const MOTION = [
  null,
  { mode: 'orbit' },
  { mode: 'rise', speed: 0.13, heart: true, rock: 0.16 },
  { mode: 'rise', speed: 0.095, bubble: true, rock: 0 },
  { mode: 'rise', speed: 0.085, tumble: true, rock: 0.16 },
  { mode: 'rise', speed: 0.11, size: 1.4, rock: 0.45 },
  { mode: 'rise', speed: 0.08, size: 1.45, rock: 0.28 },
  { mode: 'rise', speed: 0.09, size: 1.5, rock: 0.35 },
  { mode: 'rise', speed: 0.07, size: 1.55, rock: 0.18 },
  { mode: 'rise', speed: 0.10, size: 1.5, rock: 0.32 },
  { mode: 'rise', speed: 0.10, size: 1.42, rock: 0.5 },
  { mode: 'rise', speed: 0.12, size: 1.4, rock: 0.4 },
  { mode: 'rise', speed: 0.14, size: 1.7, rock: 0, spin: 1.2 },
  { mode: 'rise', speed: 0.075, size: 1.5, rock: 0.25 },
];
const NO_RAYCAST = () => {};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCandy(ctx, cx, cy) {
  // wrapper, center, wrapper
  ctx.beginPath(); ctx.ellipse(cx, cy, 30, 22, 0, 0, TAU); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 27, cy); ctx.lineTo(cx - 54, cy - 24);
  ctx.quadraticCurveTo(cx - 46, cy, cx - 54, cy + 24);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + 27, cy); ctx.lineTo(cx + 54, cy - 24);
  ctx.quadraticCurveTo(cx + 46, cy, cx + 54, cy + 24);
  ctx.closePath(); ctx.fill();
  // stripes cut out of the center
  ctx.save();
  ctx.beginPath(); ctx.ellipse(cx, cy, 29, 21, 0, 0, TAU); ctx.clip();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
  for (const ox of [-14, 0, 14]) {
    ctx.beginPath(); ctx.moveTo(cx + ox - 10, cy - 26); ctx.lineTo(cx + ox + 10, cy + 26); ctx.stroke();
  }
  ctx.restore();
}

function drawStrawberry(ctx, cx, cy) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + 50);
  ctx.bezierCurveTo(cx - 48, cy + 20, cx - 44, cy - 22, cx - 6, cy - 30);
  ctx.bezierCurveTo(cx + 40, cy - 22, cx + 48, cy + 18, cx, cy + 50);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 34, cy - 30);
  ctx.quadraticCurveTo(cx - 18, cy - 52, cx, cy - 38);
  ctx.quadraticCurveTo(cx + 18, cy - 52, cx + 34, cy - 30);
  ctx.quadraticCurveTo(cx + 10, cy - 22, cx, cy - 32);
  ctx.quadraticCurveTo(cx - 10, cy - 22, cx - 34, cy - 30);
  ctx.closePath(); ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const seeds = [[-18, 6], [0, 12], [18, 6], [-10, -8], [10, -8], [-22, 26], [0, 30], [22, 26], [10, 44], [-8, 44]];
  for (const [sx, sy] of seeds) {
    ctx.beginPath(); ctx.ellipse(cx + sx, cy + sy, 3, 4.5, 0, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

function drawCherry(ctx, cx, cy) {
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - 16, cy + 22); ctx.quadraticCurveTo(cx - 8, cy - 22, cx + 4, cy - 44); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx + 16, cy + 16); ctx.quadraticCurveTo(cx + 14, cy - 20, cx + 4, cy - 44); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(cx + 24, cy - 44, 16, 8, -0.45, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(cx - 18, cy + 28, 24, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 18, cy + 22, 24, 0, TAU); ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(cx - 26, cy + 20, 5, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 10, cy + 14, 5, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawPudding(ctx, cx, cy) {
  ctx.beginPath();
  ctx.moveTo(cx - 40, cy + 38);
  ctx.bezierCurveTo(cx - 38, cy + 6, cx - 34, cy - 14, cx - 26, cy - 24);
  ctx.bezierCurveTo(cx - 8, cy - 46, cx + 8, cy - 46, cx + 26, cy - 24);
  ctx.bezierCurveTo(cx + 34, cy - 14, cx + 38, cy + 6, cx + 40, cy + 38);
  ctx.quadraticCurveTo(cx, cy + 46, cx - 40, cy + 38);
  ctx.closePath(); ctx.fill();
  // wavy caramel line + a little highlight
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 30, cy - 12);
  ctx.quadraticCurveTo(cx - 18, cy - 2, cx - 6, cy - 12);
  ctx.quadraticCurveTo(cx + 6, cy - 22, cx + 18, cy - 12);
  ctx.quadraticCurveTo(cx + 26, cy - 5, cx + 32, cy - 12);
  ctx.stroke();
  ctx.beginPath(); ctx.ellipse(cx - 18, cy + 12, 4, 10, 0.25, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawMarshmallow(ctx, cx, cy) {
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy - 24);
  ctx.lineTo(cx + 28, cy - 24);
  ctx.lineTo(cx + 28, cy + 28);
  ctx.quadraticCurveTo(cx + 28, cy + 42, cx, cy + 42);
  ctx.quadraticCurveTo(cx - 28, cy + 42, cx - 28, cy + 28);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx, cy - 24, 28, 14, 0, 0, TAU); ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.ellipse(cx - 14, cy - 24, 8, 5, 0, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawRibbon(ctx, cx, cy) {
  // two tails
  ctx.beginPath(); ctx.moveTo(cx - 4, cy + 4); ctx.lineTo(cx - 22, cy + 48); ctx.lineTo(cx - 6, cy + 40); ctx.lineTo(cx + 2, cy + 16); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx + 4, cy + 4); ctx.lineTo(cx + 22, cy + 48); ctx.lineTo(cx + 6, cy + 40); ctx.lineTo(cx - 2, cy + 16); ctx.closePath(); ctx.fill();
  // loops
  ctx.beginPath();
  ctx.moveTo(cx, cy + 2);
  ctx.bezierCurveTo(cx - 34, cy - 40, cx - 58, cy - 12, cx - 45, cy + 10);
  ctx.bezierCurveTo(cx - 34, cy + 28, cx - 14, cy + 16, cx, cy + 2);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy + 2);
  ctx.bezierCurveTo(cx + 34, cy - 40, cx + 58, cy - 12, cx + 45, cy + 10);
  ctx.bezierCurveTo(cx + 34, cy + 28, cx + 14, cy + 16, cx, cy + 2);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx, cy + 2, 11, 13, 0, 0, TAU); ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.ellipse(cx - 30, cy - 6, 8, 12, -0.5, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx + 30, cy - 6, 8, 12, 0.5, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawNotes(ctx, cx, cy) {
  ctx.beginPath(); ctx.ellipse(cx - 24, cy + 28, 16, 11, -0.35, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx + 16, cy + 20, 16, 11, -0.35, 0, TAU); ctx.fill();
  ctx.fillRect(cx - 13, cy - 34, 6, 64);
  ctx.fillRect(cx + 27, cy - 44, 6, 64);
  ctx.beginPath();
  ctx.moveTo(cx - 13, cy - 34); ctx.lineTo(cx + 33, cy - 44);
  ctx.lineTo(cx + 33, cy - 26); ctx.lineTo(cx - 13, cy - 16);
  ctx.closePath(); ctx.fill();
}

function drawConfetti(ctx, cx, cy) {
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(Math.PI / 4);
  roundRect(ctx, -32, -11, 64, 22, 11); ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillRect(-8, -8, 16, 16);
  ctx.restore();
}

function drawDonut(ctx, cx, cy) {
  ctx.beginPath(); ctx.arc(cx, cy, 44, 0, TAU); ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(cx, cy, 17, 0, TAU); ctx.fill();
  // wavy icing boundary
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = i / 24 * TAU;
    const rr = 30 + Math.sin(a * 6) * 4;
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.stroke();
  // sprinkles
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU + 0.3;
    const px = cx + Math.cos(a) * 36, py = cy + Math.sin(a) * 36;
    ctx.save(); ctx.translate(px, py); ctx.rotate(a + 0.8);
    ctx.fillRect(-4, -1.4, 8, 2.8);
    ctx.restore();
  }
  ctx.restore();
}

const ICON_DRAWERS = [
  null,
  null, null, null, null,
  drawCandy, drawStrawberry, drawCherry, drawPudding, drawMarshmallow,
  drawRibbon, drawNotes, drawConfetti, drawDonut,
];

// White artwork carries alpha; the batch supplies each particle's pastel tint.
function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = CELL;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';

  // ---- cell 0: star ----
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

  // ---- cell 1: heart ----
  ctx.beginPath();
  ctx.moveTo(192, 109);
  ctx.bezierCurveTo(111, 60, 151, 5, 192, 38);
  ctx.bezierCurveTo(233, 5, 273, 60, 192, 109);
  ctx.closePath();
  ctx.fill();

  // ---- cell 2: bubble ----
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

  // ---- cell 3: petal ----
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(448, 15);
  ctx.bezierCurveTo(503, 36, 495, 95, 448, 113);
  ctx.bezierCurveTo(401, 95, 393, 36, 448, 15);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(448, 99); ctx.quadraticCurveTo(432, 61, 448, 30); ctx.stroke();

  // ---- cells 4..12: dessert icons ----
  for (let s = 5; s < STYLES.length; s++) {
    const drawer = ICON_DRAWERS[s];
    if (!drawer) continue;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    drawer(ctx, (s - 1) * CELL + 64, 64);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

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
    this._palette = PALETTES.map(list => list ? list.map(hex => new THREE.Color(hex)) : null);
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
    const left = ((next - 1) * CELL + 0.5) / ATLAS_W;
    const right = (next * CELL - 0.5) / ATLAS_W;
    for (let i = 0; i < COUNTS[next]; i++) {
      const j = i * 8;
      this.uvs[j] = left; this.uvs[j + 1] = 0.5 / CELL;
      this.uvs[j + 2] = right; this.uvs[j + 3] = 0.5 / CELL;
      this.uvs[j + 4] = right; this.uvs[j + 5] = (CELL - 0.5) / CELL;
      this.uvs[j + 6] = left; this.uvs[j + 7] = (CELL - 0.5) / CELL;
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
    const cfg = MOTION[style];
    const palette = this._palette[style];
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
        const speed = cfg.speed;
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
        angle = sway * (cfg.rock || 0);
        width = height = size * (cfg.size || 1.45);
        if (cfg.heart) {
          x += side * cycle * unit * 0.15;
          alpha *= 0.8;
          width *= 0.85 + cycle * 0.2;
          height = width;
        } else if (cfg.bubble) {
          width = height = size * (1.4 + cycle * 0.9);
          alpha *= 0.68;
          angle = 0;
        } else if (cfg.tumble) {
          y = -y + halfH * 0.35;
          x += Math.sin(t * 1.6 + phase) * unit * 0.12;
          angle = phase + t * (i % 2 ? 0.65 : -0.55);
          width = size * (0.32 + 0.68 * Math.abs(Math.cos(t * 1.8 + phase)));
          height = size * 1.55;
          alpha *= 0.85;
        } else if (cfg.spin) {
          angle = phase + t * (i % 2 ? cfg.spin : -cfg.spin);
        }
      }
      const wx = this.center.x + r.x * x + u.x * y + f.x * z;
      const wy = this.center.y + r.y * x + u.y * y + f.y * z;
      const wz = this.center.z + r.z * x + u.z * y + f.z * z;
      const c = Math.cos(angle), s = Math.sin(angle);
      const color = palette[i % palette.length];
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
