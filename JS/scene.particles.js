/**
 * 窗外气候动画的共用零件：程序化贴图 + 「一堆朝向房间的四边形」粒子场
 *
 * 【为什么不用 THREE.Points】WebGPU 后端对 point 图元的支持依版本而定；
 * 顶点四边形和窗外现有的糖粒（scene.room.js 里那套）走的是同一条路：
 * 一个 BufferGeometry + 一份 MeshBasicNodeMaterial，只花 1 个 draw call，
 * 还能自由控制宽高 —— 雨丝要细长、雪花接近方形、花瓣略带扁。
 *
 * 【四边形为什么朝 +Z 不朝相机】它们只从后墙那扇窗看进来，相机永远在粒子前面，
 * 朝房间的四边形就是正面。真做成 billboard，每帧要重算三百个朝向矩阵，白花 CPU。
 *
 * 甜点主题的配色全部留给调用方（scene.presets.js），这里只管“形状和运动”。
 */

import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';

/** 软边圆点：雪花 / 花瓣 / 萤火 / 星星共用（白色，颜色由材质染） */
export function makeSoftDotTexture(anisotropy = 4) {
  const S = 64;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.42)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = linearMipmap(new THREE.CanvasTexture(cv));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** 竖着的雨丝：上下淡出、左右收窄，贴在方形点里不会露出方角 */
export function makeStreakTexture(anisotropy = 4) {
  const W = 24;
  const H = 96;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.00, 'rgba(255,255,255,0)');
  g.addColorStop(0.16, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.84, 'rgba(255,255,255,0.85)');
  g.addColorStop(1.00, 'rgba(255,255,255,0)');
  ctx.save();
  // 左右各让出 7px，再用模糊把边缘化开 → 一条软边雨丝
  try { ctx.filter = 'blur(2px)'; } catch (e) { /* 老浏览器没有 filter，退化成硬边 */ }
  ctx.fillStyle = g;
  ctx.fillRect(8, 0, W - 16, H);
  ctx.restore();
  const tex = linearMipmap(new THREE.CanvasTexture(cv));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** 月亮：奶油色圆盘 + 几处浅浅的陨石坑 + 一圈淡光晕 */
export function makeMoonTexture(anisotropy = 4) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  const c = S / 2;

  // 光晕
  const halo = ctx.createRadialGradient(c, c, S * 0.22, c, c, S * 0.5);
  halo.addColorStop(0.0, 'rgba(255,246,214,0.55)');
  halo.addColorStop(0.55, 'rgba(255,246,214,0.16)');
  halo.addColorStop(1.0, 'rgba(255,246,214,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, S, S);

  // 月盘
  const disc = ctx.createRadialGradient(c - S * 0.06, c - S * 0.07, S * 0.02, c, c, S * 0.30);
  disc.addColorStop(0.0, '#fffdf2');
  disc.addColorStop(0.65, '#fff4d2');
  disc.addColorStop(0.94, '#f5e3ba');
  disc.addColorStop(1.0, 'rgba(245,227,186,0)');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(c, c, S * 0.31, 0, Math.PI * 2);
  ctx.fill();

  // 陨石坑（像一块被咬过的酥饼）
  const craters = [[-0.07, 0.03, 0.055], [0.09, -0.05, 0.034], [0.02, 0.11, 0.026], [-0.10, -0.09, 0.02]];
  for (const [dx, dy, r] of craters) {
    ctx.fillStyle = 'rgba(226,205,160,0.45)';
    ctx.beginPath();
    ctx.arc(c + dx * S, c + dy * S, r * S, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = linearMipmap(new THREE.CanvasTexture(cv));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 造一片四边形粒子场（每个粒子 = 2 个三角形）
 *
 * @param {number} count
 * @returns {{ geometry: THREE.BufferGeometry, setQuad: Function, commit: Function }}
 */
export function createQuadField(count) {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 4 * 3);
  const uv = new Float32Array(count * 4 * 2);
  const index = new Uint16Array(count * 6);

  for (let i = 0; i < count; i++) {
    const u = i * 8;
    uv[u] = 0; uv[u + 1] = 0;
    uv[u + 2] = 1; uv[u + 3] = 0;
    uv[u + 4] = 1; uv[u + 5] = 1;
    uv[u + 6] = 0; uv[u + 7] = 1;
    const b = i * 4;
    const k = i * 6;
    index[k] = b; index[k + 1] = b + 1; index[k + 2] = b + 2;
    index[k + 3] = b; index[k + 4] = b + 2; index[k + 5] = b + 3;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  // 粒子会满场飞，包围球本来就是假的：直接给一个大球并关掉视锥剔除
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, -12), 80);

  /** 把一个粒子写成以 (cx,cy,cz) 为中心、半宽 hw、半高 hh 的四边形 */
  const setQuad = (i, cx, cy, cz, hw, hh) => {
    const o = i * 12;
    positions[o + 0] = cx - hw; positions[o + 1] = cy - hh; positions[o + 2] = cz;
    positions[o + 3] = cx + hw; positions[o + 4] = cy - hh; positions[o + 5] = cz;
    positions[o + 6] = cx + hw; positions[o + 7] = cy + hh; positions[o + 8] = cz;
    positions[o + 9] = cx - hw; positions[o + 10] = cy + hh; positions[o + 11] = cz;
  };

  const commit = () => { geo.attributes.position.needsUpdate = true; };

  return { geometry: geo, positions, setQuad, commit };
}
