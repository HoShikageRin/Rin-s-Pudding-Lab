import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitBillboardMaterial } from './overlay.material.js';

const CAPACITY = 6;
const DROP_COLOR = '#8fd8ef';

function makeDropTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = DROP_COLOR;
  ctx.beginPath();
  ctx.moveTo(32, 5);
  ctx.bezierCurveTo(39, 27, 57, 43, 57, 60);
  ctx.bezierCurveTo(57, 95, 7, 95, 7, 60);
  ctx.bezierCurveTo(7, 43, 25, 27, 32, 5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.beginPath();
  ctx.ellipse(24, 37, 6, 11, -0.35, 0, Math.PI * 2);
  ctx.fill();
  const texture = linearMipmap(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  linearMipmap(texture);
  return texture;
}

/** Emit pooled drops from the head; each then falls independently in world space. */
export class GrabSweatEffects {
  constructor(scene) {
    this._active = false;
    this._disposed = false;
    this._body = null;
    this._anchor = new THREE.Vector3();
    this._texture = makeDropTexture();
    this._geometry = new THREE.PlaneGeometry(1, 1);
    this._drops = [];
    for (let i = 0; i < CAPACITY; i++) {
      const material = makeLitBillboardMaterial({ map: this._texture });
      const drop = new THREE.Mesh(this._geometry, material);
      // Preserve sprite-facing behavior with a lit mesh; use the active render
      // camera so recording and alternate views receive the same room light.
      drop.onBeforeRender = (_renderer, _scene, camera) => {
        drop.quaternion.setFromRotationMatrix(camera.matrixWorld);
      };
      drop.name = `grabSweat${i}`;
      drop.visible = false;
      drop.renderOrder = 20;
      drop.userData = { side: i % 2 ? 1 : -1, age: 0, delay: i * 0.14,
        life: 0.78 + (i % 3) * 0.07, vx: 0, vy: 0, gravity: 0, size: 0 };
      scene.add(drop);
      this._drops.push(drop);
    }
  }

  show(body) {
    if (this._disposed || !body?.group) return;
    if (this._body && this._body !== body) this.clear();
    if (this._active) return;
    this._body = body;
    this._active = true;
    for (let i = 0; i < this._drops.length; i++) {
      if (!this._drops[i].visible) this._drops[i].userData.delay = i * 0.14;
    }
  }

  _spawn(drop, body, index) {
    const group = body.group, nodes = body.solver?.x;
    group.updateWorldMatrix(true, false);
    const count = Math.min(body.phys?.bodyNodeCount ?? body.phys?.nodeCount ?? 0, nodes ? nodes.length / 3 : 0);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let n = 0; n < count * 3; n += 3) {
      const x = nodes[n], y = nodes[n + 1], z = nodes[n + 2];
      if (!Number.isFinite(x + y + z)) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    if (minX === Infinity) {
      const radius = body.bodyRadius || 3.2;
      minX = minZ = -radius; maxX = maxZ = radius;
      minY = body.bottomY ?? -radius * 0.5;
      maxY = body.topY ?? radius * 0.5;
    }
    const width = Math.max(0.1, maxX - minX), height = Math.max(0.1, maxY - minY);
    const depth = Math.max(0.1, maxZ - minZ), unit = Math.min(width * 0.5, height);
    const side = drop.userData.side, lane = index % 3;
    const targetX = (minX + maxX) * 0.5 + side * width * (0.32 + lane * 0.035);
    const targetY = minY + height * (0.75 + lane * 0.045);
    let anchorX = targetX, anchorY = targetY, anchorZ = maxZ, best = Infinity;
    for (let n = 0; n < count * 3; n += 3) {
      const x = nodes[n], y = nodes[n + 1], z = nodes[n + 2];
      if (!Number.isFinite(x + y + z) || z < (minZ + maxZ) * 0.5) continue;
      const dx = (x - targetX) / width, dy = (y - targetY) / height, back = (maxZ - z) / depth;
      const score = dx * dx + dy * dy + back * back * 0.08;
      if (score < best) { best = score; anchorX = x; anchorY = y; anchorZ = z; }
    }
    const size = unit * (0.10 + (index % 2) * 0.018);
    this._anchor.set(anchorX + side * size * 0.2, anchorY,
      Math.max(anchorZ + size * 0.85, maxZ + size * 0.3)).applyMatrix4(group.matrixWorld);
    const e = group.matrixWorld.elements;
    const scale = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
    const worldUnit = unit * scale, state = drop.userData;
    state.age = 0; state.size = size * scale;
    state.vx = side * worldUnit * (0.08 + lane * 0.025);
    state.vy = -worldUnit * 0.14;
    state.gravity = worldUnit * 2.4;
    drop.position.copy(this._anchor);
    drop.scale.set(state.size * 0.5, state.size * 0.72, 1);
    drop.material.opacity = 0;
    drop.visible = true;
  }

  update(dt, body, held = false, high = false, reducedMotion = false) {
    if (this._disposed) return;
    if (reducedMotion || (this._body && this._body !== body) || body?.group?.visible === false) {
      this.clear();
      return;
    }
    const emitting = !!(held && high && body?.group);
    if (emitting && !this._active) this.show(body);
    this._active = emitting;
    const step = Math.min(Math.max(dt, 0), 0.1);
    for (let i = 0; i < this._drops.length; i++) {
      const drop = this._drops[i], state = drop.userData;
      if (!drop.visible) {
        if (!emitting) continue;
        state.delay -= step;
        if (state.delay > 0) continue;
        this._spawn(drop, body, i);
      }
      state.age += step;
      if (state.age >= state.life) {
        drop.visible = false;
        state.delay = 0.15 + (i % 3) * 0.045;
        continue;
      }
      // World gravity: an emitted drop never tracks a moving head or hovers.
      drop.position.x += state.vx * step;
      drop.position.y += state.vy * step - 0.5 * state.gravity * step * step;
      state.vy -= state.gravity * step;
      const progress = state.age / state.life;
      const grow = Math.min(1, progress / 0.12);
      const fade = Math.min(1, (1 - progress) / 0.30);
      drop.material.opacity = 0.88 * grow * fade;
      drop.scale.set(state.size * (0.5 + 0.5 * grow), state.size * (0.72 + 0.73 * grow), 1);
    }
  }

  clear() {
    if (this._disposed) return;
    this._active = false;
    this._body = null;
    for (let i = 0; i < this._drops.length; i++) {
      const drop = this._drops[i];
      drop.visible = false;
      drop.userData.age = 0;
      drop.userData.delay = i * 0.14;
    }
  }

  dispose() {
    if (this._disposed) return;
    this.clear();
    for (const drop of this._drops) { drop.removeFromParent(); drop.material.dispose(); }
    this._texture.dispose();
    this._geometry.dispose();
    this._disposed = true;
  }
}
