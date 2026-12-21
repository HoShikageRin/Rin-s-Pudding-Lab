/**
 * 果冻花纹（全身包裹版）
 *
 * 以前花纹只画在「表情贴片」上，所以只出现在正面那一块；
 * 现在改成生成一张**可平铺（tileable）的花纹贴图**，直接作为果冻本体材质的 map，
 * 于是花纹会包裹整个几何体（前后左右、顶盖、底盘都有）。
 *
 * 贴图规则：
 *   · 底色纯白 → 作为 map 时「乘以 1」，不会改变果冻本身的渐变颜色
 *   · 花纹用用户选的颜色 + 浓淡（alpha）画上去 → 相当于给果冻染色花纹
 *   · 所有图案都按 tile 偏移重复绘制，四边接缝处无缝
 */

import { makeRng, hashSeed } from './jelly.gridmesh.js';

export const PATTERN_LIST = [
  { id: 'none',     names: { 'zh-CN': '无花纹', 'zh-TW': '無花紋', en: 'None' } },
  { id: 'dots',     names: { 'zh-CN': '圆点', 'zh-TW': '圓點', en: 'Dots' } },
  { id: 'stripe',   names: { 'zh-CN': '斜条纹', 'zh-TW': '斜條紋', en: 'Stripes' } },
  { id: 'checker',  names: { 'zh-CN': '小格子', 'zh-TW': '小格子', en: 'Checker' } },
  { id: 'star',     names: { 'zh-CN': '小星星', 'zh-TW': '小星星', en: 'Stars' } },
  { id: 'heart',    names: { 'zh-CN': '小爱心', 'zh-TW': '小愛心', en: 'Hearts' } },
  { id: 'spiral',   names: { 'zh-CN': '螺旋', 'zh-TW': '螺旋', en: 'Spiral' } },
  { id: 'cloud',    names: { 'zh-CN': '云朵', 'zh-TW': '雲朵', en: 'Cloud' } },
  { id: 'tiger',    names: { 'zh-CN': '虎纹', 'zh-TW': '虎紋', en: 'Tiger' } },
  { id: 'cow',      names: { 'zh-CN': '奶牛斑', 'zh-TW': '奶牛斑', en: 'Cow spots' } },
  { id: 'grid',     names: { 'zh-CN': '细网格', 'zh-TW': '細網格', en: 'Fine Grid' } },
  { id: 'wave',     names: { 'zh-CN': '波浪', 'zh-TW': '波浪', en: 'Waves' } },
  { id: 'bubble',   names: { 'zh-CN': '气泡', 'zh-TW': '氣泡', en: 'Bubbles' } },
  { id: 'sprinkle', names: { 'zh-CN': '糖针', 'zh-TW': '糖針', en: 'Sprinkles' } },
  { id: 'flower',   names: { 'zh-CN': '小花', 'zh-TW': '小花', en: 'Flowers' } },
  { id: 'sakura',   names: { 'zh-CN': '樱花瓣', 'zh-TW': '櫻花瓣', en: 'Petals' } },
  { id: 'lightning',names: { 'zh-CN': '闪电', 'zh-TW': '閃電', en: 'Lightning' } },
  { id: 'marble',   names: { 'zh-CN': '大理石纹', 'zh-TW': '大理石紋', en: 'Marble' } },
  { id: 'leopard',  names: { 'zh-CN': '豹纹', 'zh-TW': '豹紋', en: 'Leopard' } },
  { id: 'confetti', names: { 'zh-CN': '彩色碎屑', 'zh-TW': '彩色碎屑', en: 'Confetti' } },
  { id: 'rainbow',  names: { 'zh-CN': '彩虹斜纹', 'zh-TW': '彩虹斜紋', en: 'Rainbow' } },
  // ---- 第 80 轮新增花纹 ----
  { id: 'paw',      names: { 'zh-CN': '小爪印', 'zh-TW': '小爪印', en: 'Paw Prints' } },
  { id: 'moon',     names: { 'zh-CN': '月牙', 'zh-TW': '月牙', en: 'Moons' } },
  { id: 'cherry',   names: { 'zh-CN': '樱桃', 'zh-TW': '櫻桃', en: 'Cherries' } },
  { id: 'lemon',    names: { 'zh-CN': '柠檬片', 'zh-TW': '檸檬片', en: 'Lemon Slices' } },
  { id: 'diamond',  names: { 'zh-CN': '菱形', 'zh-TW': '菱形', en: 'Diamonds' } },
  { id: 'triangle', names: { 'zh-CN': '小三角', 'zh-TW': '小三角', en: 'Triangles' } },
  { id: 'ring',     names: { 'zh-CN': '圆环', 'zh-TW': '圓環', en: 'Rings' } },
  { id: 'zigzag',   names: { 'zh-CN': '锯齿折线', 'zh-TW': '鋸齒折線', en: 'Zigzag' } },
  { id: 'plaid',    names: { 'zh-CN': '格纹', 'zh-TW': '格紋', en: 'Plaid' } },
  { id: 'clover',   names: { 'zh-CN': '四叶草', 'zh-TW': '四葉草', en: 'Clover' } },
  // ---- 表皮肌理（第 28 轮新增）：不改变颜色，只做「表面的手感质感」 ----
  { id: 'skinGroove', names: { 'zh-CN': '表皮肌理 · 浅色刻痕凹格', 'zh-TW': '表皮肌理 · 淺色刻痕凹格', en: 'Skin · Pale Groove Cells' } },
  { id: 'skinRidge',  names: { 'zh-CN': '表皮肌理 · 凸起棱线', 'zh-TW': '表皮肌理 · 凸起稜線', en: 'Skin · Raised Ridges' } },
];

const TAU = Math.PI * 2;

/**
 * 生成一张 512×512 的可平铺花纹贴图（白底 + 花纹）
 *
 * @param {HTMLCanvasElement} canvas 目标画布（正方形）
 * @param {object} o
 * @param {string} o.style   花纹 id
 * @param {string} o.color   花纹颜色（hex）
 * @param {number} o.alpha   花纹浓淡 0..1
 * @param {number} [o.scale] 花纹密度
 */
export function drawWrapPattern(canvas, o = {}) {
  const size = Math.min(canvas.width, canvas.height);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (size <= 0) return canvas;

  // o.transparent = true 时画布留透明，花纹只作为「印花层」叠在果冻表面；
  // 否则铺满白底，可以当 map 用（白色部分不改变本体颜色）。
  if (!o.transparent) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const style = o.style || 'none';
  if (style === 'none') return canvas;

  const color = o.color || '#FFFFFF';
  const alpha = o.alpha == null ? 0.16 : o.alpha;
  if (alpha <= 0.001) return canvas;

  const scale = o.scale == null ? 1 : o.scale;
  const rng = makeRng(hashSeed('wrap|' + style + '|' + (o.seed || '')));

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 单位都按 512 画布缩放
  const k = size / 512;

  switch (style) {
    case 'dots':    drawTileGrid(ctx, size, k, 7.0, (px, py) => { ctx.beginPath(); ctx.arc(px, py, 5.0 * k, 0, TAU); ctx.fill(); }); break;
    case 'bubble':  drawTileGrid(ctx, size, k, 12.0, (px, py) => {
      const r = (2.2 + rng() * 5.5) * k;
      ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.lineWidth = 1.4 * k; ctx.stroke();
    }); break;
    case 'stripe':  drawTileGrid(ctx, size, k, 7.0, (px, py) => {
      ctx.beginPath(); ctx.moveTo(px - 8 * k, py + 8 * k); ctx.lineTo(px + 8 * k, py - 8 * k); ctx.lineWidth = 2.4 * k; ctx.stroke();
    }); break;
    case 'checker': drawTileGrid(ctx, size, k, 7.0, (px, py, i, j) => {
      if ((i + j) % 2 === 0) ctx.fillRect(px - 12 * k, py - 12 * k, 24 * k, 24 * k);
    }); break;
    case 'star':    drawTileGrid(ctx, size, k, 10.0, (px, py) => starPath(ctx, px, py, 5.0 * k, 2.1 * k, 5)); break;
    case 'heart':   drawTileGrid(ctx, size, k, 10.0, (px, py) => heartPath(ctx, px, py, 5.0 * k)); break;
    case 'spiral':  drawTileGrid(ctx, size, k, 12.0, (px, py) => spiralPath(ctx, px, py, 7.0 * k, 1.6)); break;
    case 'cloud':   drawTileGrid(ctx, size, k, 16.0, (px, py) => {
      ctx.beginPath(); ctx.arc(px - 5 * k, py + 2 * k, 6 * k, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(px, py - 3 * k, 8 * k, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(px + 6 * k, py + 2 * k, 6 * k, 0, TAU); ctx.fill();
    }); break;
    case 'flower':  drawTileGrid(ctx, size, k, 14.0, (px, py) => {
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * TAU;
        ctx.beginPath();
        ctx.ellipse(px + Math.cos(a) * 4.2 * k, py + Math.sin(a) * 4.2 * k, 3.4 * k, 2.6 * k, a, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath(); ctx.arc(px, py, 2.2 * k, 0, TAU); ctx.fill();
    }); break;
    case 'sakura':  drawTileGrid(ctx, size, k, 15.0, (px, py) => {
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * TAU - Math.PI / 2;
        ctx.beginPath();
        ctx.ellipse(px + Math.cos(a) * 5 * k, py + Math.sin(a) * 5 * k, 4.2 * k, 2.4 * k, a, 0, TAU);
        ctx.fill();
      }
    }); break;
    case 'sprinkle': drawTileGrid(ctx, size, k, 11.0, (px, py) => {
      const a = rng() * Math.PI;
      const l = (5 + rng() * 5) * k;
      ctx.beginPath();
      ctx.moveTo(px - Math.cos(a) * l, py - Math.sin(a) * l);
      ctx.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
      ctx.lineWidth = 2.4 * k; ctx.stroke();
    }); break;
    case 'confetti': drawTileGrid(ctx, size, k, 11.0, (px, py) => {
      const a = rng() * TAU;
      ctx.save(); ctx.translate(px, py); ctx.rotate(a);
      ctx.fillRect(-4 * k, -2 * k, 8 * k, 4 * k);
      ctx.restore();
    }); break;
    case 'grid':    drawTileGrid(ctx, size, k, 10.0, () => {}); lineGrid(ctx, size, k, 10.0, 1.6); break;
    case 'wave':    drawWaves(ctx, size, k, 8); break;
    case 'lightning': drawTileGrid(ctx, size, k, 22.0, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px - 2 * k, py - 9 * k);
      ctx.lineTo(px + 5 * k, py - 1 * k);
      ctx.lineTo(px + 1 * k, py + 1 * k);
      ctx.lineTo(px + 6 * k, py + 9 * k);
      ctx.lineWidth = 2.2 * k; ctx.stroke();
    }); break;
    case 'marble':  drawMarble(ctx, size, k, color, rng); break;
    case 'leopard': drawTileGrid(ctx, size, k, 18.0, (px, py) => {
      const r = (4 + rng() * 4) * k;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 1.3, r, rng() * TAU, 0, TAU);
      ctx.lineWidth = 2.6 * k;
      ctx.stroke();
      ctx.beginPath(); ctx.arc(px + r * 0.4, py, r * 0.45, 0, TAU); ctx.fill();
    }); break;
    case 'tiger':   drawTiger(ctx, size, k); break;
    case 'cow':     drawCow(ctx, size, k, rng); break;
    case 'rainbow': drawRainbow(ctx, size, k); break;
    case 'paw':     drawTileGrid(ctx, size, k, 14.0, (px, py) => {
      ctx.beginPath(); ctx.ellipse(px, py + 4 * k, 6 * k, 5 * k, 0, 0, TAU); ctx.fill();
      for (let p = 0; p < 4; p++) {
        const a = (-0.9 + p * 0.6);
        ctx.beginPath();
        ctx.ellipse(px + Math.sin(a) * 7 * k, py - 4 * k - Math.cos(a) * 3 * k, 2 * k, 2.8 * k, a, 0, TAU);
        ctx.fill();
      }
    }); break;
    case 'moon':    drawTileGrid(ctx, size, k, 13.0, (px, py) => {
      ctx.beginPath(); ctx.arc(px, py, 7 * k, 0, TAU); ctx.fill();
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(px + 3.5 * k, py - 2 * k, 6 * k, 0, TAU); ctx.fill();
      ctx.restore();
    }); break;
    case 'cherry':  drawTileGrid(ctx, size, k, 16.0, (px, py) => {
      ctx.beginPath(); ctx.arc(px - 4 * k, py + 4 * k, 4.5 * k, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(px + 5 * k, py + 5 * k, 4.5 * k, 0, TAU); ctx.fill();
      ctx.lineWidth = 1.6 * k;
      ctx.beginPath(); ctx.moveTo(px - 4 * k, py + 4 * k); ctx.quadraticCurveTo(px, py - 6 * k, px + 3 * k, py - 8 * k); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px + 5 * k, py + 5 * k); ctx.quadraticCurveTo(px + 3 * k, py - 4 * k, px + 3 * k, py - 8 * k); ctx.stroke();
    }); break;
    case 'lemon':   drawTileGrid(ctx, size, k, 16.0, (px, py) => {
      ctx.beginPath(); ctx.arc(px, py, 8 * k, 0, TAU); ctx.lineWidth = 1.8 * k; ctx.stroke();
      for (let p = 0; p < 6; p++) {
        const a = p / 6 * TAU;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * 7 * k, py + Math.sin(a) * 7 * k); ctx.lineWidth = 1.2 * k; ctx.stroke();
      }
    }); break;
    case 'diamond': drawTileGrid(ctx, size, k, 12.0, (px, py) => {
      ctx.beginPath(); ctx.moveTo(px, py - 7 * k); ctx.lineTo(px + 6 * k, py); ctx.lineTo(px, py + 7 * k); ctx.lineTo(px - 6 * k, py); ctx.closePath(); ctx.fill();
    }); break;
    case 'triangle': drawTileGrid(ctx, size, k, 12.0, (px, py) => {
      ctx.beginPath(); ctx.moveTo(px, py - 6 * k); ctx.lineTo(px + 6 * k, py + 5 * k); ctx.lineTo(px - 6 * k, py + 5 * k); ctx.closePath(); ctx.fill();
    }); break;
    case 'ring':    drawTileGrid(ctx, size, k, 11.0, (px, py) => {
      ctx.beginPath(); ctx.arc(px, py, 5 * k, 0, TAU); ctx.lineWidth = 2.2 * k; ctx.stroke();
    }); break;
    case 'zigzag':  drawZigzag(ctx, size, k, 7); break;
    case 'plaid':   drawPlaid(ctx, size, k); break;
    case 'clover':  drawTileGrid(ctx, size, k, 15.0, (px, py) => {
      for (let p = 0; p < 4; p++) {
        const a = p / 4 * TAU + Math.PI / 4;
        ctx.beginPath(); ctx.ellipse(px + Math.cos(a) * 3.6 * k, py + Math.sin(a) * 3.6 * k, 3.4 * k, 2.6 * k, a, 0, TAU); ctx.fill();
      }
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + 2 * k, py + 9 * k); ctx.lineWidth = 1.6 * k; ctx.stroke();
    }); break;
    // ---- 表皮肌理两种（第 28 轮）----
    // 都不上色：只用「比底色亮一点 / 暗一点」的极浅灰来画起伏，
    // 挂在 map 上时就是把本体颜色按明暗调制一下 —— 读起来是「表面的凹凸」，
    // 不是「贴了一块花纹」，也不会抢掉果冻本身的果味渐变。
    case 'skinGroove': drawSkinGroove(ctx, size, k, alpha); break;
    case 'skinRidge':  drawSkinRidge(ctx, size, k, alpha); break;
    default: break;
  }

  ctx.restore();

  // 左上角留一小块「纯白采样区」：耳朵 / 角等不该有花纹的几何，
  // 它们的 UV 全部指到这里（采样白色 = 不影响自身颜色）。
  // 透明模式下这块要保持透明，否则耳朵上会顶出一个白点。
  if (!o.transparent) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 8, 8);
    ctx.restore();
  }

  return canvas;
}

/* ---------------- 绘制基元（全部按 tile 重复，保证无缝） ---------------- */

/** 在一张画布上按网格撒图案；回调会拿到每个格子中心坐标 */
function drawTileGrid(ctx, size, k, step, cb) {
  const n = Math.max(1, Math.round(size / (step * 4)));   // 每边多少格
  const cell = size / n;
  let idx = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const px = (i + 0.5) * cell;
      const py = (j + 0.5) * cell;
      idx++;
      cb(px, py, i, j, idx);
    }
  }
}

function lineGrid(ctx, size, k, step, w) {
  const n = Math.max(1, Math.round(size / (step * 4)));
  const cell = size / n;
  ctx.lineWidth = w * k;
  for (let i = 0; i <= n; i++) {
    const p = i * cell;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
  }
}

function drawWaves(ctx, size, k, rows) {
  const amp = size / (rows * 4);
  ctx.lineWidth = 3 * k;
  for (let r = 0; r < rows; r++) {
    const y0 = ((r + 0.5) / rows) * size;
    ctx.beginPath();
    for (let x = 0; x <= size; x += size / 64) {
      const y = y0 + Math.sin((x / size) * TAU * 2) * amp;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawZigzag(ctx, size, k, rows) {
  ctx.lineWidth = 3 * k;
  const step = size / 24;
  for (let r = 0; r < rows; r++) {
    const y0 = ((r + 0.5) / rows) * size;
    const amp = size / (rows * 6);
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const x = i * step;
      const y = y0 + (i % 2 === 0 ? -amp : amp);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawPlaid(ctx, size, k) {
  const n = 8;
  const cell = size / n;
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0) {
      ctx.fillRect(i * cell, 0, cell * 0.5, size);
      ctx.fillRect(0, i * cell, size, cell * 0.5);
    }
  }
}

function drawMarble(ctx, size, k, color, rng) {
  ctx.lineWidth = 3.2 * k;
  for (let i = 0; i < 9; i++) {
    const x0 = rng() * size, y0 = rng() * size;
    const ph = rng() * TAU;
    ctx.beginPath();
    for (let t = 0; t <= 40; t++) {
      const u = t / 40;
      const x = x0 + (u - 0.5) * size * 1.2;
      const y = y0 + Math.sin(u * TAU * 1.6 + ph) * size * 0.08 + (u - 0.5) * size * 0.3;
      if (t === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawTiger(ctx, size, k) {
  ctx.lineWidth = 7 * k;
  for (let i = 0; i < 7; i++) {
    const y = ((i + 0.5) / 7) * size;
    ctx.beginPath();
    for (let x = 0; x <= size; x += size / 40) {
      const yy = y + Math.sin((x / size) * TAU * 2 + i) * size * 0.02;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
}

function drawCow(ctx, size, k, rng) {
  for (let i = 0; i < 5; i++) {
    const px = rng() * size, py = rng() * size;
    const rx = (size / 12) * (0.9 + rng() * 0.8);
    const ry = (size / 14) * (0.9 + rng() * 0.8);
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, rng() * TAU, 0, TAU);
    ctx.fill();
  }
}

function drawRainbow(ctx, size, k) {
  const cols = ['#FF9AA2', '#FFDAC1', '#FFF5A6', '#B5EAD7', '#A6C8FF', '#C7A6FF'];
  ctx.lineWidth = 9 * k;
  for (let i = 0; i < 18; i++) {
    ctx.strokeStyle = cols[i % cols.length];
    const off = (i / 18) * size * 1.0;
    ctx.beginPath();
    ctx.moveTo(off - size, size + 2);
    ctx.lineTo(off + size, -2);
    ctx.stroke();
  }
}

/* ---------------- 表皮肌理两种（第 28 轮） ---------------- */

/** 可平铺的 2D value noise：格子索引按 cells 取模，所以四边天然无缝 */
function tileNoise(px, py, cells, seed) {
  const x = px * cells, y = py * cells;
  const i0 = Math.floor(x), j0 = Math.floor(y);
  const fx = x - i0, fy = y - j0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const m = (v) => ((v % cells) + cells) % cells;
  const iA = m(i0), iB = m(i0 + 1), jA = m(j0), jB = m(j0 + 1);
  const a = hash2(iA, jA, seed), b = hash2(iB, jA, seed);
  const c = hash2(iA, jB, seed), d = hash2(iB, jB, seed);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

/** 确定性哈希 → 0..1 */
function hash2(i, j, seed) {
  let h = (i * 374761393 + j * 668265263 + seed * 1442695040) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 多倍频叠加（低频占绝对主导 → 得到大片、舒展的起伏，而不是噪点） */
function tileFbm(px, py, baseCells, octaves, seed, gain) {
  let sum = 0, amp = 1, norm = 0, cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(px, py, cells, seed + o * 131);
    norm += amp;
    amp *= gain;
    cells *= 2;
  }
  return sum / Math.max(1e-9, norm);
}

/**
 * 「脊线」场：把噪声在 0.5 处折一下再取反 → 值在 0.5 的地方形成一条条
 * 连续、蜿蜒的脊，而不是一颗颗孤立的点。倍频只取 2~3 层、增益压得很低，
 * 于是这些脊天生就是**宽而平缓的带**，粗细还会缓慢变化。
 */
function tileRidge(px, py, baseCells, octaves, seed, gain) {
  let sum = 0, amp = 1, norm = 0, cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(px, py, cells, seed + o * 197);
    const r = 1 - Math.abs(n * 2 - 1);      // 0..1，脊在 1
    // 压平一点，避免脊顶出现尖峰
    sum += amp * (r * r * (3 - 2 * r));
    norm += amp;
    amp *= gain;
    cells *= 2;
  }
  return sum / Math.max(1e-9, norm);
}

/** 环绕式方框模糊（像素级处理，四边 wrap → 模糊后依然可平铺无缝） */
function wrapBlur(field, w, h, radius, passes) {
  const tmp = new Float32Array(field.length);
  const span = radius * 2 + 1;
  for (let p = 0; p < passes; p++) {
    // 横向
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let d = -radius; d <= radius; d++) {
          acc += field[row + (((x + d) % w) + w) % w];
        }
        tmp[row + x] = acc / span;
      }
    }
    // 纵向
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let acc = 0;
        for (let d = -radius; d <= radius; d++) {
          acc += tmp[(((y + d) % h) + h) % h * w + x];
        }
        field[y * w + x] = acc / span;
      }
    }
  }
}

/**
 * 表皮肌理：果冻**脱模时被模具拉出、又回弹**留下的浅软褶皱
 * ------------------------------------------------------------------
 * 用户的要求（逐条对应）：
 *   · 极浅、连续、柔和舒展的**曲面褶皱**，不是颗粒 / 斑点 / 噪点 / 小坑；
 *   · 纹路是「大片、流动、平缓、蜿蜒的浅波纹」，粗细缓慢变化，过渡顺滑；
 *   · 分布不均匀：局部密一点，局部几乎平滑，没有重复格子；
 *   · 质感是湿润胶体的拉伸痕迹，不是磨砂、砂纸、腐蚀坑；
 *   · 高光只被柔和扭曲，不能碎成一堆亮片。
 *
 * 为什么是 normalMap 而不是 bumpMap：
 *   three r187 的 NodeMaterial（WebGPU 渲染路径）里本来就**没有任何 bumpMap
 *   的着色实现**（`bumpMap` 只出现在材质属性表与序列化里）。实测把
 *   bumpScale 从 0 拉到 20，画面差异分别是 0.10 / 0.43 / 0.20 —— 完全没有
 *   随强度增长；而同一张条纹图挂成 `normalMap`（normalScale 3）差异是 0.99。
 *   所以「起伏」必须走 normalMap（切线空间法线贴图），高度图只作为生成它的
 *   中间结果。这仍然是「贴图」而不是网格褶皱，符合用户的要求。
 *
 * 形态是怎么做出来的：
 *   1) 域扭曲：低频噪声把采样坐标揉开，褶皱于是蜿蜒、不再是直条纹；
 *   2) 朝向场：另一层低频噪声给出**局部朝向**，每个区域拉长方向自己转，
 *      所以长弧的走向会自然转折 —— 这是「流动感」的来源；
 *   3) 各向异性取样：沿朝向拉长（stretch 倍）→ 得到长而窄的软褶带，
 *      而不是圆坑；
 *   4) 叠一层更慢的场，让褶皱有长有短、互相穿插；
 *   5) 低频遮罩把部分区域压到近乎平滑（分布不均匀）；
 *   6) 重整幅度 + 环绕模糊，彻底抹掉像素级细节与硬边。
 *
 * @param {HTMLCanvasElement} canvas
 * @param {string} kind 'groove'（凹陷的长弧软褶：褶是**凹**下去的）
 *                     'ridge'（凸起的长弧棱线：同一套褶，但**鼓**起来）
 * @param {number} strength 0..1 起伏强度
 */
/**
 * 本体 UV 的长宽比：u 绕赤道一整圈 ≈ 2π×3.2 ≈ 20.1 个世界单位，
 * v 只跨 3.8 的高度 —— 也就是说同一张贴图在横向被拉宽了 5.4 倍。
 *
 * 【这是之前「怎么调都像一片片明暗」的真正原因】
 * 直接在 UV 空间里按 cells 采样，横向频率只有纵向的 1/5.4，任何图案到了
 * 画面上都会被抹成横向的团块。所以下面一律先把 u 乘上这个长宽比，
 * 换到**世界尺度**再采样：图案在屏幕上是等比的，褶皱才是褶皱，不是斑。
 */
const SKIN_UV_ASPECT = 5.45;

const SKIN_STYLES = {
  // 凹陷（浅刻痕凹格）：褶带略宽、更疏，像软胶被模具吸住再脱开
  groove: {
    sign: -1,
    c1: 2.4, s1: 1.05,   // 主褶：宽而软
    c2: 4.6, s2: 1.50,   // 次褶：细一档，互相穿插
    w1: 0.72,            // 主褶权重
    gateW: 0.62,         // 遮罩宽度：越大 → 越多区域有纹路
    seedA: 53, seedB: 151,
    warp: 0.20,          // 域扭曲幅度（世界尺度）
    orient: 2.0,         // 朝向场转幅（π 的倍数）
  },
  // 凸起（凸起棱线）：同一套褶，只是**鼓**起来
  ridge: {
    sign: 1,
    c1: 3.2, s1: 1.10,
    c2: 6.0, s2: 1.60,
    w1: 0.70,
    gateW: 0.60,
    seedA: 53, seedB: 151,
    warp: 0.20,
    orient: 2.0,
  },
};

/**
 * 生成归一化（-1..1）的褶皱高度场。kind 未知时按 groove 处理。
 * 这是 groove / ridge 两种肌理共用的「同一套褶」，只靠 sign 与带宽区分凹凸。
 *
 * 采样一律在**世界尺度**做（见 SKIN_UV_ASPECT 的说明）：
 *   u 先乘 5.45 再参与噪声，图案在画面上才是等比的、看得出是「皱」，
 *   而不是被 UV 拉宽成一团团的明暗。
 */
function buildSkinField(kind) {
  const P = SKIN_STYLES[kind] || SKIN_STYLES.groove;
  const W = 512, H = 512;
  const f = new Float32Array(W * H);
  const A = SKIN_UV_ASPECT;

  for (let y = 0; y < H; y++) {
    const py = y / H;
    for (let x = 0; x < W; x++) {
      const px = x / W;

      // ---- 0) 换到世界尺度：u 方向按周长/高度压缩，图案等比 ----
      const wx0 = px * A, wy0 = py;

      // ---- 1) 域扭曲：低频、平缓，只让褶皱略微蜿蜒（不是揉碎） ----
      const dxw = (tileFbm(px, py, 1.0, 2, 11, 0.5) - 0.5) * P.warp;
      const dyw = (tileFbm(px, py, 1.0, 2, 29, 0.5) - 0.5) * P.warp;

      // ---- 2) 朝向场：每个区域的褶皱方向缓慢转动 ----
      const ang = (tileFbm(px, py, 1.0, 2, 37, 0.5) - 0.5) * Math.PI * P.orient;
      const ca = Math.cos(ang), sa = Math.sin(ang);

      // ---- 3) 沿朝向旋转，并按 s1 / s2 分别拉伸 → 长而窄的软褶带 ----
      const qx = wx0 + dxw, qy = wy0 + dyw;
      const u = (qx * ca + qy * sa) / A;
      const v = (-qx * sa + qy * ca) / A;

      // ---- 4) 主褶（宽）+ 次褶（细），互相穿插 ----
      const n1 = tileFbm(u * P.c1, v * P.s1, 2, 2, P.seedA, 0.42);
      const r1 = 1 - Math.abs(n1 * 2 - 1);          // 折线脊：连续的弯曲褶带
      const n2 = tileFbm(u * P.c2 + 0.37, v * P.s2 + 0.21, 2, 2, P.seedB, 0.40);
      const r2 = 1 - Math.abs(n2 * 2 - 1);

      // ---- 5) 宽窄缓慢变化：两层褶的权重按一处很慢的场浮动 ----
      const mix = smooth01((tileFbm(px, py, 1.0, 2, 91, 0.5) - 0.5) * 1.6 + 0.5);
      let hh = (r1 * P.w1 + r2 * (1 - P.w1)) * (0.55 + 0.45 * mix);
      hh = hh * hh * (3 - 2 * hh);                  // 把折线脊的尖压圆：过渡顺滑、没有陡坎

      // ---- 6) 不均匀遮罩：局部几乎平滑，不做全域铺满 ----
      const mask = tileFbm(px, py, 1.0, 2, 71, 0.5);
      const gate = smooth01((mask - (0.5 - P.gateW)) / (2 * P.gateW));

      f[y * W + x] = P.sign * hh * gate;
    }
  }

  // ---- 7) 轻微环绕模糊：只抹像素级细节，长弧走向必须保留 ----
  // 半径 2 / 2 遍：再大就会把褶糊成一片连续的渐变（那是上一版的教训）。
  wrapBlur(f, W, H, 2, 2);

  // 重整到 -1..1
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < f.length; i++) { if (f[i] < mn) mn = f[i]; if (f[i] > mx) mx = f[i]; }
  const mid = (mn + mx) * 0.5;
  const half = Math.max(1e-6, (mx - mn) * 0.5);
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - mid) / half;
  return f;
}

/**
 * 高度场 → 切线空间法线贴图（RGB）。
 * 公式 N = normalize(-dh/du, -dh/dv, 1)；画布的 y 轴向下 = v 向下，
 * 而 CanvasTexture 默认 flipY，所以 v 方向的导数在这里取 +dy。
 *
 * `tilt` 是**平均坡度**（弧度），不是随意放大的倍数：
 * 先量出这张高度场的平均梯度，再整体缩放到 tilt。
 * 这样「起伏多高」与「纹路什么形状」彻底解耦 —— 换形态不必重新调幅度，
 * 也就不会再出现「调大就碎成亮点、调小就看不见」的两难。
 */
function writeSkinNormal(canvas, field, tilt) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  // 第一遍：量平均梯度
  let gsum = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xr = (x + 1) % w, xl = (x - 1 + w) % w;
      const yd = (y + 1) % h, yu = (y - 1 + h) % h;
      const dx = (field[y * w + xr] - field[y * w + xl]) * 0.5;
      const dy = (field[yd * w + x] - field[yu * w + x]) * 0.5;
      gsum += Math.sqrt(dx * dx + dy * dy);
    }
  }
  const k = tilt / Math.max(1e-9, gsum / (w * h));

  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const xr = (x + 1) % w, xl = (x - 1 + w) % w;
      const yd = (y + 1) % h, yu = (y - 1 + h) % h;
      const dx = (field[y * w + xr] - field[y * w + xl]) * 0.5;
      const dy = (field[yd * w + x] - field[yu * w + x]) * 0.5;
      let nx = -dx * k, ny = dy * k, nz = 1;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx /= len; ny /= len; nz /= len;
      d[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
      d[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 左上角一小块「完全平整」（128,128,255）：耳朵 / 角等不该有肌理，
  // 它们的 UV 全指到这里。
  ctx.fillStyle = 'rgb(128,128,255)';
  ctx.fillRect(0, 0, 6, 6);
  return canvas;
}

/**
 * 表皮肌理的**法线贴图**（真正挂到材质上的那一张）
 * @param {HTMLCanvasElement} canvas RGB 法线贴图目标画布
 * @param {string} kind 'groove' | 'ridge'
 * @param {number} strength 0..1 —— 只影响坡度（起伏高低），不改纹理形态
 */
export function drawSkinNormal(canvas, kind, strength = 0.6) {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return canvas;
  // 平均坡度约 2.3°（最轻）→ 8.6°（最重）：凑近才隐约看见，远看仍是圆润光滑。
  // 超过 10° 就会在半球形高光上被拆成碎亮点，那是用户明确禁止的。
  const tilt = (2.3 + Math.max(0, Math.min(1, strength)) * 6.3) * Math.PI / 180;
  return writeSkinNormal(canvas, buildSkinField(kind), tilt);
}

/**
 * 表皮肌理的**高度图**（灰度，128 = 平整）—— 用于对照图与排查，
 * 材质本身用不上它（three 的 NodeMaterial 不实现 bumpMap）。
 */
export function drawSkinTexture(canvas, kind, strength = 0.6) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (w <= 0 || h <= 0) return canvas;

  const P = SKIN_STYLES[kind] || SKIN_STYLES.groove;
  const field = buildSkinField(kind);
  const amp = 0.30 + Math.max(0, Math.min(1, strength)) * 0.70;

  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(0, Math.min(255, Math.round(128 + field[i] * (P.sign < 0 ? -1 : 1) * amp * 52)));
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 6, 6);
  return canvas;
}

/** 0..1 平滑过渡 */
function smooth01(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/**
 * 肌理 A：浅色刻痕凹格（pale groove cells）—— 颜色版（保留，供花纹选择列表使用）
 *
 * 样子：一层浅浅的「格纹刻痕」，像果冻脱模时模具在表皮上留下的细凹格。
 * 画法：先铺一层极浅的暖白打底（模拟「凹下去的格子稍微发亮、反光更散」），
 * 再在上/左画一道很浅的灰线（模拟凹格边缘的暗边），最后往右下补一道更浅的
 * 高光线 —— 加起来就是「刻进去的一格一格」，而不是凸起来的棱。
 *
 * @param {number} alpha 用户可调的浓淡 0..1（这里会压到一个较克制的范围）
 */
function drawSkinGroove(ctx, size, k, alpha) {
  const strength = Math.max(0.10, Math.min(0.62, alpha == null ? 0.16 : alpha)) * 1.9;
  const n = 10;                       // 每边 10 格 → 512 画布上约 51px 一格
  const cell = size / n;

  ctx.save();
  // 1) 浅色底：让格子内部比周围略亮一点（凹格积光）
  ctx.globalAlpha = Math.min(1, strength * 0.55);
  ctx.fillStyle = '#FFFDF9';
  ctx.fillRect(0, 0, size, size);

  // 2) 刻痕：每个格子的左 / 上各一道浅暗线（凹格的「内侧阴影」）
  ctx.globalAlpha = Math.min(1, strength * 0.80);
  ctx.strokeStyle = '#D9CDD3';
  ctx.lineWidth = 2.1 * k;
  ctx.lineCap = 'butt';
  for (let i = 0; i <= n; i++) {
    const p = i * cell;
    ctx.beginPath(); ctx.moveTo(p - 0.7 * k, 0); ctx.lineTo(p - 0.7 * k, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p - 0.7 * k); ctx.lineTo(size, p - 0.7 * k); ctx.stroke();
  }

  // 3) 反光：右下再补一道更亮更细的线（凹格的对侧高光）
  ctx.globalAlpha = Math.min(1, strength * 0.60);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.2 * k;
  for (let i = 0; i <= n; i++) {
    const p = i * cell + 1.0 * k;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
  }

  // 4) 每个格子中心再点一颗极淡的圆（打破纯格子感，像手工刻出来的）
  ctx.globalAlpha = Math.min(1, strength * 0.28);
  ctx.fillStyle = '#F4EEF2';
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.arc((i + 0.5) * cell, (j + 0.5) * cell, cell * 0.30, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * 肌理 B：凸起棱线（raised ridges）
 *
 * 样子：表面上一道道微微鼓起来的棱（像手工压模的果冻，或梅子糕那种棱），
 * 呈斜向 45° 排布，两组互相垂直的棱线组成「菱形凹窝」。
 *
 * 画法：每条棱线画成「暗边 + 亮脊 + 亮边」三条平行窄带：
 *   · 左侧暗边（棱的背光侧）
 *   · 中间一条很亮的高光脊（棱的受光顶面）
 *   · 右侧一道柔和过渡
 * 这样在平光下也能读成「鼓起来」。
 */
function drawSkinRidge(ctx, size, k, alpha) {
  const strength = Math.max(0.10, Math.min(0.70, alpha == null ? 0.16 : alpha)) * 2.0;
  const n = 9;                        // 9 道棱
  const span = size / n;

  ctx.save();
  ctx.globalAlpha = Math.min(1, strength * 0.55);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  // 两组垂直的斜棱（都按 45°，画两遍不同偏移 → 菱形网格）
  const drawSet = (flip) => {
    for (let i = -n; i <= n * 2; i++) {
      const base = i * span;
      // 斜线从左上到右下（或镜像）
      const dir = flip ? -1 : 1;

      // 暗边（背光）
      ctx.globalAlpha = Math.min(1, strength * 0.70);
      ctx.strokeStyle = '#D6C8CE';
      ctx.lineWidth = 3.0 * k;
      ctx.beginPath();
      if (flip) { ctx.moveTo(-2, base - 2); ctx.lineTo(size + 2, base + size + 2); }
      else { ctx.moveTo(-2, base + size + 2); ctx.lineTo(size + 2, base - 2); }
      ctx.stroke();

      // 亮脊（受光顶面）：往暗边的「上方向」偏一点点
      ctx.globalAlpha = Math.min(1, strength * 0.85);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6 * k;
      ctx.beginPath();
      if (flip) { ctx.moveTo(-2, base - 2 + 2.2 * k); ctx.lineTo(size + 2, base + size + 2 + 2.2 * k); }
      else { ctx.moveTo(-2, base + size + 2 - 2.2 * k); ctx.lineTo(size + 2, base - 2 - 2.2 * k); }
      ctx.stroke();
    }
  };
  drawSet(false);
  drawSet(true);

  // 交界处压一点点，让菱形凹窝的中心更「塌」下去
  ctx.globalAlpha = Math.min(1, strength * 0.25);
  ctx.fillStyle = '#F7F1F4';
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.ellipse((i + 0.5) * span, (j + 0.5) * span, span * 0.22, span * 0.22, 0, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

function starPath(ctx, cx, cy, rOut, rIn, points) {  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? rOut : rIn;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function heartPath(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 1.5, cy + s * 0.1, cx - s * 1.1, cy - s * 0.95, cx, cy - s * 0.35);
  ctx.bezierCurveTo(cx + s * 1.1, cy - s * 0.95, cx + s * 1.5, cy + s * 0.1, cx, cy + s * 0.9);
  ctx.closePath();
  ctx.fill();
}

function spiralPath(ctx, cx, cy, r, turns) {
  ctx.beginPath();
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * TAU * turns;
    const rr = t * r;
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.lineWidth = 1.8;
  ctx.stroke();
}
