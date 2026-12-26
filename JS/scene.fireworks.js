/**
 * 窗外小剧场：八种「用户点一下才放」的原创静音视觉场景
 *
 *   fireworks  三发粉彩烟花（约 2.7s）
 *   petals     午后樱花雨（约 6.5s）
 *   fireflies  夜里萤火虫（约 6.0s）
 *   lanterns   升空的许愿灯（约 7.5s）
 *   newyear    新春红灯笼与金纸（约 7.2s）
 *   christmas  圣诞六角雪花与星光（约 7.0s）
 *   valentine  爱心与花瓣雨（约 6.8s）
 *   birthday   彩纸与上升气球（约 7.0s）
 *
 * 【全在玻璃外面】所有四边形都落在 z < ROOM.backZ 的后墙外侧，房间里的相机
 * 只能透过窗洞看到它们；没有一盏动态灯，全部靠 basic（不受光）材质自发光，
 * 所以既不会照亮房间，也不会和果冻 / 道具抢光照预算。
 *
 * 【为什么共用一个网格】十种形状画进同一张图集，原四格的画法保持不变，
 * 一个 BufferGeometry + 一份材质 = 永远 1 个 draw call；槽位在构建时
 * 一次性分配好，launch 只是重新写顶点，跑完不产生任何新对象。
 *
 * 【为什么不用 THREE.Points】跟 scene.particles.js 同一个理由：WebGPU 后端对
 * point 图元的支持依版本而定，顶点四边形更稳，还能各自控制宽高与倾斜。
 */

import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { ROOM, WINDOW } from './scene.room.config.js';

const TAU = Math.PI * 2;

/** 允许的场景名；原来的四种节目保持兼容。 */
export const WINDOW_SCENE_STYLES = Object.freeze([
  'fireworks', 'petals', 'fireflies', 'lanterns',
  'newyear', 'christmas', 'valentine', 'birthday',
]);

/** 每个场景自己的时长（秒）；reduced 版本另算 */
export const WINDOW_SCENE_DURATION = Object.freeze({
  fireworks: 2.72,
  petals: 6.5,
  fireflies: 6.0,
  lanterns: 7.5,
  newyear: 7.2,
  christmas: 7.0,
  valentine: 6.8,
  birthday: 7.0,
});

// 声音层只认识旧节目；新节目仅借用兼容的轻声提示，不引入音频或旋律。
const BURST_STYLE = Object.freeze({
  newyear: 'lanterns', christmas: 'fireflies', valentine: 'petals', birthday: 'petals',
});

// 图集格子：旧四格不变；4 红灯笼 / 5 雪花 / 6 星 / 7 心 / 8 彩纸 / 9 气球
const CELL = 128;
const CELLS = 10;
const ATLAS_W = CELL * CELLS;
const CELL_SPARK = 0;
const CELL_PETAL = 1;
const CELL_HALO = 2;
const CELL_LANTERN = 3;
const CELL_FESTIVE_LANTERN = 4;
const CELL_SNOWFLAKE = 5;
const CELL_STAR = 6;
const CELL_HEART = 7;
const CELL_CONFETTI = 8;
const CELL_BALLOON = 9;
const V_BOTTOM = 0.5 / CELL;
const V_TOP = (CELL - 0.5) / CELL;

const MAX_QUADS = 384;

const PETALS = 44;
const FIREFLIES = 28;
const LANTERNS = 12;

// 窗外景物的取景框（世界坐标）：默认机位透过窗洞刚好看到这一片
const VIEW = Object.freeze({
  halfX: 1.42,
  bottom: WINDOW.y - 0.92,
  top: WINDOW.y + 1.46,
  near: ROOM.backZ - 1.15,
  far: ROOM.backZ - 4.1,
});

const C_SPARK = ['#ffdb94', '#ffafd0', '#b2ecd7'].map(hex => new THREE.Color(hex));
const C_PETAL = ['#ffe4ef', '#ffcbdf', '#fff1f7', '#ffb9d3'].map(hex => new THREE.Color(hex));
const C_FLY = ['#ffeaa8', '#ffd98b', '#fff5c9'].map(hex => new THREE.Color(hex));
const C_LANTERN_GLOW = new THREE.Color('#ffb45e');
const C_LANTERN_BODY = new THREE.Color('#ffd8a3');
const C_LANTERN_DIM = new THREE.Color('#f0a15e');
const C_GOLD = new THREE.Color('#ffd163');
const C_SNOW = ['#edfaff', '#b9e7ff', '#ffffff'].map(hex => new THREE.Color(hex));
const C_LOVE = ['#ff81b4', '#ffd0e2', '#f35488', '#fff0f5'].map(hex => new THREE.Color(hex));
const C_PARTY = ['#ffba62', '#76dfcf', '#b9a0ff', '#ff85bf', '#9ad9ff'].map(hex => new THREE.Color(hex));
const C_WHITE = new THREE.Color('#ffffff');

const smooth = (t) => {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/** 确定性伪随机：构建时算一次种子，帧里不再碰 Math.random */
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 一张 1280×128 的图集：保留旧四格，追加六种节日形状。
 * 白色为主，颜色留给顶点色染。
 */
function makeSceneAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = CELL;
  const ctx = canvas.getContext('2d');

  // ① 火花：亮芯 + 柔和外晕
  //    窗外的东西只有几像素大，亮芯要占格子够大，缩到 2~4px 还能看见
  {
    const g = ctx.createRadialGradient(CELL / 2, CELL / 2, 0, CELL / 2, CELL / 2, CELL / 2 - 2);
    g.addColorStop(0.00, 'rgba(255,255,255,1)');
    g.addColorStop(0.26, 'rgba(255,255,255,0.98)');
    g.addColorStop(0.48, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.74, 'rgba(255,255,255,0.16)');
    g.addColorStop(1.00, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CELL, CELL);
    ctx.fillStyle = 'rgba(255,255,255,0.98)';
    ctx.beginPath();
    ctx.arc(CELL / 2, CELL / 2, 26, 0, TAU);
    ctx.fill();
  }

  // ② 花瓣：顶部带缺口的樱花瓣
  {
    ctx.save();
    ctx.translate(CELL, 0);
    const halo = ctx.createRadialGradient(64, 64, 4, 64, 64, 58);
    halo.addColorStop(0, 'rgba(255,255,255,0.30)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, CELL, CELL);

    ctx.beginPath();
    ctx.moveTo(64, 112);
    ctx.bezierCurveTo(28, 94, 26, 40, 52, 18);
    ctx.lineTo(64, 36);
    ctx.lineTo(76, 18);
    ctx.bezierCurveTo(102, 40, 100, 94, 64, 112);
    ctx.closePath();
    const body = ctx.createLinearGradient(64, 16, 64, 112);
    body.addColorStop(0.00, 'rgba(255,255,255,0.92)');
    body.addColorStop(0.55, 'rgba(255,255,255,0.98)');
    body.addColorStop(1.00, 'rgba(255,255,255,0.82)');
    ctx.fillStyle = body;
    ctx.fill();
    // 中脉 + 一点卷边阴影，翻转时看得出厚度
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(64, 40);
    ctx.quadraticCurveTo(60, 74, 64, 104);
    ctx.stroke();
    ctx.restore();
  }

  // ③ 光晕：萤火 / 灯笼外面那层散光
  {
    ctx.save();
    ctx.translate(CELL * 2, 0);
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
    g.addColorStop(0.00, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.24, 'rgba(255,255,255,0.34)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.11)');
    g.addColorStop(1.00, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CELL, CELL);
    ctx.restore();
  }

  // ④ 纸灯：奶油纸身 + 暖色下口 + 竹骨 + 提绳
  {
    ctx.save();
    ctx.translate(CELL * 3, 0);
    const outer = ctx.createRadialGradient(64, 92, 6, 64, 74, 62);
    outer.addColorStop(0, 'rgba(255,214,150,0.50)');
    outer.addColorStop(1, 'rgba(255,198,120,0)');
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, CELL, CELL);

    // 纸身
    ctx.beginPath();
    ctx.moveTo(43, 36);
    ctx.quadraticCurveTo(64, 22, 85, 36);
    ctx.lineTo(89, 92);
    ctx.quadraticCurveTo(64, 106, 39, 92);
    ctx.closePath();
    const paper = ctx.createLinearGradient(64, 24, 64, 104);
    paper.addColorStop(0.00, 'rgba(255,249,228,0.97)');
    paper.addColorStop(0.55, 'rgba(255,232,187,0.99)');
    paper.addColorStop(1.00, 'rgba(255,196,124,1)');
    ctx.fillStyle = paper;
    ctx.fill();

    // 竹骨
    ctx.strokeStyle = 'rgba(196,126,72,0.34)';
    ctx.lineWidth = 1.2;
    for (const x of [52, 64, 76]) {
      ctx.beginPath();
      ctx.moveTo(x, 32);
      ctx.lineTo(x, 101);
      ctx.stroke();
    }

    // 下口那一圈最亮的光
    const mouth = ctx.createRadialGradient(64, 97, 2, 64, 97, 28);
    mouth.addColorStop(0, 'rgba(255,246,196,1)');
    mouth.addColorStop(0.55, 'rgba(255,198,110,0.72)');
    mouth.addColorStop(1, 'rgba(255,170,70,0)');
    ctx.fillStyle = mouth;
    ctx.beginPath();
    ctx.ellipse(64, 97, 22, 10, 0, 0, TAU);
    ctx.fill();

    // 下口木圈 + 上口木圈
    ctx.fillStyle = 'rgba(158,101,58,0.85)';
    ctx.beginPath();
    ctx.ellipse(64, 101, 20, 5.5, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(170,116,70,0.75)';
    ctx.beginPath();
    ctx.ellipse(64, 34, 16, 4.5, 0, 0, TAU);
    ctx.fill();

    // 提绳
    ctx.strokeStyle = 'rgba(186,132,82,0.55)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(64, 30);
    ctx.lineTo(64, 12);
    ctx.stroke();
    ctx.restore();
  }

  // ⑤ 新春圆灯笼：红纸、金箍和流苏，区别于旧节目的升空纸灯。
  {
    ctx.save();
    ctx.translate(CELL * CELL_FESTIVE_LANTERN, 0);
    ctx.strokeStyle = '#ffd67a';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(64, 6); ctx.lineTo(64, 24); ctx.stroke();
    const red = ctx.createRadialGradient(52, 48, 4, 64, 60, 48);
    red.addColorStop(0, '#ffb076'); red.addColorStop(0.4, '#ff554e'); red.addColorStop(1, '#b91e3b');
    ctx.fillStyle = red;
    ctx.beginPath(); ctx.ellipse(64, 60, 43, 36, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,136,0.65)'; ctx.lineWidth = 2;
    for (const width of [17, 31]) {
      ctx.beginPath(); ctx.ellipse(64, 60, width, 35, 0, 0, TAU); ctx.stroke();
    }
    ctx.fillStyle = '#ffe29a';
    ctx.fillRect(45, 23, 38, 6); ctx.fillRect(45, 91, 38, 6);
    ctx.lineWidth = 2;
    for (let x = 58; x <= 70; x += 4) {
      ctx.beginPath(); ctx.moveTo(64, 97); ctx.lineTo(x, 122); ctx.stroke();
    }
    ctx.restore();
  }

  // ⑥ 六枝雪花，枝梢也有冰晶，不靠圆点冒充雪。
  {
    ctx.save(); ctx.translate(CELL * CELL_SNOWFLAKE + 64, 64);
    ctx.strokeStyle = 'rgba(255,255,255,0.96)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    for (let arm = 0; arm < 6; arm++) {
      ctx.save(); ctx.rotate(arm * TAU / 6);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -49);
      for (const y of [-24, -38]) {
        ctx.moveTo(-11, y + 8); ctx.lineTo(0, y); ctx.lineTo(11, y + 8);
      }
      ctx.stroke(); ctx.restore();
    }
    ctx.restore();
  }

  // ⑦ 五角星光，⑧ 完整爱心。
  {
    ctx.save(); ctx.translate(CELL * CELL_STAR + 64, 64);
    ctx.fillStyle = '#ffffff'; ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const r = i % 2 ? 20 : 53;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.save(); ctx.translate(CELL * CELL_HEART, 0);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(64, 113);
    ctx.bezierCurveTo(45, 94, 12, 70, 15, 42);
    ctx.bezierCurveTo(18, 12, 49, 10, 64, 34);
    ctx.bezierCurveTo(79, 10, 110, 12, 113, 42);
    ctx.bezierCurveTo(116, 70, 83, 94, 64, 113);
    ctx.closePath(); ctx.fill(); ctx.restore();
  }

  // ⑨ 斜折纸片；⑩ 带结和弯绳的气球。白底留给每颗粒子的顶点色。
  {
    ctx.save(); ctx.translate(CELL * CELL_CONFETTI, 0);
    ctx.fillStyle = '#ffffff'; ctx.beginPath();
    ctx.moveTo(28, 20); ctx.lineTo(101, 32); ctx.lineTo(92, 108); ctx.lineTo(23, 94);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(160,160,160,0.45)'; ctx.beginPath();
    ctx.moveTo(28, 20); ctx.lineTo(62, 67); ctx.lineTo(23, 94); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.translate(CELL * CELL_BALLOON, 0);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(64, 43, 34, 39, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(64, 80); ctx.lineTo(58, 88); ctx.lineTo(70, 88); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(64, 88); ctx.bezierCurveTo(48, 100, 80, 111, 62, 125); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.ellipse(51, 30, 6, 13, 0.35, 0, TAU); ctx.fill();
    ctx.restore();
  }

  const texture = linearMipmap(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  linearMipmap(texture);
  texture.needsUpdate = true;
  return texture;
}

/** 一片只在构建时分配、之后反复复用的四边形粒子场 */
function createAtlasField(count) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 12);
  const uvs = new Float32Array(count * 8);
  const colors = new Float32Array(count * 16);
  const index = new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) {
    const b = i * 4;
    const k = i * 6;
    index[k] = b; index[k + 1] = b + 1; index[k + 2] = b + 2;
    index[k + 3] = b; index[k + 4] = b + 2; index[k + 5] = b + 3;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, -12), 80);
  geometry.setDrawRange(0, 0);
  return { geometry, positions, uvs, colors };
}

/**
 * 建一个窗外小剧场。
 *
 * @param {{
 *   parent: THREE.Object3D,
 *   onBurst?: (index: number, style: string) => void,
 *   onStart?: (style: string) => void,
 * }} opts
 *   onBurst：烟花每发一次，其他节目开场一次（index = 0）；新节目的声音类型
 *   按 BURST_STYLE 映射为旧 ID。onStart 每次成功 launch 一次，始终传真实节目 ID。
 * @returns {{
 *   group: THREE.Group,
 *   style: string,
 *   active: boolean,
 *   duration: number,
 *   launch: (style?: string) => boolean,
 *   setStyle: (style: string) => boolean,
 *   update: (dt: number) => void,
 *   clear: () => void,
 *   dispose: () => void,
 * }}
 */
export function createWindowFireworks({ parent, onBurst = null, onStart = null } = {}) {
  const group = new THREE.Group();
  group.name = 'windowScenes';
  group.visible = false;
  parent.add(group);

  const field = createAtlasField(MAX_QUADS);
  const texture = makeSceneAtlas();
  const material = new THREE.MeshBasicNodeMaterial({
    map: texture,
    vertexColors: true,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(field.geometry, material);
  mesh.name = 'windowSceneQuads';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  // 玻璃 / 窗帘都是透明体：让这层排在最前面之后画，玻璃才能正常压在上面
  mesh.renderOrder = 12;
  group.add(mesh);

  const motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  // ---------- 构建时算一次：每一粒种子的起点 / 相位 / 尺寸 ----------
  const rng = makeRng(0x51ed270b);

  const petals = [];
  for (let i = 0; i < PETALS; i++) {
    const depth = rng();
    petals.push({
      x: WINDOW.x + (rng() * 2 - 1) * VIEW.halfX,
      y: lerp(VIEW.top, VIEW.bottom, rng()),
      z: lerp(VIEW.near, VIEW.far, depth),
      speed: 0.24 + rng() * 0.17,
      swayAmp: 0.17 + rng() * 0.2,
      swayFreq: 0.55 + rng() * 0.6,
      phase: rng() * TAU,
      spin: (rng() * 2 - 1) * 0.85,
      size: 0.085 + rng() * 0.06 + depth * 0.025,
      tint: Math.floor(rng() * C_PETAL.length),
    });
  }

  const fireflies = [];
  for (let i = 0; i < FIREFLIES; i++) {
    const depth = rng();
    fireflies.push({
      x: WINDOW.x + (rng() * 2 - 1) * (VIEW.halfX - 0.12),
      y: lerp(VIEW.bottom + 0.16, VIEW.top - 0.12, rng()),
      z: lerp(VIEW.near - 0.1, VIEW.near - 2.2, depth),
      size: 0.042 + rng() * 0.03 + depth * 0.02,
      /** 缓慢游走的三个不同频率，叠起来就「飘」了 */
      phase: rng() * TAU,
      phase2: rng() * TAU,
      phase3: rng() * TAU,
      wander: 0.32 + rng() * 0.34,
      bob: 0.16 + rng() * 0.16,
      tint: Math.floor(rng() * C_FLY.length),
    });
  }

  const lanterns = [];
  for (let i = 0; i < LANTERNS; i++) {
    const depth = rng();
    lanterns.push({
      x: WINDOW.x + (rng() * 2 - 1) * (VIEW.halfX - 0.15),
      y: VIEW.bottom + 0.05 + rng() * 0.45,
      z: lerp(VIEW.near - 0.25, VIEW.far + 0.2, depth),
      size: 0.15 + rng() * 0.06 - depth * 0.02,
      rise: 0.19 + rng() * 0.085,
      delay: i * 0.17 + rng() * 0.22,
      sway: 0.05 + rng() * 0.07,
      swayFreq: 0.4 + rng() * 0.35,
      phase: rng() * TAU,
    });
  }

  // 节日共用一份预分配种子；放在旧节目之后，保留旧节目随机布局。
  const festive = [];
  for (let i = 0; i < 64; i++) {
    festive.push({
      x: WINDOW.x + (rng() * 2 - 1) * VIEW.halfX,
      y: lerp(VIEW.bottom, VIEW.top, rng()),
      z: lerp(VIEW.near - 0.1, VIEW.far, rng()),
      phase: rng() * TAU,
      speed: 0.18 + rng() * 0.24,
      size: 0.075 + rng() * 0.07,
      spin: (rng() < 0.5 ? -1 : 1) * (0.5 + rng()),
    });
  }

  // 烟花三发的固定摆位（跟以前的观感保持一致）
  const bursts = [
    { delay: 0, x: WINDOW.x - 0.66, y: WINDOW.y + 0.78, color: C_SPARK[0] },
    { delay: 0.65, x: WINDOW.x + 0.56, y: WINDOW.y + 1.02, color: C_SPARK[1] },
    { delay: 1.25, x: WINDOW.x - 0.10, y: WINDOW.y + 1.18, color: C_SPARK[2] },
  ].map(b => ({ ...b, sounded: false }));
  const FIREWORK_RAYS = 32;
  const FIREWORK_TRAIL = 3;
  const FIREWORK_LIFE = 1.2;
  const FIREWORK_FLIGHT = 0.28;
  const FIREWORK_END = bursts[bursts.length - 1].delay + FIREWORK_FLIGHT + FIREWORK_LIFE;
  const zSparks = ROOM.backZ - 1.25;

  let style = 'fireworks';
  let age = 0;
  let active = false;
  let reduced = false;
  let disposed = false;
  let cursor = 0;
  let cueFired = false;

  function ancestorsVisible() {
    for (let obj = parent; obj; obj = obj.parent) if (!obj.visible) return false;
    return true;
  }

  function clear() {
    active = false;
    age = 0;
    cursor = 0;
    cueFired = false;
    group.visible = false;
    field.geometry.setDrawRange(0, 0);
  }

  /** 写一个四边形：中点、宽高、绕 Z 的倾角、图集格子、颜色、透明度 */
  function put(x, y, z, w, h, angle, cell, color, alpha) {
    if (cursor >= MAX_QUADS || alpha <= 0.002 || w <= 0 || h <= 0) return;
    const left = (cell * CELL + 0.5) / ATLAS_W;
    const right = ((cell + 1) * CELL - 0.5) / ATLAS_W;
    const c = Math.cos(angle), s = Math.sin(angle);
    const p = cursor * 12, q = cursor * 8, r = cursor * 16;
    for (let k = 0; k < 4; k++) {
      const dx = (k === 0 || k === 3 ? -0.5 : 0.5) * w;
      const dy = (k < 2 ? -0.5 : 0.5) * h;
      const rx = dx * c - dy * s;
      const ry = dx * s + dy * c;
      field.positions[p + k * 3] = x + rx;
      field.positions[p + k * 3 + 1] = y + ry;
      field.positions[p + k * 3 + 2] = z;
      field.uvs[q + k * 2] = (k === 0 || k === 3) ? left : right;
      field.uvs[q + k * 2 + 1] = k < 2 ? V_BOTTOM : V_TOP;
      const o = r + k * 4;
      field.colors[o] = color.r;
      field.colors[o + 1] = color.g;
      field.colors[o + 2] = color.b;
      field.colors[o + 3] = alpha;
    }
    cursor++;
  }

  function commit() {
    field.geometry.attributes.position.needsUpdate = true;
    field.geometry.attributes.uv.needsUpdate = true;
    field.geometry.attributes.color.needsUpdate = true;
    field.geometry.setDrawRange(0, cursor * 6);
  }

  // ---------- ① 烟花 ----------
  function drawFireworks() {
    const count = reduced ? 1 : bursts.length;
    // 放慢版只留一发，让它慢慢淡掉：寿命拉长到和这一场的时长对得上，
    // 否则 1.2 秒就熄了，后面 1 秒多是个空窗
    const life = reduced ? 2.5 : FIREWORK_LIFE;
    for (let b = 0; b < count; b++) {
      const burst = bursts[b];
      const local = age - burst.delay;
      if (local < 0) continue;
      const flight = reduced ? 0 : FIREWORK_FLIGHT;
      const t = local - flight;
      if (t >= life) continue;

      if (t < 0) {
        const u = smooth(local / flight);
        const y = WINDOW.y - 0.65 + u * (burst.y - WINDOW.y + 0.65);
        for (let j = 0; j < 4; j++) {
          put(burst.x, y - j * 0.065, zSparks,
            0.022 - j * 0.003, 0.037, 0, CELL_SPARK, burst.color, (1 - j / 4) * 0.62);
        }
        continue;
      }

      if (!reduced && !burst.sounded) {
        burst.sounded = true;
        onBurst?.(b, style);
      }
      if (reduced && !cueFired) {
        cueFired = true;
        onBurst?.(0, style);
      }

      const cx = reduced ? WINDOW.x : burst.x;
      const cy = reduced ? WINDOW.y + 0.92 : burst.y;
      // 整团光晕：窗子离相机远，光点只有一两像素，外面垫一层很淡的光才看得出是一发烟花
      const glowFade = 1 - smooth((t / life - 0.12) / 0.72);
      if (glowFade > 0.004) {
        const rr = reduced ? 0.82 : 0.78 + t * 0.55;
        put(cx, cy, zSparks - 0.01, rr * 2.1, rr * 2.1, 0, CELL_HALO, burst.color, glowFade * 0.3);
      }
      for (let i = 0; i < FIREWORK_RAYS; i++) {
        const a = i * TAU / FIREWORK_RAYS + b * 0.19;
        const speed = 1.55 + (i % 3) * 0.34;
        for (let j = 0; j < (reduced ? 1 : FIREWORK_TRAIL); j++) {
          const sparkAge = t - j * 0.042;
          if (sparkAge < 0) continue;
          const progress = sparkAge / life;
          const distance = reduced
            ? (0.27 + (i % 2) * 0.15) * (1 + progress * 0.18)
            : speed * (1 - Math.exp(-sparkAge * 2.3)) / 2.3;
          const x = cx + Math.cos(a) * distance;
          const y = cy + Math.sin(a) * distance - (reduced ? 0 : 0.21 * sparkAge * sparkAge);
          const fade = smooth(sparkAge / (reduced ? 0.28 : 0.09))
            * (1 - smooth((progress - 0.24) / 0.76));
          const size = (0.058 + (i % 3) * 0.010) * (1 - progress * 0.32) * (1 - j * 0.16);
          put(x, y, zSparks, size, size * 1.2, 0, CELL_SPARK, burst.color, fade * (0.92 - j * 0.22));
        }
      }
    }
  }

  // ---------- ② 樱花雨 ----------
  function drawPetals() {
    const band = VIEW.top - VIEW.bottom + 0.12;
    const envelope = reduced
      ? Math.min(smooth(age / 0.5), 1 - smooth((age - 2.5) / 0.9))
      : 1;
    const step = reduced ? 4 : 1;
    for (let i = 0; i < petals.length; i += step) {
      const p = petals[i];
      const fall = p.speed * (reduced ? 0.45 : 1) * age;
      const y = VIEW.top + 0.12 - ((p.y - VIEW.top - 0.12 - fall) % band + band) % band;
      const sway = reduced ? 0.16 : 1;
      const x = p.x + Math.sin(age * p.swayFreq + p.phase) * p.swayAmp * sway
        + Math.sin(age * 0.31 + p.phase * 1.7) * p.swayAmp * 0.35 * sway;
      // 视觉上「翻面」：宽度按余弦收窄，配上倾角就是薄薄一片在打转
      const flap = Math.cos(age * (reduced ? 0.5 : 1.55) + p.phase);
      const w = p.size * (0.34 + 0.66 * Math.abs(flap)) * 2.0;
      const h = p.size * 2.3;
      const angle = reduced ? flap * 0.08 : Math.sin(age * 1.1 + p.phase) * 0.55 + p.spin * age * 0.24;
      // 刚冒出来 / 快落地时轻轻淡掉，不要凭空出现
      const edge = smooth((y - VIEW.bottom) / 0.35) * smooth((VIEW.top + 0.12 - y) / 0.35);
      put(x, y, p.z, w, h, angle, CELL_PETAL, C_PETAL[p.tint], envelope * (0.74 + 0.22 * Math.abs(flap)) * edge);
    }
  }

  // ---------- ③ 萤火虫 ----------
  function drawFireflies() {
    const envelope = reduced
      ? Math.min(smooth(age / 0.6), 1 - smooth((age - 2.4) / 0.9))
      : 1;
    const step = reduced ? 2 : 1;
    for (let i = 0; i < fireflies.length; i += step) {
      const f = fireflies[i];
      const amp = reduced ? 0.22 : 1;
      const x = f.x
        + Math.sin(age * 0.52 + f.phase) * f.wander * amp
        + Math.sin(age * 1.33 + f.phase2) * f.wander * 0.22 * amp;
      const y = f.y
        + Math.sin(age * 0.37 + f.phase3) * f.bob * amp
        + Math.sin(age * 1.02 + f.phase2) * f.bob * 0.3 * amp;
      // 呼吸一样的明暗，最低也有底光，不会「闪」
      const pulse = 0.5 + 0.5 * Math.sin(age * (reduced ? 0.7 : 1.25) + f.phase);
      const alpha = (0.36 + 0.5 * pulse) * envelope;
      const size = f.size;
      const color = C_FLY[f.tint];
      // 光晕在外、亮芯在内，两层都用一个网格，仍然是 1 个 draw call
      put(x, y, f.z, size * 9.0, size * 9.0, 0, CELL_HALO, color, alpha * 0.44);
      put(x, y, f.z + 0.012, size * 1.9, size * 1.9, 0, CELL_SPARK, color, alpha);
    }
  }

  // ---------- ④ 许愿灯 ----------
  // 这一轮灯要飞多久（放慢版更短），launch 时定好，画的时候只用读
  let lanternDuration = WINDOW_SCENE_DURATION.lanterns;

  function drawLanterns() {
    const envelope = reduced
      ? Math.min(smooth(age / 0.7), 1 - smooth((age - 2.5) / 0.9))
      : 1;
    const step = reduced ? 3 : 1;
    for (let i = 0; i < lanterns.length; i += step) {
      const l = lanterns[i];
      const local = age - l.delay;
      if (local < 0) continue;
      const progress = Math.min(1, local / Math.max(0.001, lanternDuration - l.delay));
      // 升起来的同时缩一点：越远越小，才看得出是在往天上飘
      const shrink = 1 - 0.42 * progress;
      const y = l.y + l.rise * (reduced ? 0.55 : 1) * local;
      const x = l.x + Math.sin(age * l.swayFreq + l.phase) * l.sway * (reduced ? 0 : 1);
      if (y > VIEW.top + 0.55) continue;
      const fadeIn = smooth(local / 0.55);
      const fadeOut = 1 - smooth((y - (VIEW.top - 0.25)) / 0.8);
      const alpha = envelope * fadeIn * Math.max(0, fadeOut);
      if (alpha <= 0.004) continue;
      const w = l.size * 1.7 * shrink;
      const h = l.size * 2.4 * shrink;
      const swayAngle = Math.sin(age * l.swayFreq + l.phase) * 0.06 * (reduced ? 0 : 1);
      // 外面的暖光 → 纸身 → 下口更亮的芯
      put(x, y, l.z - 0.02, w * 4.2, h * 3.4, 0, CELL_HALO, C_LANTERN_GLOW, alpha * 0.34);
      put(x, y, l.z, w, h, swayAngle, CELL_LANTERN, C_LANTERN_BODY, alpha * 0.96);
      put(x, y - h * 0.34, l.z + 0.005, w * 0.5, h * 0.3, swayAngle, CELL_SPARK, C_LANTERN_DIM, alpha * 0.5);
    }
  }

  // 节日演出平缓淡入淡出；reduced 版减少数量，保留近乎静止的明信片构图。
  function festivalEnvelope() {
    const duration = durationFor(style);
    return smooth(age / 0.65) * (1 - smooth((age - duration + 0.85) / 0.85));
  }

  function fallingY(p, speed) {
    const band = VIEW.top - VIEW.bottom + 0.3;
    const offset = VIEW.top + 0.15 - p.y + age * speed;
    return VIEW.top + 0.15 - ((offset % band) + band) % band;
  }

  function edgeFade(y) {
    return smooth((y - VIEW.bottom) / 0.24) * smooth((VIEW.top + 0.15 - y) / 0.24);
  }

  // ⑤ 新春：高低错落的红灯笼轻摆，金纸沿斜线翻落。
  function drawNewyear() {
    const envelope = festivalEnvelope();
    const count = reduced ? 3 : 7;
    for (let i = 0; i < count; i++) {
      const p = festive[i];
      const x = WINDOW.x + (i - (count - 1) / 2) * (reduced ? 0.72 : 0.4);
      const y = WINDOW.y + 0.68 + (i % 2) * 0.3;
      const angle = Math.sin(age * 0.8 + p.phase) * (reduced ? 0.012 : 0.09);
      const w = (0.39 + (i % 3) * 0.035);
      put(x, y, p.z - 0.02, w * 1.9, w * 2.1, 0, CELL_HALO, C_GOLD, envelope * 0.17);
      put(x, y, p.z, w, w * 1.18, angle, CELL_FESTIVE_LANTERN, C_WHITE, envelope);
    }
    for (let i = 8; i < (reduced ? 18 : 56); i += reduced ? 2 : 1) {
      const p = festive[i];
      const y = reduced ? p.y : fallingY(p, p.speed * 1.3);
      const x = p.x + (reduced ? 0 : Math.sin(age * 0.8 + p.phase) * 0.17);
      const fold = reduced ? 0.8 : 0.3 + Math.abs(Math.cos(age * 2 + p.phase)) * 0.7;
      put(x, y, p.z, p.size * fold * 0.7, p.size * 1.15,
        reduced ? p.phase : p.phase + age * p.spin, CELL_CONFETTI, C_GOLD, envelope * edgeFade(y) * 0.9);
    }
  }

  // ⑥ 圣诞：冷白六角雪沿宽弧飘落，金色五角星缓慢呼吸，不做闪烁。
  function drawChristmas() {
    const envelope = festivalEnvelope();
    for (let i = 0; i < (reduced ? 16 : 52); i++) {
      const p = festive[i];
      const y = reduced ? p.y : fallingY(p, p.speed * 0.75);
      const x = p.x + Math.sin(age * 0.48 + p.phase) * (reduced ? 0.015 : 0.15);
      put(x, y, p.z, p.size * 1.35, p.size * 1.35,
        p.phase + age * p.spin * (reduced ? 0.012 : 0.15), CELL_SNOWFLAKE,
        C_SNOW[i % C_SNOW.length], envelope * edgeFade(y) * 0.84);
    }
    for (let i = 0; i < (reduced ? 3 : 8); i++) {
      const p = festive[56 + i];
      const alpha = envelope * (0.62 + 0.18 * Math.sin(age * 0.7 + p.phase));
      put(p.x, p.y, p.z - 0.01, p.size * 3, p.size * 3, 0, CELL_HALO, C_GOLD, alpha * 0.3);
      put(p.x, p.y, p.z, p.size * 1.5, p.size * 1.5, p.phase * 0.12, CELL_STAR, C_GOLD, alpha);
    }
  }

  // ⑦ 爱心花雨：饱满心形左右摇落，细小花瓣在它们之间随风掠过。
  function drawValentine() {
    const envelope = festivalEnvelope();
    for (let i = 0; i < (reduced ? 14 : 48); i++) {
      const p = festive[i];
      const heart = i % 3 !== 0;
      const y = reduced ? p.y : fallingY(p, p.speed * (heart ? 0.65 : 1.1));
      const x = p.x + Math.sin(age * 0.65 + p.phase) * (reduced ? 0.012 : 0.25);
      const angle = Math.sin(age * 0.8 + p.phase) * (reduced ? 0.025 : 0.28);
      const w = p.size * (heart ? 1.7 : 0.85);
      put(x, y, p.z, w, p.size * (heart ? 1.7 : 1.6), angle,
        heart ? CELL_HEART : CELL_PETAL, C_LOVE[i % C_LOVE.length], envelope * edgeFade(y) * 0.88);
    }
  }

  // ⑧ 生日：糖果色气球携弯绳向上升，折叠彩纸反向落下、翻转。
  function drawBirthday() {
    const envelope = festivalEnvelope();
    for (let i = 0; i < (reduced ? 4 : 10); i++) {
      const p = festive[i];
      const band = VIEW.top - VIEW.bottom + 0.5;
      const y = reduced ? p.y : VIEW.bottom - 0.15
        + ((p.y - VIEW.bottom + age * p.speed * 1.1) % band + band) % band;
      const x = p.x + Math.sin(age * 0.8 + p.phase) * (reduced ? 0.01 : 0.11);
      const angle = Math.sin(age * 0.7 + p.phase) * (reduced ? 0.01 : 0.07);
      put(x, y, p.z, p.size * 3.0, p.size * 4.2, angle, CELL_BALLOON,
        C_PARTY[i % C_PARTY.length], envelope * edgeFade(y));
    }
    for (let i = 12; i < (reduced ? 24 : 64); i++) {
      const p = festive[i];
      const y = reduced ? p.y : fallingY(p, p.speed * 1.5);
      const x = p.x + Math.sin(age + p.phase) * (reduced ? 0 : 0.13);
      const fold = reduced ? 0.75 : 0.2 + 0.8 * Math.abs(Math.cos(age * 2.8 + p.phase));
      put(x, y, p.z, p.size * fold * 0.8, p.size * 1.1,
        reduced ? p.phase : p.phase + age * p.spin * 1.3, CELL_CONFETTI,
        C_PARTY[i % C_PARTY.length], envelope * edgeFade(y) * 0.92);
    }
  }

  function draw() {
    cursor = 0;
    if (style === 'petals') drawPetals();
    else if (style === 'fireflies') drawFireflies();
    else if (style === 'lanterns') drawLanterns();
    else if (style === 'newyear') drawNewyear();
    else if (style === 'christmas') drawChristmas();
    else if (style === 'valentine') drawValentine();
    else if (style === 'birthday') drawBirthday();
    else drawFireworks();
    commit();
  }

  function durationFor(name) {
    const base = WINDOW_SCENE_DURATION[name] || 3;
    if (!reduced) return base;
    // 放慢版：只留一小段安静的淡出，不做满场运动
    const calm = Math.min(base, name === 'fireworks' ? 2.6 : 3.6);
    return calm;
  }

  function setStyle(next) {
    if (disposed) return false;
    if (!WINDOW_SCENE_STYLES.includes(next)) return false;
    if (next === style) return true;
    style = next;
    if (active) clear();
    return true;
  }

  /**
   * 放一场窗外小剧场。
   *   launch()          旧调用方式 = 烟花（兼容老代码，永远是烟花）
   *   launch('petals')  指定这一场演什么，选中状态会跟着变
   * 正在演的时候再按一次直接忽略（false），不会打断也不会叠加。
   */
  function launch(next) {
    if (disposed) return false;
    if (active || document.hidden || !ancestorsVisible()) return false;
    const wanted = next === undefined ? 'fireworks' : next;
    if (!WINDOW_SCENE_STYLES.includes(wanted)) return false;
    style = wanted;
    reduced = Boolean(motion && motion.matches);
    active = true;
    age = 0;
    cursor = 0;
    cueFired = false;
    for (const b of bursts) b.sounded = false;
    // 让每个灯知道自己这一轮要飞多久（放慢版更短）
    lanternDuration = durationFor('lanterns');
    group.visible = true;
    draw();
    // 非烟花开场只提示一次；声音兼容映射不影响 onStart 收到的真实新 ID。
    if (style !== 'fireworks') onBurst?.(0, BURST_STYLE[style] || style);
    onStart?.(style);
    return true;
  }

  function update(dt) {
    if (!active || disposed) return;
    if (document.hidden || !ancestorsVisible()) { clear(); return; }
    if (Boolean(motion && motion.matches) !== reduced) { clear(); return; }
    // 只吃 delta：主循环已经把 dt 封顶在 0.05，切到后台时 visibilitychange 会直接清掉，
    // 所以这里不需要再用墙钟兜底（那会让手动步进的测试变成不可复现）
    if (!Number.isFinite(dt) || dt <= 0) return;
    age += dt;
    if (age >= durationFor(style) + 0.35) { clear(); return; }
    draw();
  }

  const onVisibility = () => { if (document.hidden) clear(); };
  const onMotion = () => { if (active) clear(); };
  document.addEventListener('visibilitychange', onVisibility);
  motion?.addEventListener?.('change', onMotion);
  clear();

  return {
    group,
    launch,
    setStyle,
    update,
    clear,
    get style() { return style; },
    get active() { return active; },
    get duration() { return durationFor(style); },
    dispose() {
      if (disposed) return;
      clear();
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      motion?.removeEventListener?.('change', onMotion);
      group.removeFromParent();
      field.geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
