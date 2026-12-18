/* =========================================================
 * emotion.js — 粉笔手绘风萌系表情贴图生成器
 * ---------------------------------------------------------
 * 全部表情在运行时用 Canvas 2D 实时绘制，输出透明底贴图，
 * 不依赖 emotion/ 目录里的预制 PNG。
 *
 * 画风对齐用户手绘作品：
 *   · 低饱和马卡龙配色，整体偏浅、偏柔
 *   · 粗黑上挑眼线 + 外眼角飞出去的三角眼尾
 *   · 淡蓝/淡紫瞳，配大块亮白高光（常有小十字星点）
 *   · 粉色腮红 + 外侧三道猫须红线
 *   · 极小号粉红嘴巴（w / v / 小圆 / 吐舌）
 *   · 粉笔质感：笔画带柔和毛边与双描边
 *   · 可选红框圆眼镜
 * ========================================================= */

const TAU = Math.PI * 2;

/* ---------------- 颜色工具 ---------------- */

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 同时接受 #rrggbb / #rgb / rgb() / rgba() 三种写法 */
function hexToRgb(hex) {
  const s = String(hex == null ? '' : hex).trim();
  const m = s.match(/^rgba?\s*\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) {
    return {
      r: clamp(Math.round(+m[1]), 0, 255),
      g: clamp(Math.round(+m[2]), 0, 255),
      b: clamp(Math.round(+m[3]), 0, 255),
    };
  }
  let h = s.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (h.length !== 6 || /[^0-9a-f]/i.test(h)) h = '413a46';
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** t>0 提亮，t<0 压暗 */
function shade(hex, t) {
  const c = hexToRgb(hex);
  const target = t >= 0 ? 255 : 0;
  const p = clamp(Math.abs(t), 0, 1);
  return `rgb(${Math.round(c.r + (target - c.r) * p)},${Math.round(c.g + (target - c.g) * p)},${Math.round(c.b + (target - c.b) * p)})`;
}

export function withAlpha(hex, a) {
  const c = hexToRgb(hex);
  return `rgba(${c.r},${c.g},${c.b},${clamp(a, 0, 1)})`;
}

/* ---------------- 确定性随机（眨眼重绘不闪烁） ---------------- */

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 版面（100 × 100 单位网格） ---------------- */

const L = {
  cx: 50,
  // 以下数值直接量自手绘稿 emotion/*.png（480×480 画布换算成 100 单位网格）
  eyeY: 49.3,       // 眼心纵向位置
  eyeDX: 20.4,      // 眼距（中心到眼心）：手绘稿实测 20.4
  eyeRX: 7.0,       // 眼珠横向半径（手绘 68px 宽 ≈ 7.1）
  eyeRY: 7.9,       // 眼珠纵向半径（手绘 76px 高 ≈ 7.9 → 横向压缩，w/h ≈ 0.89）
  // 【第 57 轮】腮红整体下移、外扩、收小：
  //   原来 blushY = 57、竖向半径最大到 4.8×1.5 = 7.2 → 上沿 49.8，
  //   正好压在眼心（49.3）上，眼珠下沿 57.2 被糊掉一半。
  //   现在中心压到 63、半径收到 4.2（最大 6.3）→ 上沿 56.7，
  //   眼珠下沿 57.2 之外，只在脸颊上留一团，不再盖眼。
  blushDX: 31.2,    // 腮红位置（脸颊，比眼珠外缘再外一档）
  blushY: 63.0,
  blushRX: 8.8,
  blushRY: 4.2,
  mouthY: 52.6,     // 小嘴就贴着两眼之间，手绘稿的紧凑比例
  browY: 30.5,
  glassesR: 9.0,    // 圆框眼镜半径
};

/** 缩略图裁切范围（只框住表情本体） */
// 缩略图裁切：腮红第 57 轮下移到 63（竖向半径最大 6.3）→ 下沿 69.3，
// 所以下边界从 64 放到 72，否则缩略图里腮红会被切掉一半。
export const FACE_THUMB_CROP = { x0: 17, y0: 26, x1: 83, y1: 72 };

/* ---------------- 默认配色 ---------------- */

export const DEFAULT_FACE_STATE = {
  presetId: 'smile',
  eyeStyle: null,
  mouthStyle: null,
  browStyle: null,
  lineColor: '#454545',      // 描线（眉毛 / 小装饰线）
  eyeColor: '#454545',       // 瞳色：眼珠墨块的颜色
  highlightColor: '#FFFFFF', // 眼神高光（眼珠里两个洞）
  highlightOn: true,         // 高光开关
  highlightScale: 1.0,       // 高光大小
  heteroRight: '#3B6FD4',    // 异色瞳·右（开关打开时，右眼用这个）
  heteroOn: false,           // 异色瞳开关：左眼=瞳色，右眼=异色瞳色
  irisColor: '#A9CDF0',      // 旧参数兼容
  mouthColor: '#FF93AF',
  tongueColor: '#FF6E93',
  blushColor: '#FBB6C7',
  tearColor: '#A8DFE6',
  angerColor: '#E0271D',
  glassesColor: '#B45A5A',
  glassesStyle: null,        // null | round | square | oval | mono
  blushStyle: 'soft',        // soft | lines | dots | heart | none
  blushScale: 1.0,
  glasses: false,
};

const names = (cn, tw, en) => ({ 'zh-CN': cn, 'zh-TW': tw, en });

/* =========================================================
 * 粉笔画笔
 * ========================================================= */

/** 有机形状（抖动半径的圆 → 手绘轮廓） */
function organicPath(ctx, cx, cy, rx, ry, rnd, amt = 0.08, n = 26) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (rnd() - 0.5) * amt * 2;
    pts.push({ x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k });
  }
  ctx.beginPath();
  ctx.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2);
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
  }
  ctx.closePath();
  return pts;
}

/** 粉笔线：柔和投影 + 双描边 + 顶点抖动 */
function chalk(ctx, pts, width, color, rnd, opts = {}) {
  if (!pts || pts.length < 2) return;
  const jitter = opts.jitter == null ? 0.4 : opts.jitter;
  const alpha = opts.alpha == null ? 0.93 : opts.alpha;
  const blur = opts.blur == null ? 1.6 : opts.blur;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.shadowColor = withAlpha(color, 0.45);
  ctx.shadowBlur = blur;
  for (let pass = 0; pass < 2; pass++) {
    const j = jitter * (pass === 0 ? 1 : 0.8);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i].x + (rnd() - 0.5) * j * 2;
      const y = pts[i].y + (rnd() - 0.5) * j * 2;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.globalAlpha = pass === 0 ? alpha : alpha * 0.6;
    ctx.lineWidth = width * (pass === 0 ? 1 : 0.55);
    ctx.stroke();
  }
  ctx.restore();
}

/** 两端收笔的渐细弧（弯弯眼 / 眉毛 / 眼线用） */
function chalkArc(ctx, pts, wMax, color, rnd, opts = {}) {
  if (!pts || pts.length < 2) return;
  const taper = opts.taper == null ? 0.45 : opts.taper;
  const jitter = opts.jitter == null ? 0.32 : opts.jitter;
  const alpha = opts.alpha == null ? 0.95 : opts.alpha;
  const blur = opts.blur == null ? 1.7 : opts.blur;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.shadowColor = withAlpha(color, 0.45);
  ctx.shadowBlur = blur;
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const t = (i + 0.5) / (n - 1);
    const env = Math.pow(Math.sin(Math.PI * t), 0.5);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = wMax * (taper + (1 - taper) * env);
    ctx.beginPath();
    ctx.moveTo(pts[i].x + (rnd() - 0.5) * jitter, pts[i].y + (rnd() - 0.5) * jitter);
    ctx.lineTo(pts[i + 1].x + (rnd() - 0.5) * jitter, pts[i + 1].y + (rnd() - 0.5) * jitter);
    ctx.stroke();
  }
  ctx.restore();
}

function quadPts(p0, c, p1, n = 12) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
      y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y,
    });
  }
  return out;
}

function dot(ctx, x, y, r, color, alpha = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.fill();
  ctx.globalAlpha = 1;
}

function heartPath(ctx, x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.8);
  ctx.bezierCurveTo(x - s * 1.16, y - s * 0.08, x - s * 0.6, y - s * 1.04, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.6, y - s * 1.04, x + s * 1.16, y - s * 0.08, x, y + s * 0.8);
  ctx.closePath();
}

function starPath(ctx, x, y, r, ratio = 0.34) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * ratio;
    const px = x + Math.cos(ang) * rad;
    const py = y + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * 圆角星形：把星形的尖角用二次贝塞尔磨圆。
 * 尖角全部柔化，但保留星形识别度（不变成花瓣）。
 */
function starPathRounded(ctx, x, y, r, points = 5, innerRatio = 0.42, round = 0.58) {
  ctx.beginPath();
  const n = points * 2;
  const verts = [];
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / points;
    const rad = i % 2 === 0 ? r : r * innerRatio;
    verts.push([x + Math.cos(ang) * rad, y + Math.sin(ang) * rad]);
  }
  // 每个顶点向内收 round 比例，中间用二次曲线连接 → 尖角变圆角
  for (let i = 0; i < n; i++) {
    const cur = verts[i];
    const nxt = verts[(i + 1) % n];
    const px = cur[0] + (nxt[0] - cur[0]) * round * 0.42;
    const py = cur[1] + (nxt[1] - cur[1]) * round * 0.42;
    const qx = nxt[0] - (nxt[0] - cur[0]) * round * 0.42;
    const qy = nxt[1] - (nxt[1] - cur[1]) * round * 0.42;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
    // 控制点 = 原顶点（被拉圆）→ 圆角
    const cx2 = cur[0] + (nxt[0] - cur[0]) * 0.5;
    const cy2 = cur[1] + (nxt[1] - cur[1]) * 0.5;
    ctx.quadraticCurveTo(cx2, cy2, qx, qy);
  }
  ctx.closePath();
}

function dropPath(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.75);
  ctx.quadraticCurveTo(x + r * 1.0, y - r * 0.2, x + r * 0.88, y + r * 0.32);
  ctx.bezierCurveTo(x + r * 0.85, y + r * 1.0, x - r * 0.85, y + r * 1.0, x - r * 0.88, y + r * 0.32);
  ctx.quadraticCurveTo(x - r * 1.0, y - r * 0.2, x, y - r * 1.75);
  ctx.closePath();
}

function drawDrop(ctx, x, y, r, color, alpha = 1) {
  dropPath(ctx, x, y, r);
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.fill();
  ctx.globalAlpha = Math.min(1, alpha * 0.9);
  dot(ctx, x - r * 0.3, y + r * 0.06, r * 0.26, '#ffffff');
  ctx.globalAlpha = 1;
}

/* =========================================================
 * 眼型
 * ========================================================= */
export const EYE_STYLES = [
  { id: 'soft',     names: names('水润大眼', '水潤大眼', 'Dewy') },
  { id: 'sparkle',  names: names('闪光眼', '閃光眼', 'Sparkle') },
  { id: 'bubble',   names: names('气泡眼', '氣泡眼', 'Bubbles') , cat: 'happy' },
  { id: 'swirl',    names: names('圈圈眼', '圈圈眼', 'Swirl') },
  { id: 'star',     names: names('星星眼', '星星眼', 'Star') , cat: 'happy' },
  { id: 'heart',    names: names('爱心眼', '愛心眼', 'Heart') },
  { id: 'hetero',   names: names('异色瞳', '異色瞳', 'Odd Eyes') , cat: 'love' },
  { id: 'x',        names: names('叉叉眼', '叉叉眼', 'Cross X') },
  { id: 'chevron',  names: names('生气眼', '生氣眼', 'Angry ><') },
  { id: 'squeeze',  names: names('＞＜眯眼', '＞＜瞇眼', 'Squeezed ＞＜') , cat: 'fun' },
  { id: 'wide',     names: names('惊讶眼', '驚訝眼', 'Shocked') },
  { id: 'wideAngry',names: names('生气惊讶眼', '生氣驚訝眼', 'Shocked Angry') },
  { id: 'wideSad',  names: names('悲伤惊讶眼', '悲傷驚訝眼', 'Shocked Sad') },
  { id: 'half',     names: names('半眯眼', '半瞇眼', 'Half-lid') },
  { id: 'droopy',   names: names('丧丧眼', '喪喪眼', 'Dejected') },
  { id: 'teary',    names: names('泪眼', '淚眼', 'Tearful') },
  { id: 'dot',      names: names('豆豆眼', '豆豆眼', 'Tiny Dot') },
  { id: 'up',       names: names('抬眼', '抬眼', 'Look Up') },
  { id: 'side',     names: names('斜眼', '斜眼', 'Side Glance') },
  { id: 'arc',      names: names('弯弯眼', '彎彎眼', 'Happy Arc') },
  { id: 'arcStar',  names: names('星星弯眼', '星星彎眼', 'Arc + Stars') },
  { id: 'cryArc',   names: names('闭眼哭', '閉眼哭', 'Cry Arc') },
  { id: 'sleepArc', names: names('困困眼', '睏睏眼', 'Sleepy Arc') },
  { id: 'wink',     names: names('单眼眨', '單眼眨', 'Wink') , cat: 'fun' },
  { id: 'blade',    names: names('刀片眯眼', '刀片瞇眼', 'Blade Squint') },
  { id: 'sadInk',   names: names('泪眼压眼皮', '淚眼壓眼皮', 'Sad Ink') },
];

/** 自身就是闭合造型的眼型，不参与眨眼动画 */
export const CLOSED_EYES = new Set(['arc', 'arcStar', 'cryArc', 'sleepArc', 'x', 'chevron', 'squeeze', 'wink', 'blade']);

const AMBER = '#E8B45E';

/* =========================================================
 * 眼珠：完全按手绘稿来
 *   · 实心深灰墨块，没有眼线、没有睫毛、没有外眼角小挑
 *   · 墨块里挖两个洞（上小下大），远看像「8」字瞳
 *   · 洞的颜色 = 白色混一点点瞳色，所以「瞳色」调色板依然有效
 * ========================================================= */

/** 十六进制混色：a → b，t=0 全 a，t=1 全 b */
function mixHex(a, b, t) {
  const ca = hexToRgb(a), cb = hexToRgb(b), p = clamp(t, 0, 1);
  return `rgb(${Math.round(ca.r + (cb.r - ca.r) * p)},${Math.round(ca.g + (cb.g - ca.g) * p)},${Math.round(ca.b + (cb.b - ca.b) * p)})`;
}

/** 瞳孔洞（眼神高光）的颜色：直接用手挑的高光色 */
function holeColor(o) {
  return o.highlight || DEFAULT_FACE_STATE.highlightColor;
}

/** 墨块里的一个洞 */
function pupilHole(ctx, x, y, rx, ry, color, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/**
 * 手绘风眼珠。
 * opts: cx / cy 整体偏移，rxScale / ryScale 缩放，tint 洞的染色，wobble 手抖幅度
 */
export const LASH_STYLES = [
  { id: 'none',   names: names('无睫毛', '無睫毛', 'None') },
  { id: 'top',    names: names('仅上睫毛', '僅上睫毛', 'Top only') },
  { id: 'bottom', names: names('仅下睫毛', '僅下睫毛', 'Bottom only') },
  { id: 'both',   names: names('上下睫毛', '上下睫毛', 'Top + Bottom') },
];

export const HIGHLIGHT_STYLES = [
  { id: 'eight',   names: names('8 字双洞', '8 字雙洞', 'Two holes') },
  { id: 'dot',     names: names('单点高光', '單點高光', 'Single dot') },
  { id: 'star',    names: names('星星高光', '星星高光', 'Star') , cat: 'happy' },
  { id: 'ring',    names: names('圆环高光', '圓環高光', 'Ring') },
  { id: 'heart',   names: names('爱心高光', '愛心高光', 'Heart') },
  { id: 'spark',   names: names('十字闪', '十字閃', 'Cross spark') },
  { id: 'bubble',  names: names('泡泡双点', '泡泡雙點', 'Two bubbles') , cat: 'happy' },
  { id: 'gradient',names: names('渐变瞳', '漸變瞳', 'Gradient') },
  { id: 'crescent',names: names('月牙高光', '月牙高光', 'Crescent') },
  { id: 'none',    names: names('无高光', '無高光', 'None') },
];

/** 按款式画高光 */
function drawHighlight(ctx, cx, cy, rx, ry, o) {
  if (!o.hlOn) return;
  const hs = o.hlScale == null ? 1 : o.hlScale;
  const col = holeColor(o);
  const style = o.hlStyle || 'eight';

  if (style === 'dot') {
    pupilHole(ctx, cx - rx * 0.22, cy - ry * 0.30, rx * 0.38 * hs, ry * 0.30 * hs, col, 0.98);
    return;
  }
  if (style === 'star') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.98);
    starPath(ctx, cx - rx * 0.10, cy - ry * 0.10, rx * 0.52 * hs, 0.32);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'ring') {
    ctx.save();
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.lineWidth = Math.max(0.5, rx * 0.16 * hs);
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 0.18, rx * 0.40 * hs, ry * 0.34 * hs, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (style === 'heart') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.98);
    heartPath(ctx, cx - rx * 0.05, cy + ry * 0.30, rx * 0.34 * hs);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'spark') {
    // 十字闪：一个十字 + 一个圆点
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.97);
    starPath(ctx, cx - rx * 0.16, cy - ry * 0.24, rx * 0.46 * hs, 0.16);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + rx * 0.30, cy + ry * 0.34, rx * 0.16 * hs, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'bubble') {
    pupilHole(ctx, cx + rx * 0.26, cy - ry * 0.24, rx * 0.30 * hs, ry * 0.24 * hs, col, 0.97);
    pupilHole(ctx, cx - rx * 0.14, cy + ry * 0.36, rx * 0.46 * hs, ry * 0.23 * hs, col, 0.97);
    return;
  }
  if (style === 'gradient') {
    // 渐变瞳：上半亮下半暗，没有硬边
    const g = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
    g.addColorStop(0, withAlpha(col, 0.92));
    g.addColorStop(0.55, withAlpha(col, 0.42));
    g.addColorStop(1, withAlpha(col, 0.10));
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.82, ry * 0.84, 0, 0, TAU);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'crescent') {
    ctx.save();
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.lineWidth = Math.max(0.4, rx * 0.18 * hs);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + ry * 0.30, rx * 0.52 * hs, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (style === 'none') return;

  // 默认 8 字：上小下大两个洞
  pupilHole(ctx, cx, cy - ry * 0.40, rx * 0.34 * hs, ry * 0.185 * hs, col, 0.98);
  pupilHole(ctx, cx - rx * 0.02, cy + ry * 0.42, rx * 0.53 * hs, ry * 0.245 * hs, col, 0.98);
}

function inkEye(ctx, o, rnd, opts = {}) {
  const rx = o.rx * (opts.rxScale == null ? 1 : opts.rxScale);
  const ry = o.ry * (opts.ryScale == null ? 1 : opts.ryScale);
  const cx = opts.cx || 0;
  const cy = opts.cy || 0;
  const body = opts.color || o.eye;

  // 墨块本体
  ctx.save();
  organicPath(ctx, cx, cy, rx, ry, rnd, opts.wobble == null ? 0.055 : opts.wobble, 24);
  ctx.fillStyle = body;
  ctx.globalAlpha = 1;
  ctx.shadowColor = withAlpha(body, 0.22);
  ctx.shadowBlur = 1.0;
  ctx.fill();
  ctx.restore();

  drawHighlight(ctx, cx, cy, rx, ry, o);
}

/* ---------- 各眼型 ---------- */

function eyeSoft(ctx, o, rnd, color) {
  inkEye(ctx, o, rnd, { color });
}

/** 刀片眼（手绘稿 wink 的 ^^ 闭眼）：粗黑弧 + 三颗白点 */
function eyeBlade(ctx, o, rnd) {
  // 手绘 ^^ 闭眼：一条粗黑上弯的刀片，里面三颗白点
  const hw = o.rx * 1.30;
  const pts = quadPts(
    { x: -hw, y: o.ry * 0.36 },
    { x: 0, y: -o.ry * 0.62 },
    { x: hw, y: o.ry * 0.30 }, 16
  );
  chalk(ctx, pts, o.ry * 0.46, o.eye, rnd, { jitter: 0.18, taper: 0.5, blur: 1.2, alpha: 0.98 });
  if (o.hlOn) {
    const hs = o.hlScale == null ? 1 : o.hlScale;
    for (const [dx, dy] of [[-0.40, 0.18], [0.0, -0.12], [0.40, 0.12]]) {
      dot(ctx, hw * dx, o.ry * dy, o.rx * 0.105 * hs, holeColor(o), 0.95);
    }
  }
}

/** 难过墨眼：墨块被一条斜上的眼皮削掉一角 */
function eyeSadInk(ctx, o, rnd) {
  ctx.save();
  ctx.beginPath();
  // 手绘 sad.png：墨块基本完整，只被一条斜上的眼皮削掉右上角（约 0.15~0.3 ry）
  ctx.moveTo(-o.rx * 2.4, -o.ry * 0.95);
  ctx.lineTo(o.rx * 2.4, -o.ry * 0.62);
  ctx.lineTo(o.rx * 2.4, o.ry * 3);
  ctx.lineTo(-o.rx * 2.4, o.ry * 3);
  ctx.closePath();
  ctx.clip();
  inkEye(ctx, o, rnd);
  ctx.restore();
}

function eyeSparkle(ctx, o, rnd) {
  inkEye(ctx, o, rnd);
  // 下洞里的小十字星
  ctx.save();
  ctx.fillStyle = withAlpha(holeColor(o), 0.95);
  starPath(ctx, -o.rx * 0.02, o.ry * 0.42, o.rx * 0.30, 0.32);
  ctx.fill();
  ctx.restore();
}

function eyeBubble(ctx, o, rnd) {
  inkEye(ctx, o, rnd);
  // 洞里一串小气泡
  const bubbles = [[-0.12, 0.34, 0.22], [0.16, 0.45, 0.15], [-0.20, 0.15, 0.12]];
  for (const [bx, by, br] of bubbles) {
    ctx.beginPath();
    ctx.ellipse(o.rx * bx, o.ry * by, o.rx * br, o.ry * br * 0.9, 0, 0, TAU);
    ctx.fillStyle = withAlpha('#ffffff', 0.92);
    ctx.fill();
  }
}

function eyeSwirl(ctx, o, rnd) {
  // 晕乎 / 慌张：整个眼窝就是一个手绘方形螺旋（参考图那种有棱角的螺旋）
  ctx.save();
  ctx.strokeStyle = o.eye;
  ctx.lineWidth = Math.max(1.7, o.rx * 0.19);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = withAlpha(o.eye, 0.16);
  ctx.shadowBlur = 0.8;
  // 五边形螺旋（和晕圈特效同一套造型语言）
  spiralPath(ctx, 0, 0, o.rx * 1.02, o.ry * 1.00, 2.2, rnd, 0.12, 5);
  ctx.stroke();
  ctx.restore();
}

function eyeStarShape(ctx, o, rnd) {
  const g = ctx.createLinearGradient(0, -o.ry, 0, o.ry);
  g.addColorStop(0, shade(o.eye, 0.30));
  g.addColorStop(0.6, o.eye);
  g.addColorStop(1, shade(o.eye, -0.10));
  // 圆角四角星：尖角磨圆，整体仍然一眼能认出是星星
  starPathRounded(ctx, 0, 0.4, o.ry * 1.16, 4, 0.44, 0.72);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = 0.38;
  ctx.strokeStyle = shade(o.eye, -0.25);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();
  // 高光也用小圆角星，形状语言统一
  ctx.save();
  ctx.fillStyle = withAlpha(holeColor(o), 0.92);
  starPathRounded(ctx, -o.rx * 0.20, -o.ry * 0.22, o.rx * 0.36, 4, 0.42, 0.78);
  ctx.fill();
  ctx.restore();
}

function eyeHeartShape(ctx, o, rnd, tint) {
  // 开了异色瞳时爱心跟随左右色，否则用嘴巴的粉
  const base = tint || (o.hetero ? o.eye : o.mouth);
  const g = ctx.createLinearGradient(0, -o.ry, 0, o.ry);
  g.addColorStop(0, shade(base, 0.35));
  g.addColorStop(1, shade(base, -0.06));
  // 心形加宽加高：rx 1.16 / ry 1.30，看起来才是「胖爱心」而不是细长心
  ctx.save();
  ctx.translate(0, o.ry * 0.06);
  ctx.scale(1.26, 1.18);
  heartPath(ctx, 0, o.ry * 0.10, o.rx * 1.02);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  if (o.hlOn) {
    const hs = o.hlScale == null ? 1 : o.hlScale;
    ctx.save();
    ctx.globalAlpha = 0.8;
    dot(ctx, -o.rx * 0.30, -o.ry * 0.26, o.rx * 0.24 * hs, holeColor(o));
    ctx.restore();
  }
}

function eyeHetero(ctx, o, rnd) {
  inkEye(ctx, o, rnd, { color: o.side === 'L' ? o.eye : o.heteroR });
}

/** 异色瞳开关：让任意眼型都左右异色（描线类眼型也跟随） */
export const HETERO_STYLES = [
  { id: 'off', names: names('关闭', '關閉', 'Off') },
  { id: 'on',  names: names('开启（所有表情）', '開啟（所有表情）', 'On (all)') },
];

function eyeCross(ctx, o, rnd) {
  const s = o.rx * 0.72;
  chalk(ctx, [{ x: -s, y: -s }, { x: s, y: s }], 2.4, o.eye, rnd, { jitter: 0.25 });
  chalk(ctx, [{ x: -s, y: s }, { x: s, y: -s }], 2.4, o.eye, rnd, { jitter: 0.25 });
}

function eyeChevronOld(ctx, o, rnd) {
  const inward = 1; // 已镜像，两侧一致
  chalk(ctx, [
    { x: -o.rx * 0.92, y: -o.ry * 0.75 },
    { x: o.rx * 0.66, y: 0 },
    { x: -o.rx * 0.88, y: o.ry * 0.78 },
  ], 2.1, o.eye, rnd, { jitter: 0.3 });
}

function eyeWide(ctx, o, rnd, opts) {
  // 惊讶眼：整块深色底盘 + 上面压一片白色圆片。
  // 白片比底盘小一圈，露出来的那圈底盘就是「描边」——不用 stroke，
  // 所以不存在「描边和白色之间露出缝隙」的问题。
  // opts.insetScale 可调「描边」粗细（wideAngry/wideSad 用它把描边收细）。
  const insetScale = opts && opts.insetScale != null ? opts.insetScale : 0.22;
  const rx = o.rx * 1.10, ry = o.ry * 1.06;
  // 异色瞳时底盘跟着左右眼各自的瞳色走；普通眼型保持单色（不能因为默认异色瞳色而变蓝）
  const body = o.hetero ? (o.side === 'L' ? o.eye : o.heteroR) : o.eye;

  // 1) 墨色底盘（略粗糙的手绘边）
  ctx.save();
  organicPath(ctx, 0, 0, rx, ry, rnd, 0.05, 24);
  if (opts && opts.thinOutline) {
    // 细描边款：白底 + 一圈很细的墨线。wideAngry/wideSad 用它，
    // 上半圈不再留一圈厚厚的黑边（用户要求去掉眼球上方那坨黑条，m50288）。
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, rx * 0.05);
    ctx.strokeStyle = body;
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.fillStyle = body;
  ctx.shadowColor = withAlpha(body, 0.2);
  ctx.shadowBlur = 1.0;
  ctx.fill();
  ctx.restore();

  // 2) 白色圆片（留一圈黑边）
  // 惊讶眼里面那块白是「眼白」，不是眼神高光：它不吃高光开关、高光颜色和高光大小。
  // 以前这里沿用了瞳孔洞的参数，于是关掉高光整只眼会变成一团深色、
  // 换高光颜色会把眼白染色、缩小高光连眼白一起缩。眼白现在固定是白的。
  const inset = Math.max(1.2, rx * insetScale);
  pupilHole(ctx, 0, 0, Math.max(0.4, rx - inset), Math.max(0.4, ry - inset), '#FFFFFF', 1);
}

/** 把眼睑线以下的区域设为裁剪区：整只眼在眼睑线以上的部分全部裁掉（眼眶上方不留眼白和描边） */
function eyeLidClipBelow(ctx, pts, bottomY) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.lineTo(pts[pts.length - 1].x, bottomY);
  ctx.lineTo(pts[0].x, bottomY);
  ctx.closePath();
  ctx.clip();
}

/** 二次曲线的两端向外延长，保证裁剪边界完整横穿整只眼（否则眼角会残留小尖角）。
 *  注意：延长必须沿同一段抛物线把参数 t 取到 [-k, 1+k]，不能「把控制点不动、端点外推」
 *  —— 那样得到的是另一条顶点更低的抛物线，会把上眼眶整段裁掉（wideSad 上眼睑消失、
 *  wideAngry 眼白从眼睑线上面漏出来，m52280）。 */
function extendQuad(p0, c, p1, k = 0.8) {
  const out = [];
  const N = 40;
  for (let i = 0; i <= N; i++) {
    const t = -k + (1 + 2 * k) * i / N;
    const u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
      y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y,
    });
  }
  return out;
}

function eyeWideAngry(ctx, o, rnd) {
  // 在惊讶眼（黑底 + 白圆）基础上，用内低外高的斜眼睑压下来 → 又惊讶又生气
  // 眼睑以上整块裁掉：眼睛上半圈不保留（用户要求「眼眶上面的部分剔除」）
  const rx = o.rx * 1.12;
  const lid = extendQuad(
    { x: rx, y: -o.ry * 0.95 },
    { x: 0, y: -o.ry * 0.30 },
    { x: -rx, y: o.ry * 0.10 },
  );
  ctx.save();
  eyeLidClipBelow(ctx, lid, o.ry * 3);
  // 再收一道眼眶边界，免得眼睑线的收笔伸出眼角外
  ctx.beginPath();
  ctx.ellipse(0, 0, o.rx * 1.18, o.ry * 1.14, 0, 0, TAU);
  ctx.clip();
  eyeWide(ctx, o, rnd, { thinOutline: true });
  // 眼睑线只需要一道和描边同细的线，勾出被眼皮压住的上沿；
  // 以前 rx*0.30 的粗黑条横在眼球上（m50288 要求去掉）。
  chalk(ctx, quadPts(
    { x: rx, y: -o.ry * 0.95 },
    { x: 0, y: -o.ry * 0.30 },
    { x: -rx, y: o.ry * 0.10 }, 20
  ), Math.max(1.4, o.rx * 0.05), o.eye, rnd, { jitter: 0.04, taper: 0.15, blur: 0.25, alpha: 0.9 });
  ctx.restore();
}

function eyeWideSad(ctx, o, rnd) {
  // 惊讶眼基础上，上眼睑外侧下垂 → 又惊又难过
  // （内眼角高、外眼角低才是难过；之前写反成了内低外高）
  // 同样把眼睑以上整块裁掉，只留下半只眼。
  const rx = o.rx * 1.10;
  const lid = extendQuad(
    { x: -rx, y: -o.ry * 0.55 },
    { x: 0, y: -o.ry * 0.95 },
    { x: rx, y: -o.ry * 0.20 },
  );
  ctx.save();
  eyeLidClipBelow(ctx, lid, o.ry * 3);
  ctx.beginPath();
  ctx.ellipse(0, 0, o.rx * 1.18, o.ry * 1.14, 0, 0, TAU);
  ctx.clip();
  eyeWide(ctx, o, rnd, { thinOutline: true });
  // 上眼睑用同样细的线勾边（与 wideAngry 一致），不再压一根粗黑条
  chalkArc(ctx, quadPts(
    { x: -rx, y: -o.ry * 0.55 },
    { x: 0, y: -o.ry * 0.95 },
    { x: rx, y: -o.ry * 0.20 }, 14
  ), Math.max(1.4, o.rx * 0.05), o.eye, rnd, { taper: 0.15, jitter: 0.04, blur: 0.25, alpha: 0.9 });
  ctx.restore();
}

/** 睫毛：颜色跟随瞳孔色 o.eye；style = top / both */
function drawLashes(ctx, o, style) {
  if (!style || style === 'none') return;
  const col = o.eye;
  const rx = o.rx, ry = o.ry;
  // 左眼已经整体镜像，所以局部 +x 永远是「眼尾外侧」
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = withAlpha(col, 0.96);

  // ① 仅上睫毛：一小撮贴在眼球外上缘的圆润短须，向外上方自然翘起
  //    （参考手绘稿的粗圆短笔触：起点在眼球边缘，终点在眼球外上方，
  //     中间朝外微微鼓一点，整根不超过一个眼球半径太多）
  if (style === 'top' || style === 'both') {
    // 不同眼型「看得到的眼球上缘」不一样：半眯 / 丧丧的下压得比较低，
    // 睫毛起点要跟着往下，否则会像悬空的角。
    // 半眯眼睑压在 -0.20ry，睫毛起点再往下贴一点，才不会浮在眼皮上方
    const topMap = { half: 0.02, droopy: -0.16, teary: -0.28, side: -0.14 };
    const topY = (topMap[o.eyeStyle] == null ? -0.46 : topMap[o.eyeStyle]) * ry;
    ctx.lineWidth = Math.max(1.45, rx * 0.30);
    ctx.beginPath();
    // 起点压在眼球外上缘（和眼球有重叠 → 不会裂开），末端朝外上方短促翘起
    ctx.moveTo(rx * 0.70, topY + ry * 0.06);
    ctx.quadraticCurveTo(rx * 1.20, topY - ry * 0.22, rx * 1.10, topY - ry * 0.62);
    ctx.stroke();
  }

  // ② 下睫毛：只在眼球底部微微突出的两小段，短、圆、不过长
  if (style === 'bottom' || style === 'both') {
    ctx.lineWidth = Math.max(1.25, rx * 0.19);
    for (const dir of [-1, 1]) {
      const bx = dir * rx * 0.26;
      ctx.beginPath();
      ctx.moveTo(bx, ry * 0.86);
      ctx.lineTo(bx + dir * rx * 0.10, ry * 1.12);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function eyeChevron(ctx, o, rnd) {
  // 手绘生气眼：粗墨「>」折线，尖端朝脸中（history 稿里的两道粗折线）
  // 尺寸按参考图比例整体收短：宽度约 1.55×rx、高度约 1.3×ry，笔画保持粗圆
  const A = o.rx * 0.88;
  const C = o.rx * 0.70;
  const B = o.ry * 0.66;
  const w = Math.max(2.7, o.rx * 0.38);
  chalk(ctx, [
    { x: A, y: -B },
    { x: -C, y: 0.1 },
    { x: A, y: B },
  ], w, o.eye, rnd, { jitter: 0.2, taper: 0.12, blur: 1.3, alpha: 0.96 });
}

function eyeSqueeze(ctx, o, rnd) {
  // ＞＜：参考手绘稿，折线只有短短一段、笔画粗、两端圆头
  const A = o.rx * 0.82;          // 外眼角的开口宽度
  const C = o.rx * 0.66;          // 内眼角尖端的伸出量
  const B = o.ry * 0.62;          // 折线高度
  const w = Math.max(3.0, o.rx * 0.42);
  chalk(ctx, [
    { x: A, y: -B },
    { x: -C, y: 0.2 },
    { x: A, y: B },
  ], w, o.eye, rnd, { jitter: 0.22, taper: 0.12, blur: 1.3, alpha: 0.96 });
}

function eyeHalf(ctx, o, rnd) {
  const lidY = -o.ry * 0.20;
  // 半眯：只露出下半颗墨块 + 下洞
  ctx.save();
  ctx.beginPath();
  ctx.rect(-o.rx * 2, lidY, o.rx * 4, o.ry * 4);
  ctx.clip();
  inkEye(ctx, o, rnd);
  ctx.restore();
  // 眼皮上缘：手绘稿里是一条细的横向弧，不是眼线
  chalkArc(ctx, quadPts(
    { x: -o.rx * 1.06, y: lidY - 0.1 },
    { x: 0, y: lidY + 1.1 },
    { x: o.rx * 1.06, y: lidY - 0.1 }, 12
  ), 1.1, o.eye, rnd, { taper: 0.35, jitter: 0.22, blur: 0.9, alpha: 0.85 });
}

function eyeDroopy(ctx, o, rnd) {
  const lidY = -o.ry * 0.12;
  // 丧丧眼：墨块被一条下垂的眼皮压住，露出的部分偏低
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-o.rx * 2, lidY);
  ctx.quadraticCurveTo(o.rx * 0.2, lidY - o.ry * 0.28, o.rx * 2, lidY + o.ry * 0.24);
  ctx.lineTo(o.rx * 2, o.ry * 4);
  ctx.lineTo(-o.rx * 2, o.ry * 4);
  ctx.closePath();
  ctx.clip();
  inkEye(ctx, o, rnd);
  ctx.restore();
  // 下垂眼皮线
  chalkArc(ctx, quadPts(
    { x: -o.rx * 1.04, y: lidY + 0.1 },
    { x: o.rx * 0.1, y: lidY - o.ry * 0.26 },
    { x: o.rx * 1.04, y: lidY + o.ry * 0.3 }, 14
  ), 1.6, o.eye, rnd, { taper: 0.45, jitter: 0.25, blur: 1.1, alpha: 0.9 });
}

function eyeTeary(ctx, o, rnd) {
  inkEye(ctx, o, rnd);
  // 眼底一点水光 + 挂下来的泪滴
  dot(ctx, -o.rx * 0.10, o.ry * 0.62, o.rx * 0.16, '#ffffff', 0.55);
  drawDrop(ctx, -o.rx * 0.02, o.ry * 1.18, o.rx * 0.24, o.tear, 0.95);
}

function eyeDot(ctx, o, rnd) {
  organicPath(ctx, 0, 0.4, o.rx * 0.40, o.ry * 0.44, rnd, 0.1);
  ctx.fillStyle = o.eye;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.globalAlpha = 1;
  dot(ctx, -o.rx * 0.1, -o.ry * 0.06, o.rx * 0.1, '#ffffff', 0.6);
}

function eyeUp(ctx, o, rnd) {
  inkEye(ctx, o, rnd, { cy: -o.ry * 0.14 });
}

function eyeSide(ctx, o, rnd) {
  inkEye(ctx, o, rnd, { cx: o.rx * 0.26 });
}

/* ---------- 闭合造型 ---------- */

function arcPts(o, sag = 0.6, spread = 1.0) {
  return quadPts(
    { x: -o.rx * spread, y: -o.ry * 0.28 },
    { x: 0, y: o.ry * sag },
    { x: o.rx * spread, y: -o.ry * 0.28 },
    14
  );
}

function eyeArc(ctx, o, rnd, w = 2.2) {
  chalkArc(ctx, arcPts(o, 0.55), w, o.eye, rnd, { taper: 0.5, jitter: 0.3 });
}

function eyeArcStar(ctx, o, rnd) {
  const pts = arcPts(o, 0.62);
  chalkArc(ctx, pts, 2.4, o.eye, rnd, { taper: 0.55, jitter: 0.3 });
  // 弧上的小星星
  for (const t of [0.28, 0.72]) {
    const i = Math.round(t * (pts.length - 1));
    const p = pts[i];
    ctx.save();
    ctx.fillStyle = withAlpha(holeColor(o), 0.95);
    starPath(ctx, p.x, p.y + 2.2, 1.5, 0.32);
    ctx.fill();
    ctx.restore();
  }
}

function eyeCryArc(ctx, o, rnd) {
  chalkArc(ctx, arcPts(o, 0.4, 1.04), 2.1, o.eye, rnd, { taper: 0.45 });
  drawDrop(ctx, -o.rx * 0.5, o.ry * 1.1, o.rx * 0.2, o.tear, 0.95);
}

function eyeSleepArc(ctx, o, rnd) {
  chalkArc(ctx, arcPts(o, 0.32), 1.9, o.eye, rnd, { taper: 0.45 });
}

function drawOneEye(ctx, o, style, blink) {
  switch (style) {
    case 'soft':     eyeSoft(ctx, o, o.rnd); break;
    case 'sparkle':  eyeSparkle(ctx, o, o.rnd); break;
    case 'bubble':   eyeBubble(ctx, o, o.rnd); break;
    case 'swirl':    eyeSwirl(ctx, o, o.rnd); break;
    case 'star':     eyeStarShape(ctx, o, o.rnd); break;
    case 'heart':    eyeHeartShape(ctx, o, o.rnd); break;
    case 'hetero':   eyeHetero(ctx, o, o.rnd); break;
    case 'x':        eyeCross(ctx, o, o.rnd); break;
    case 'chevron':  eyeChevron(ctx, o, o.rnd); break;
    case 'squeeze':  eyeSqueeze(ctx, o, o.rnd); break;
    case 'wide':      eyeWide(ctx, o, o.rnd); break;
    case 'wideAngry': eyeWideAngry(ctx, o, o.rnd); break;
    case 'wideSad':   eyeWideSad(ctx, o, o.rnd); break;
    case 'half':     eyeHalf(ctx, o, o.rnd); break;
    case 'droopy':   eyeDroopy(ctx, o, o.rnd); break;
    case 'teary':    eyeTeary(ctx, o, o.rnd); break;
    case 'dot':      eyeDot(ctx, o, o.rnd); break;
    case 'up':       eyeUp(ctx, o, o.rnd); break;
    case 'side':     eyeSide(ctx, o, o.rnd); break;
    case 'arc':      eyeArc(ctx, o, o.rnd); break;
    case 'arcStar':  eyeArcStar(ctx, o, o.rnd); break;
    case 'cryArc':   eyeCryArc(ctx, o, o.rnd); break;
    case 'sleepArc': eyeSleepArc(ctx, o, o.rnd); break;
    case 'wink':
      if (o.side === 'R') {
        // 睁着的那只
        if (blink <= 0.02) eyeSoft(ctx, o, o.rnd);
        else blinkTransition(ctx, o, blink, () => eyeSoft(ctx, o, o.rnd));
      } else {
        eyeArcStar(ctx, o, o.rnd);
      }
      break;
    case 'blade':    eyeBlade(ctx, o, o.rnd); break;
    case 'sadInk':   eyeSadInk(ctx, o, o.rnd); break;
    default: eyeSoft(ctx, o, o.rnd);
  }
}

/**
 * 眨眼过渡：眼珠先迅速压扁 → 快结束时再换成闭眼弧。
 * 关键是让「压扁的眼珠」和「闭眼弧」几乎不共存，
 * 否则中间帧会出现扁片里挂两个眼白的怪样子。
 */
function blinkTransition(ctx, o, b, drawOpen) {
  const squash = Math.max(0.04, 1 - Math.pow(Math.min(1, b / 0.72), 0.7) * 0.96);
  const fade = b < 0.26 ? 1 : Math.max(0, 1 - (b - 0.26) / 0.12);
  if (fade > 0.01) {
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(0, o.ry * (1 - squash) * 0.5);
    ctx.scale(1 + b * 0.04, squash);
    drawOpen();
    ctx.restore();
  }
  if (b > 0.30) {
    ctx.save();
    const k = Math.min(1, (b - 0.30) / 0.34);
    ctx.globalAlpha = k;
    ctx.translate(0, o.ry * 0.2 * k);
    eyeArc(ctx, o, o.rnd, 1.0 + 1.1 * k);
    ctx.restore();
  }
}

function drawEyes(ctx, o, style, blink, rndL, rndR) {
  const orig = style;
  for (const side of ['L', 'R']) {
    const x = L.cx + (side === 'L' ? -1 : 1) * L.eyeDX;
    const rnd = side === 'L' ? rndL : rndR;
    const b = clamp(blink, 0, 1);

    ctx.save();
    ctx.translate(x, L.eyeY);
    // 左眼统一镜像绘制，保证眼尾朝外
    if (side === 'L') ctx.scale(-1, 1);

    // 异色瞳：左眼＝瞳色，右眼＝异色瞳色（只多一个色板）
    const heteroOn = o.heteroOn || orig === 'hetero';
    const eyeO = {
      ...o,
      rnd,
      side,
      hetero: heteroOn,
      eye: (heteroOn && side === 'R') ? o.heteroR : o.eye
    };

    // 闭眼造型（弯弯眼 / 星星弯眼 / 闭眼哭 / 困困眼 / 叉叉眼 / 生气眼 / ＞＜ / 刀片眯眼）
    // 本来就没有眼球上缘，不再画睫毛；单眼眨只有睁着的那侧画。
    const closedThisSide = CLOSED_EYES.has(orig) && !(orig === 'wink' && side === 'R');
    // 豆豆眼只有一颗圆点，没有眼皮可挂睫毛，一律不画
    const lashOn = o.lash && o.lash !== 'none' && !closedThisSide && orig !== 'dot';

    const drawLashHere = () => {
      ctx.save();
      drawLashes(ctx, { ...eyeO, eyeStyle: orig }, o.lash);
      ctx.restore();
    };

    // 「眼球 + 睫毛」作为一个整体：眨眼时两者用同一个压扁变换，睫毛跟着眼睑一起动
    const drawOpenPair = () => {
      if (lashOn) drawLashHere();
      drawOneEye(ctx, eyeO, orig === 'wink' ? 'soft' : orig, 0);
    };

    if (orig === 'wink' && side === 'L') {
      eyeArcStar(ctx, eyeO, rnd);
    } else if (CLOSED_EYES.has(orig) && orig !== 'wink') {
      drawOneEye(ctx, eyeO, orig, 0);
    } else if (b <= 0.02) {
      drawOpenPair();
    } else {
      blinkTransition(ctx, eyeO, b, drawOpenPair);
    }
    ctx.restore();
  }
}

/* =========================================================
 * 眉毛
 * ========================================================= */
export const BROW_STYLES = [
  { id: 'none',   names: names('无眉毛', '無眉毛', 'None') },
  { id: 'soft',   names: names('细平眉', '細平眉', 'Soft') },
  { id: 'sad',    names: names('八字眉', '八字眉', 'Worried') , cat: 'sad' },
  { id: 'sadOne', names: names('单边八字眉', '單邊八字眉', 'Worried (one)') },
  { id: 'angry',  names: names('怒眉', '怒眉', 'Angry') , cat: 'angry' },
  { id: 'raised', names: names('挑眉', '挑眉', 'Raised') },
  { id: 'oneSide', names: names('单边眉', '單邊眉', 'One Side') },
];

function drawBrows(ctx, o, style, rnd) {
  if (!style || style === 'none') return;
  for (const side of ['L', 'R']) {
    if (style === 'oneSide' && side === 'R') continue;
    // 手绘稿里的眉毛只有外侧那一条（sad.png / angry.png 都是单边示意）
    if (style === 'sadOne' && side === 'L') continue;
    const x = L.cx + (side === 'L' ? -1 : 1) * L.eyeDX;

    ctx.save();
    ctx.translate(x, L.browY);
    if (side === 'L') ctx.scale(-1, 1);

    let pts;
    if (style === 'soft') {
      pts = quadPts({ x: -5.2, y: 1.0 }, { x: 0, y: -1.4 }, { x: 5.2, y: 0.6 }, 12);
    } else if (style === 'sad' || style === 'sadOne') {
      pts = quadPts({ x: -4.6, y: -1.6 }, { x: 0, y: -1.2 }, { x: 4.6, y: 1.4 }, 12);
    } else if (style === 'angry') {
      pts = quadPts({ x: -5.2, y: 2.2 }, { x: 0, y: 0.9 }, { x: 5.2, y: -1.9 }, 12);
    } else if (style === 'raised') {
      // 挑眉：原来的拱太高，看着像惊讶的毛毛虫；压平一些
      pts = quadPts({ x: -4.6, y: 1.0 }, { x: 0, y: -1.7 }, { x: 4.6, y: 0.5 }, 12);
    } else {
      pts = quadPts({ x: -4.8, y: 1.2 }, { x: 0, y: -1.5 }, { x: 4.8, y: 0.7 }, 12);
    }
    chalkArc(ctx, pts, 1.3, withAlpha(o.ink, 0.85), rnd, { taper: 0.4, jitter: 0.3, blur: 1.2, alpha: 0.85 });
    ctx.restore();
  }
}

/* =========================================================
 * 嘴型
 * ========================================================= */
export const MOUTH_STYLES = [
  { id: 'w',      names: names('猫嘴 w', '貓嘴 w', 'Cat w') },
  { id: 'v',      names: names('小 v 嘴', '小 v 嘴', 'Small v') },
  { id: 'smile',  names: names('微笑', '微笑', 'Smile') , cat: 'basic' },
  { id: 'open',   names: names('张嘴', '張嘴', 'Open') },
  { id: 'openTongue', names: names('张嘴吐舌', '張嘴吐舌', 'Open + Tongue') },
  { id: 'tongue', names: names('吐舌', '吐舌', 'Tongue') , cat: 'fun' },
  { id: 'blep',   names: names('小吐舌', '小吐舌', 'Blep') , cat: 'fun' },
  { id: 'o',      names: names('小圆嘴', '小圓嘴', 'Small o') },
  { id: 'bigO',   names: names('惊呼', '驚呼', 'Big O') },
  { id: 'tinyO',  names: names('小张嘴 o', '小張嘴 o', 'Tiny open o') },
  { id: 'caret',  names: names('小 ^ 嘴', '小 ^ 嘴', 'Tiny caret') },
  { id: 'flat',   names: names('一字嘴', '一字嘴', 'Flat') },
  { id: 'wavy',   names: names('波浪嘴', '波浪嘴', 'Wavy') },
  { id: 'frown',  names: names('撇嘴', '撇嘴', 'Frown') },
  { id: 'puff',   names: names('鼓腮', '鼓腮', 'Puffed') , cat: 'fun' },
  { id: 'smirk',  names: names('坏笑', '壞笑', 'Smirk') },
  { id: 'teeth',  names: names('露牙', '露牙', 'Teeth') },
  { id: 'dot',    names: names('小点嘴', '小點嘴', 'Tiny Dot') },
];

function openMouthFill(ctx, w, h, color) {
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(-w * 0.9, h * 1.25, 0, h);
  ctx.quadraticCurveTo(w * 0.9, h * 1.25, w, 0);
  ctx.quadraticCurveTo(0, -h * 0.3, -w, 0);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.shadowColor = withAlpha(color, 0.5);
  ctx.shadowBlur = 1.4;
  ctx.fill();
  ctx.shadowBlur = 0;
}

function mouthCavityPath(ctx, w, h) {
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(-w * 0.9, h * 1.25, 0, h);
  ctx.quadraticCurveTo(w * 0.9, h * 1.25, w, 0);
  ctx.quadraticCurveTo(0, -h * 0.3, -w, 0);
  ctx.closePath();
}

function drawOpenMouth(ctx, o, w, h, withTongue, rnd) {
  const inner = shade(o.mouth, -0.34);
  openMouthFill(ctx, w, h, inner);
  if (withTongue) {
    // 舌头在嘴腔里面，裁掉伸出嘴外的部分，图层关系才正常
    ctx.save();
    mouthCavityPath(ctx, w, h);
    ctx.clip();
    tongueShape(ctx, o, 0, h * 0.66, w * 0.66, h * 0.52, rnd || o.rnd);
    ctx.restore();
  }
  // 上唇一线浅色（画在舌头之上，才像嘴唇包住）
  ctx.beginPath();
  ctx.moveTo(-w * 0.9, 0.4);
  ctx.quadraticCurveTo(0, -h * 0.16, w * 0.9, 0.4);
  ctx.strokeStyle = withAlpha(shade(o.mouth, 0.75), 0.6);
  ctx.lineWidth = 0.7;
  ctx.stroke();
}

/** 舌头：单独一个颜色（默认比嘴巴深），下缘一点浅色，不画竖舌沟 */
function tongueShape(ctx, o, x, y, rx, ry, rnd) {
  const col = o.tongue || DEFAULT_FACE_STATE.tongueColor;
  ctx.save();
  organicPath(ctx, x, y, rx, ry, rnd, 0.07, 20);
  ctx.fillStyle = col;
  ctx.shadowColor = withAlpha(col, 0.35);
  ctx.shadowBlur = 1.1;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.ellipse(x, y + ry * 0.30, rx * 0.72, ry * 0.42, 0, 0, Math.PI);
  ctx.fillStyle = withAlpha(shade(col, 0.42), 0.35);
  ctx.fill();
  ctx.restore();
}

function drawMouthByStyle(ctx, o, style) {
  const rnd = o.rnd;
  const K = 1.38;   // 手绘稿的小嘴偏大一点（46px ≈ 9.6 单位宽），这里按此放大
  ctx.save();
  ctx.scale(K, K);
  switch (style) {
    case 'w': {
      // 猫嘴：两段圆弧更短更圆，中央的翘点小而软（lineCap round + 细 taper）
      const w = 3.0, h = 1.7;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const stroke = (pts) => {
        ctx.beginPath();
        pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.stroke();
      };
      ctx.strokeStyle = withAlpha(o.mouth, 0.95);
      ctx.lineWidth = 1.35;
      ctx.shadowColor = withAlpha(o.mouth, 0.35);
      ctx.shadowBlur = 1.0;
      stroke(quadPts({ x: -w, y: -0.10 }, { x: -w * 0.55, y: h }, { x: -0.12, y: 0.42 }, 12));
      stroke(quadPts({ x: 0.12, y: 0.42 }, { x: w * 0.55, y: h }, { x: w, y: -0.10 }, 12));
      ctx.restore();
      break;
    }
    case 'v': {
      // 小 v 嘴：一个真正的小写 v —— 两侧高中低落，尖端朝下
      chalk(ctx, [{ x: -2.3, y: 0.15 }, { x: 0, y: 1.65 }, { x: 2.3, y: 0.15 }], 1.3, o.mouth, rnd, { jitter: 0.2, blur: 1.1, taper: 0.35 });
      break;
    }
    case 'smile': {
      chalk(ctx, quadPts({ x: -3.8, y: -0.5 }, { x: 0, y: 2.2 }, { x: 3.8, y: -0.5 }, 10), 1.4, o.mouth, rnd, { jitter: 0.25, blur: 1.2 });
      break;
    }
    case 'open': drawOpenMouth(ctx, o, 4.2, 3.4, false); break;
    case 'openTongue': drawOpenMouth(ctx, o, 4.2, 3.6, true, rnd); break;
    case 'tongue': {
      // 吐舌：下唇一弯 + 舌头从嘴缝里垂出来（舌头在下，嘴线在上）
      const w = 2.9, h = 1.5;
      openMouthFill(ctx, w, h, shade(o.mouth, -0.36));
      // 舌头：从嘴缝下缘往外伸
      tongueShape(ctx, o, 0, h + 0.35, 1.35, 1.55, rnd);
      // 嘴缝（画在舌头上，舌头才像从嘴里伸出来）
      ctx.save();
      ctx.strokeStyle = withAlpha(shade(o.mouth, -0.28), 0.85);
      ctx.lineWidth = 1.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-w * 0.92, -0.15);
      ctx.quadraticCurveTo(0, h * 1.05, w * 0.92, -0.15);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'blep': {
      // 小吐舌：先画舌头（在嘴的下方，被上唇挡住一部分），再画 w 嘴线压在上面
      const w = 3.1, h = 1.9;
      tongueShape(ctx, o, 1.15, h * 0.92, 1.30, 1.30, rnd);
      // 用嘴的形状把舌头上半裁掉，舌头才像从嘴里探出来
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-w, -h * 2);
      ctx.lineTo(w, -h * 2);
      ctx.lineTo(w, 0.35);
      ctx.quadraticCurveTo(0, h * 1.15, -w, 0.35);
      ctx.closePath();
      ctx.clip();
      // 把舌头在嘴内的部分再补画一次，保证被上唇压住
      tongueShape(ctx, o, 1.15, h * 0.92, 1.30, 1.30, rnd);
      ctx.restore();
      chalk(ctx, quadPts({ x: -w, y: -0.3 }, { x: -w * 0.6, y: h }, { x: 0, y: 0.6 }, 10), 1.45, o.mouth, rnd, { jitter: 0.25 });
      chalk(ctx, quadPts({ x: 0, y: 0.6 }, { x: w * 0.6, y: h }, { x: w, y: -0.3 }, 10), 1.45, o.mouth, rnd, { jitter: 0.25 });
      break;
    }
    case 'o': {
      organicPath(ctx, 0, 0.8, 1.8, 2.3, rnd, 0.08);
      ctx.fillStyle = shade(o.mouth, -0.15);
      ctx.shadowColor = withAlpha(o.mouth, 0.45);
      ctx.shadowBlur = 1.2;
      ctx.fill();
      ctx.shadowBlur = 0;
      dot(ctx, -0.6, 0.2, 0.6, '#ffffff', 0.55);
      break;
    }
    case 'bigO': {
      organicPath(ctx, 0, 1.4, 2.9, 3.5, rnd, 0.08);
      ctx.fillStyle = shade(o.mouth, -0.28);
      ctx.shadowColor = withAlpha(o.mouth, 0.45);
      ctx.shadowBlur = 1.4;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.ellipse(0, 3.2, 1.5, 1.4, 0, 0, TAU);
      ctx.fillStyle = shade(o.mouth, 0.4);
      ctx.fill();
      break;
    }
    case 'tinyO': {
      // 小张嘴：只有一块柔和的深色（不描唇线），边缘用渐变化开
      ctx.save();
      const g = ctx.createRadialGradient(0, 1.15, 0, 0, 1.15, 2.1);
      g.addColorStop(0, withAlpha(shade(o.mouth, -0.45), 0.96));
      g.addColorStop(0.72, withAlpha(shade(o.mouth, -0.32), 0.9));
      g.addColorStop(1, withAlpha(shade(o.mouth, -0.12), 0));
      ctx.beginPath();
      ctx.ellipse(0, 1.15, 1.95, 1.95, 0, 0, TAU);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'caret': {
      // 小 ^ 嘴：惊讶 / 害怕时那种「欸？」的嘴
      chalk(ctx, quadPts({ x: -2.3, y: 1.3 }, { x: 0, y: -0.9 }, { x: 2.3, y: 1.3 }, 10), 1.35, o.mouth, rnd, { jitter: 0.22, blur: 1.2, taper: 0.3 });
      break;
    }
    case 'flat': {
      chalk(ctx, [{ x: -3.0, y: 0.5 }, { x: 3.0, y: 0.4 }], 1.2, o.mouth, rnd, { jitter: 0.2 });
      break;
    }
    case 'wavy': {
      // 紧张发抖的横向波浪：围绕同一水平线起伏三次，与两瓣猫嘴 w 区分。
      const pts = [];
      const W = 3.8, A = 0.62;
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        pts.push({ x: -W + t * W * 2, y: 0.55 + A * Math.sin(t * TAU * 3) });
      }
      chalk(ctx, pts, 1.05, o.mouth, rnd, { jitter: 0.04, blur: 0.45, alpha: 0.98 });
      break;
    }
    case 'frown': {
      chalk(ctx, quadPts({ x: -3.6, y: 1.9 }, { x: 0, y: -1.4 }, { x: 3.6, y: 1.9 }, 10), 1.3, o.mouth, rnd, { jitter: 0.25 });
      break;
    }
    case 'puff': {
      // 鼓腮：鼓起来的是「脸颊」，不是嘴唇。
      // 所以这里只画一条极浅的横向短线 + 一点点腮肉隆起，嘴唇本身非常薄。
      // 1) 两颊的柔和隆起（淡淡一层，不抢戏）
      ctx.save();
      for (const dir of [-1, 1]) {
        const g = ctx.createRadialGradient(dir * 2.6, 0.9, 0, dir * 2.6, 0.9, 2.6);
        g.addColorStop(0, withAlpha(shade(o.mouth, 0.28), 0.20));
        g.addColorStop(0.7, withAlpha(shade(o.mouth, 0.28), 0.08));
        g.addColorStop(1, withAlpha(shade(o.mouth, 0.28), 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(dir * 2.6, 0.9, 2.6, 2.0, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      // 2) 嘴巴本身：就一条浅浅的横线，细、短、软
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = withAlpha(o.mouth, 0.80);
      ctx.lineWidth = 0.42;
      ctx.beginPath();
      ctx.moveTo(-1.0, 0.82);
      ctx.quadraticCurveTo(0, 0.52, 1.0, 0.82);
      ctx.stroke();
      // 线下面一点点极淡的阴影，让唇线有厚度但不肿
      ctx.strokeStyle = withAlpha(shade(o.mouth, -0.2), 0.22);
      ctx.lineWidth = 0.22;
      ctx.beginPath();
      ctx.moveTo(-0.9, 1.06);
      ctx.quadraticCurveTo(0, 0.80, 0.9, 1.06);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'smirk': {
      chalk(ctx, quadPts({ x: -3.6, y: 1.2 }, { x: 0.6, y: 1.8 }, { x: 4.0, y: -0.9 }, 10), 1.4, o.mouth, rnd, { jitter: 0.25 });
      break;
    }
    case 'teeth': {
      // 露牙：小口微张 + 嘴角细线 + 上一道浅白高光 + 两颗短宽圆润的门牙
      // 口腔用淡粉（不是纯白大块），牙齿只有小小两颗，边角全部磨圆
      const w = 4.1, h = 2.9;
      // 口腔用「淡粉」：口腔色偏向粉底而不是深红，整体柔和
      const cavity = mixHex(shade(o.mouth, -0.10), '#ffffff', 0.30);
      const lipTop = shade(o.mouth, 0.74);

      openMouthFill(ctx, w, h, cavity);

      // 上唇那条浅白高光（保留，略薄一点更软）
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-w * 0.95, -0.22);
      ctx.quadraticCurveTo(0, -h * 0.45, w * 0.95, -0.22);
      ctx.lineTo(w * 0.95, 0.26);
      ctx.quadraticCurveTo(0, 0.02, -w * 0.95, 0.26);
      ctx.closePath();
      ctx.fillStyle = withAlpha(lipTop, 0.9);
      ctx.fill();
      ctx.restore();

      // 两颗小门牙：短、宽、圆角（用圆角矩形而不是三角）
      // 牙齿贴在口腔上沿（上唇下面），短、宽、圆角
      const toothW = 1.30, toothH = 1.05;
      const toothY = 0.22;
      const gap = 0.22;
      const tooth = (cx) => {
        ctx.beginPath();
        const x0 = cx - toothW / 2, x1 = cx + toothW / 2;
        const y0 = toothY, y1 = toothY + toothH;
        const r = Math.min(toothW, toothH) * 0.46;   // 大圆角 → 软萌
        ctx.moveTo(x0 + r, y0);
        ctx.lineTo(x1 - r, y0);
        ctx.quadraticCurveTo(x1, y0, x1, y0 + r);
        ctx.lineTo(x1, y1 - r);
        ctx.quadraticCurveTo(x1, y1, x1 - r, y1);
        ctx.lineTo(x0 + r, y1);
        ctx.quadraticCurveTo(x0, y1, x0, y1 - r);
        ctx.lineTo(x0, y0 + r);
        ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
        ctx.closePath();
      };

      ctx.save();
      // 牙齿不做纯白，用带一点暖调的米白，避免和口腔对比过强
      const toothCol = mixHex('#ffffff', o.mouth, 0.14);
      ctx.fillStyle = withAlpha(toothCol, 0.97);
      ctx.shadowColor = withAlpha(toothCol, 0.35);
      ctx.shadowBlur = 0.6;
      tooth(-(toothW / 2 + gap / 2));
      ctx.fill();
      tooth(+(toothW / 2 + gap / 2));
      ctx.fill();
      ctx.restore();

      // 两牙之间一条很淡的缝
      ctx.save();
      ctx.strokeStyle = withAlpha(shade(toothCol, -0.14), 0.5);
      ctx.lineWidth = 0.22;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, toothY + 0.16);
      ctx.lineTo(0, toothY + toothH - 0.18);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'dot': {
      dot(ctx, 0, 0.6, 1.0, o.mouth, 0.95);
      break;
    }
    default: {
      const w = 3.4, h = 2.0;
      chalk(ctx, quadPts({ x: -w, y: -0.3 }, { x: -w * 0.6, y: h }, { x: 0, y: 0.7 }, 10), 1.5, o.mouth, rnd, { jitter: 0.25 });
      chalk(ctx, quadPts({ x: 0, y: 0.7 }, { x: w * 0.6, y: h }, { x: w, y: -0.3 }, 10), 1.5, o.mouth, rnd, { jitter: 0.25 });
    }
  }
  ctx.restore();
}

function drawMouth(ctx, o, style) {
  ctx.save();
  ctx.translate(L.cx, L.mouthY);
  drawMouthByStyle(ctx, { ...o, rnd: o.rndMouth }, style);
  ctx.restore();
}

/* =========================================================
 * 腮红（手绘稿：一块粉色 + 里面三道白色斜杠，没有外挑猫须）
 * ========================================================= */
function drawBlush(ctx, o, amount, rnd) {
  if (amount <= 0.01) return;
  const a = clamp(amount, 0, 1.4);
  const style = o.blushStyle || 'soft';
  if (style === 'none') return;
  // 腮红大小可单独调
  const bs = o.blushSize == null ? 1 : o.blushSize;

  for (const side of [-1, 1]) {
    const x = L.cx + side * L.blushDX;
    const y = L.blushY;

    // 横向晕开：一片扁长的柔和粉色
    if (style === 'spread') {
      ctx.save();
      const g2 = ctx.createRadialGradient(x, y, 0, x, y, L.blushRX * 1.9 * bs);
      g2.addColorStop(0, withAlpha(o.blush, clamp(0.5 + 0.3 * a, 0, 0.9)));
      g2.addColorStop(0.6, withAlpha(o.blush, clamp(0.34 + 0.2 * a, 0, 0.7)));
      g2.addColorStop(1, withAlpha(o.blush, 0));
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.ellipse(x, y, L.blushRX * 1.9 * bs, L.blushRY * 0.95 * bs, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
      continue;
    }

    // 两枚小圆点
    if (style === 'spot') {
      ctx.save();
      ctx.fillStyle = withAlpha(o.blush, clamp(0.55 + 0.3 * a, 0, 0.95));
      for (const [dx, dy, r] of [[-0.9, -0.5, 1.5], [0.7, 0.7, 1.2]]) {
        ctx.beginPath();
        ctx.arc(x + dx, y + dy, r * bs, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    // 花瓣：三片叠起来的小花瓣
    if (style === 'petal') {
      ctx.save();
      ctx.fillStyle = withAlpha(o.blush, clamp(0.5 + 0.28 * a, 0, 0.92));
      for (let i = 0; i < 3; i++) {
        const ang = -0.5 + i * 0.5;
        ctx.save();
        ctx.translate(x + Math.cos(ang) * 1.4 * bs, y + Math.sin(ang) * 1.0 * bs);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.ellipse(0, 0, L.blushRX * 0.62 * bs, L.blushRY * 0.72 * bs, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      continue;
    }

    // ① 单螺旋纹
    if (style === 'swirl') {
      ctx.save();
      ctx.strokeStyle = withAlpha(shade(o.blush, -0.18), clamp(0.55 + 0.25 * a, 0, 0.9));
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.90;
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const ang = t * Math.PI * 4.2;
        const r = t * L.blushRX * 0.86 * bs;
        const px = x + Math.cos(ang) * r;
        const py = y + Math.sin(ang) * r * 0.78;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
      continue;
    }

    // ② 井字格纹
    if (style === 'grid') {
      ctx.save();
      const gr = ctx.createRadialGradient(x, y, 0, x, y, L.blushRX * 1.15 * bs);
      gr.addColorStop(0, withAlpha(o.blush, clamp(0.62 + 0.3 * a, 0, 0.95)));
      gr.addColorStop(1, withAlpha(o.blush, 0));
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.ellipse(x, y, L.blushRX * 1.15 * bs, L.blushRY * 1.15 * bs, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = withAlpha(shade(o.blush, -0.22), 0.75);
      ctx.lineWidth = 0.55;
      for (let i = -1; i <= 1; i++) {
        const off = i * L.blushRY * 0.52 * bs;
        ctx.beginPath();
        ctx.moveTo(x - L.blushRX * 0.98 * bs, y + off);
        ctx.lineTo(x + L.blushRX * 0.98 * bs, y + off);
        ctx.stroke();
        const off2 = i * L.blushRX * 0.42 * bs;
        ctx.beginPath();
        ctx.moveTo(x + off2, y - L.blushRY * 0.98 * bs);
        ctx.lineTo(x + off2, y + L.blushRY * 0.98 * bs);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    // ③ 红晕底 + 白色斜线
    if (style === 'redwhite') {
      ctx.save();
      const rw = ctx.createRadialGradient(x, y, 0, x, y, L.blushRX * 1.2 * bs);
      rw.addColorStop(0, withAlpha(o.blush, clamp(0.68 + 0.3 * a, 0, 0.98)));
      rw.addColorStop(1, withAlpha(o.blush, 0));
      ctx.fillStyle = rw;
      ctx.beginPath();
      ctx.ellipse(x, y, L.blushRX * 1.2 * bs, L.blushRY * 1.2 * bs, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = withAlpha('#FFFFFF', 0.85);
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.62;
      for (let i = 0; i < 3; i++) {
        const bx = x + (i - 1) * 1.9 * bs;
        ctx.beginPath();
        ctx.moveTo(bx - 0.75 * bs, y + 1.7 * bs);
        ctx.lineTo(bx + 0.75 * bs, y - 1.7 * bs);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    // 条纹（斜线）版本：直接就是三条粉色斜杠
    if (style === 'lines') {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = withAlpha(o.blush, clamp(0.55 + 0.3 * a, 0, 0.95));
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 3; i++) {
        const bx = x + side * (3.4 - i * 3.0);
        const by = y + (i - 1) * 0.8;
        ctx.beginPath();
        ctx.moveTo(bx - 0.9, by + 2.4);
        ctx.lineTo(bx + 0.9, by - 2.4);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    // 圆点版本：一小片圆圆的腮红
    if (style === 'dots') {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y, L.blushRX * 0.92 * bs, L.blushRY * 1.15 * bs, 0, 0, TAU);
      ctx.fillStyle = withAlpha(o.blush, clamp(0.42 + 0.3 * a, 0, 0.9));
      ctx.fill();
      ctx.restore();
      continue;
    }

    // 爱心版本：用小爱心当腮红
    if (style === 'heart') {
      ctx.save();
      heartPath(ctx, x, y, L.blushRY * 1.25 * bs);
      ctx.fillStyle = withAlpha(o.blush, clamp(0.55 + 0.3 * a, 0, 0.95));
      ctx.fill();
      ctx.restore();
      continue;
    }

    // 手绘稿里腮红是一层半透明粉色，所以这里压低不透明度，让果冻底色透上来
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, L.blushRX * 1.25);
    g.addColorStop(0, withAlpha(o.blush, clamp(0.62 + 0.2 * a, 0, 0.95)));
    g.addColorStop(0.7, withAlpha(o.blush, clamp(0.50 + 0.18 * a, 0, 0.85)));
    g.addColorStop(1, withAlpha(o.blush, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, L.blushRX * 1.28 * bs, L.blushRY * 1.5 * bs, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 腮红上的三道白斜杠（靠外眼角那一侧，和手绘稿一致）
    if (a > 0.2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = clamp(0.78 * a, 0, 0.95);
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const bx = x + side * (2.4 - i * 2.3);
        const by = y + (i - 1) * 0.6;
        ctx.beginPath();
        ctx.moveTo(bx - 0.7, by + 1.9);
        ctx.lineTo(bx + 0.7, by - 1.9);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/* =========================================================
 * 腮红类型
 * ========================================================= */
export const BLUSH_STYLES = [
  { id: 'soft',   names: names('柔和', '柔和', 'Soft') },
  { id: 'lines',  names: names('斜线', '斜線', 'Lines') },
  { id: 'dots',   names: names('圆点', '圓點', 'Dots') },
  { id: 'heart',  names: names('爱心', '愛心', 'Heart') },
  { id: 'spread', names: names('横向晕开', '橫向暈開', 'Wide blur') },
  { id: 'spot',   names: names('小圆点两枚', '小圓點兩枚', 'Twin spots') },
  { id: 'petal',  names: names('花瓣', '花瓣', 'Petal') },
  { id: 'swirl',  names: names('单螺旋纹', '單螺旋紋', 'Spiral') },
  { id: 'grid',   names: names('井字格', '井字格', 'Grid') },
  { id: 'redwhite', names: names('红晕白斜线', '紅暈白斜線', 'Blush + white lines') },
  { id: 'none',   names: names('不要腮红', '不要腮紅', 'None') },
];

/* =========================================================
 * 眼镜款式
 * ========================================================= */
export const GLASSES_STYLES = [
  { id: 'round',  names: names('圆框', '圓框', 'Round') },
  { id: 'square', names: names('方框', '方框', 'Square') },
  { id: 'oval',   names: names('细长框', '細長框', 'Oval') },
  { id: 'mono',   names: names('单片眼镜', '單片眼鏡', 'Monocle') },
];

function drawGlasses(ctx, o, rnd) {
  const style = o.glassesStyle || 'round';
  const y = L.eyeY;
  const dx = L.eyeDX;
  const r = L.glassesR;

  const lens = (side, rx, ry, round) => {
    const cx = L.cx + side * dx;
    ctx.beginPath();
    if (round) {
      ctx.ellipse(cx, y, rx, ry, 0, 0, TAU);
    } else {
      const p = 1.6;
      const x0 = cx - rx, x1 = cx + rx, y0 = y - ry, y1 = y + ry;
      ctx.moveTo(x0 + p, y0);
      ctx.lineTo(x1 - p, y0);
      ctx.quadraticCurveTo(x1, y0, x1, y0 + p);
      ctx.lineTo(x1, y1 - p);
      ctx.quadraticCurveTo(x1, y1, x1 - p, y1);
      ctx.lineTo(x0 + p, y1);
      ctx.quadraticCurveTo(x0, y1, x0, y1 - p);
      ctx.lineTo(x0, y0 + p);
      ctx.quadraticCurveTo(x0, y0, x0 + p, y0);
    }
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = o.glasses;
  ctx.shadowColor = withAlpha(o.glasses, 0.4);
  ctx.shadowBlur = 1.5;
  ctx.lineWidth = 1.05;

  if (style === 'square') {
    for (const side of [-1, 1]) lens(side, r * 0.92, r * 0.80, false);
  } else if (style === 'oval') {
    for (const side of [-1, 1]) lens(side, r * 1.02, r * 0.58, true);
  } else if (style === 'mono') {
    lens(-1, r * 1.02, r * 0.94, true);
    ctx.beginPath();
    ctx.moveTo(L.cx - dx - r * 0.7, y + r * 0.75);
    ctx.quadraticCurveTo(L.cx - dx - r * 1.4, y + r * 1.5, L.cx - dx - r * 0.9, y + r * 2.0);
    ctx.stroke();
  } else {
    for (const side of [-1, 1]) lens(side, r, r * 0.88, true);
  }

  if (style !== 'mono') {
    ctx.beginPath();
    ctx.moveTo(L.cx - dx + r * 0.95, y - 0.9);
    ctx.quadraticCurveTo(L.cx, y - 2.2, L.cx + dx - r * 0.95, y - 0.9);
    ctx.stroke();
  }

  ctx.globalAlpha = 0.8;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.85;
  const faces = style === 'mono' ? [-1] : [-1, 1];
  for (const side of faces) {
    const gx = L.cx + side * dx - 3.0;
    ctx.beginPath();
    ctx.moveTo(gx - 1.1, y - 3.0);
    ctx.lineTo(gx + 1.1, y - 3.0);
    ctx.stroke();
  }
  ctx.restore();
}

/* =========================================================
 * 萌系装饰
 * ========================================================= */

/* ---------------- 配饰 / 特效：每个实例独立 ID ---------------- */

const ITEM_TINT = {
  bow: ['blush'], flower: ['blush', 'mouth'], star: ['eye', 'highlight'],
  drop: ['tear'], sprout: ['blush'], cherry: ['blush'], ribbon: ['blush'],
  cloud: [],
  eyepatch: ['eye'], gauze: ['blush'], medpatch: ['blush'], bandaid: ['blush'],
  bell: [],
  anger: ['anger'], sweat: ['tear'], tears: ['tear'], sparkles: ['highlight'],
  hearts: ['mouth'], zzz: ['ink'], question: ['ink'], flush: ['blush'],
  notes: ['mouth'], dizzy: ['highlight'], exclaim: ['anger'], dots3: ['ink'],
  blushy: ['blush'], steam: ['blush'], shine: ['highlight'],
};

// 目录常量在文件后面声明，这里只能惰性求值
let _accIdSet = null, _fxIdSet = null;
function validSid(kind, sid) {
  if (!sid) return false;
  if (kind === 'acc') {
    if (!_accIdSet) _accIdSet = new Set(ACCESSORY_STYLES.map(a => a.id));
    return _accIdSet.has(sid);
  }
  if (!_fxIdSet) _fxIdSet = new Set(EXTRA_STYLES.map(e => e.id));
  return _fxIdSet.has(sid);
}

/**
 * 允许两种写法：
 *   'bow'                              旧写法（预设里的纯 id）
 *   { uid, sid, x, y, scale, color }   新写法（每个实例一个 ID）
 */
function normItems(list, kind) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const v of list) {
    let it;
    if (typeof v === 'string') it = { sid: v };
    else if (v && typeof v === 'object') it = v;
    else continue;
    if (it.on === false) continue;
    const sid = it.sid || it.id;
    if (!validSid(kind, sid)) continue;
    out.push({
      sid,
      centered: it.centered !== false,
      x: Number(it.x) || 0,
      y: Number(it.y) || 0,
      rot: (Number(it.rot) || 0) * Math.PI / 180,
      scale: it.scale == null ? 1 : Number(it.scale),
      color: it.color || null,
    });
  }
  return out;
}

/** 临时改写调色板，让单个实例用自己的颜色画，画完立刻还原 */
function tintSwap(o, sid, color, fn) {
  const keys = color ? ITEM_TINT[sid] : null;
  if (!keys || !keys.length) { fn(); return; }
  const saved = keys.map(k => o[k]);
  for (const k of keys) o[k] = color;
  try { fn(); } finally { for (let i = 0; i < keys.length; i++) o[keys[i]] = saved[i]; }
}

/* =========================================================
 * 装饰 / 特效统一画风
 *   参考图共同语言：深棕描边（#4A3A3A）+ 平涂柔和色 + 圆头线端 + 无尖角
 * ========================================================= */

const ICON_INK = '#4A3A3A';

/** 描边宽度（按 100 单位画布） */
const ICON_LW = 0.62;

/** 一个「带描边的形状」：先画 fill，再描一圈深棕边 */
function iconShape(ctx, drawPath, fill, lw) {
  ctx.beginPath();
  drawPath();
  if (fill) {
    // fill 会隐式闭合，stroke 不会；显式闭合让两者共用同一个外轮廓。
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.lineWidth = lw == null ? ICON_LW : lw;
  ctx.strokeStyle = withAlpha(ICON_INK, 0.92);
  ctx.stroke();
}

/**
 * 圆角矩形路径（moveTo + arcTo 手拼）。
 * 不用 ctx.roundRect：实测 Chrome 的 roundRect 在描边后会在路径起点再多留一个
 * 「和 lineWidth 一样粗的小圆点」（创可贴 / 敷料垫 / 医用眼罩左上角那个黑点就是它），
 * 手拼路径没有这个问题。调用前上下文必须已 beginPath。
 */
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** 图标先在透明层上画完整，再一次合成；半透明时接点不会重复累积 alpha。 */
const iconLayers = new WeakMap();
function iconGroup(ctx, draw) {
  let layer = iconLayers.get(ctx);
  if (!layer) {
    layer = document.createElement('canvas');
    iconLayers.set(ctx, layer);
  }
  if (layer.width !== ctx.canvas.width) layer.width = ctx.canvas.width;
  if (layer.height !== ctx.canvas.height) layer.height = ctx.canvas.height;
  const paint = layer.getContext('2d');
  paint.setTransform(1, 0, 0, 1, 0, 0);
  paint.clearRect(0, 0, layer.width, layer.height);
  paint.save();
  paint.setTransform(ctx.getTransform());
  paint.lineCap = 'round';
  paint.lineJoin = 'round';
  draw(paint);
  paint.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/** 圆头描边折线 / 曲线 */
function iconStroke(ctx, drawPath, color, lw, alpha) {
  ctx.beginPath();
  drawPath();
  ctx.lineWidth = lw;
  ctx.strokeStyle = withAlpha(color, alpha == null ? 1 : alpha);
  ctx.stroke();
}

/**
 * 方形螺旋（参考图那个手绘螺旋）：每圈 4 个拐角 → 有棱角的螺旋，不是同心圆。
 * jitter 给拐角一点随机偏移，做出手绘粗糙感。
 */
function spiralPath(ctx, cx, cy, rx, ry, turns, rnd, jitter, perTurnIn) {
  const perTurn = perTurnIn || 4;      // 4 = 方形螺旋，5 = 五边形螺旋
  const total = Math.max(perTurn, Math.round(turns * perTurn));
  const startA = -Math.PI * 0.72;
  const j2 = jitter == null ? 0.06 : jitter;
  const rndf = rnd || Math.random;
  ctx.beginPath();
  for (let i = 0; i <= total; i++) {
    const t = i / total;
    const a = startA + i * (TAU / perTurn);
    const r = 1 - t * 0.86;
    const jx = (rndf() - 0.5) * j2 * 2;
    const jy = (rndf() - 0.5) * j2 * 2;
    const x = cx + Math.cos(a) * rx * r + jx;
    const y = cy + Math.sin(a) * ry * r + jy;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
}

/** 圆角多角星（参考图里的「闪光」是 4 角、星星夹是 5 角） */
function roundedStarPath(ctx, x, y, r, points, innerRatio, roundness) {
  const n = points * 2;
  const verts = [];
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / points;
    const rad = i % 2 === 0 ? r : r * innerRatio;
    verts.push([x + Math.cos(ang) * rad, y + Math.sin(ang) * rad]);
  }
  const t = roundness == null ? 0.42 : roundness;
  for (let i = 0; i < n; i++) {
    const cur = verts[i], nxt = verts[(i + 1) % n];
    const px = cur[0] + (nxt[0] - cur[0]) * t * 0.5;
    const py = cur[1] + (nxt[1] - cur[1]) * t * 0.5;
    const qx = nxt[0] - (nxt[0] - cur[0]) * t * 0.5;
    const qy = nxt[1] - (nxt[1] - cur[1]) * t * 0.5;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    const mx = cur[0] + (nxt[0] - cur[0]) * 0.5;
    const my = cur[1] + (nxt[1] - cur[1]) * 0.5;
    ctx.quadraticCurveTo(mx, my, qx, qy);
  }
  ctx.closePath();
}

/* ---------------- 15 个特效 ---------------- */

function decoAnger(ctx, o, rnd) {
  // 怒气：四段「凸向中心」的粗弧线，深棕描边 + 红色芯（参考图第一格）
  const ROT = -0.12;
  const HALF = 2.35;
  const END_D = 4.35;
  const MID_D = 3.95;
  const LW = 1.28;
  const ctrlD = 2 * MID_D - END_D;

  ctx.save();
  ctx.translate(78.6, 23.2);
  ctx.rotate(ROT);
  ctx.lineCap = 'round';

  const arc = (ang) => {
    ctx.save();
    ctx.rotate(ang);
    const path = () => {
      ctx.moveTo(-HALF, -END_D);
      ctx.quadraticCurveTo(0, -ctrlD, HALF, -END_D);
    };
    ctx.beginPath(); path();
    ctx.lineWidth = LW + 1.15;
    ctx.strokeStyle = withAlpha(ICON_INK, 0.9);
    ctx.stroke();
    ctx.beginPath(); path();
    ctx.lineWidth = LW;
    ctx.strokeStyle = o.anger;
    ctx.stroke();
    ctx.restore();
  };
  for (let k = 0; k < 4; k++) arc(k * Math.PI / 2);
  ctx.restore();
}

/** 一颗带描边的大水滴 */
function iconDrop(ctx, x, y, r, color, squash) {
  const sy = squash == null ? 1 : squash;
  iconShape(ctx, () => {
    ctx.moveTo(x, y - r * 2.25 * sy);
    ctx.quadraticCurveTo(x + r * 1.05, y - r * 0.55 * sy, x + r * 0.95, y + r * 0.42 * sy);
    ctx.bezierCurveTo(x + r * 0.88, y + r * 1.15 * sy, x - r * 0.88, y + r * 1.15 * sy, x - r * 0.95, y + r * 0.42 * sy);
    ctx.quadraticCurveTo(x - r * 1.05, y - r * 0.55 * sy, x, y - r * 2.25 * sy);
  }, color);
  // 高光点
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y - r * 0.25 * sy, r * 0.20, r * 0.30 * sy, -0.35, 0, TAU);
  ctx.fillStyle = withAlpha('#FFFFFF', 0.85);
  ctx.fill();
}

function decoSweat(ctx, o, rnd) {
  // 汗滴：一颗大水滴（参考图第二格）
  iconDrop(ctx, 79.0, 27.0, 2.15, mixHex(o.tear, '#BEE3F7', 0.45));
}

function decoTears(ctx, o, rnd) {
  // 眼泪：三颗大小不一的水滴聚在一起（参考图第三格），不画长泪痕
  const c = mixHex(o.tear, '#BEE3F7', 0.5);
  iconDrop(ctx, 77.2, 25.4, 1.35, c);
  iconDrop(ctx, 82.6, 22.6, 0.95, c);
  iconDrop(ctx, 84.6, 28.4, 0.85, c);
}

function decoSparkles(ctx, o, rnd) {
  // 闪光：一大四角星 + 两颗小星（参考图第四格，米黄）
  const gold = '#F5D98A';
  ctx.save();
  iconShape(ctx, () => roundedStarPath(ctx, 79.6, 24.6, 4.15, 4, 0.34, 0.55), gold);
  iconShape(ctx, () => roundedStarPath(ctx, 85.6, 20.2, 1.45, 4, 0.34, 0.7), gold, 0.42);
  iconShape(ctx, () => roundedStarPath(ctx, 86.4, 31.0, 1.15, 4, 0.34, 0.7), gold, 0.42);
  ctx.restore();
}

function decoHearts(ctx, o, rnd) {
  // 爱心：一颗大爱心 + 高光（参考图第五格）
  const pink = mixHex(o.mouth, '#F6A8B8', 0.5);
  ctx.save();
  iconShape(ctx, () => heartPath(ctx, 80.6, 25.4, 3.5), pink);
  ctx.beginPath();
  ctx.ellipse(79.4, 23.9, 1.0, 0.62, -0.4, 0, TAU);
  ctx.fillStyle = withAlpha('#FFFFFF', 0.72);
  ctx.fill();
  ctx.restore();
}

function decoZzz(ctx, o, rnd) {
  // Zzz：三个大小递增的 Z（粗圆头折线，深棕描边 + 淡紫芯）
  const col = mixHex(o.ink, '#C9B6D8', 0.5);
  const glyphs = [[72.0, 29.6, 1.9], [77.4, 25.2, 2.6], [83.2, 19.8, 3.4]];
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [x, y, sz] of glyphs) {
    const half = sz * 0.72;
    const path = () => {
      ctx.moveTo(x - half, y - sz);
      ctx.lineTo(x + half, y - sz);
      ctx.lineTo(x - half, y + sz);
      ctx.lineTo(x + half, y + sz);
    };
    ctx.beginPath(); path();
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = withAlpha(ICON_INK, 0.9);
    ctx.stroke();
    ctx.beginPath(); path();
    ctx.lineWidth = 1.05;
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.stroke();
  }
  ctx.restore();
}

function decoQuestion(ctx, o, rnd) {
  const col = '#BBDDF0';
  const cx = 80.4, cy = 23.0, rx = 3.9, ry = 3.5;
  iconGroup(ctx, paint => {
    // 左端向上绕过顶部、右侧，再收回中轴；所有连接点共享切线。
    // 旧 ellipse 顺时针绕了近一圈，在底部再接独立竖线，会产生直角和接缝。
    const hook = () => {
      paint.moveTo(cx - rx, cy - 0.2);
      paint.bezierCurveTo(cx - rx, cy - ry * 1.32, cx + rx, cy - ry * 1.32, cx + rx, cy - 0.2);
      paint.bezierCurveTo(cx + rx, cy + 1.7, cx, cy + 1.7, cx, cy + 3.8);
      paint.lineTo(cx, cy + 4.2);
    };
    paint.beginPath(); hook();
    paint.lineWidth = 3.35;
    paint.strokeStyle = withAlpha(ICON_INK, 0.9);
    paint.stroke();
    paint.lineWidth = 2.15;
    paint.strokeStyle = col;
    paint.stroke();
    // 与收笔留出透明空隙，避免圆点和钩的描边相碰。
    iconShape(paint, () => { paint.arc(cx, cy + ry * 2.35, 1.6, 0, TAU); }, col, 0.5);
  });
}

function decoFlush(ctx, o, rnd) {
  // 红晕：一片柔和的粉色椭圆光晕（参考图「红晕」那格，没有描边、边缘虚化）
  //
  // 【为什么压在眼下沿而不是眼旁】
  // L.eyeY 是眼心，眼珠纵向半径 7.9（下沿 ≈ 57.2），腮红必须整个落在下沿以下，
  // 否则那片柔光会糊住眼睛下缘 —— 用户截图里「红晕盖过眼睛」就是这个。
  // 这里把中心压到 61.1、纵向半径收到 4.4：上沿 56.7，刚好贴着眼下沿之外。
  //
  // 【第 58 轮收紧】
  //   原来两个椭圆各 11.4 宽、中心离眼心 (20.4+1.6)=22 单位，两片几乎在鼻梁上接起来，
  //   投影到 3D 之后连成一条横贯整张脸的灰粉带 —— 看着像抹花的粉底，不像「红晕」。
  //   现在每片收到 8.6×3.4、往颧骨外侧挪到 24.5，两片之间留出鼻梁的空档，
  //   并且透明度略降，让它回到「脸颊上的一团柔光」。
  for (const side of [-1, 1]) {
    const x = L.cx + side * (L.eyeDX + 4.1);
    const y = L.eyeY + 13.2;
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, 8.6);
    g.addColorStop(0, withAlpha(mixHex(o.blush, '#FFC9D4', 0.4), 0.46));
    g.addColorStop(0.66, withAlpha(mixHex(o.blush, '#FFC9D4', 0.4), 0.22));
    g.addColorStop(1, withAlpha(o.blush, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, 8.6, 3.4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function decoNotes(ctx, o, rnd) {
  const head = '#F5D98A';
  const stem = mixHex(o.mouth, '#F2A7A7', 0.5);
  const bx = 77.0, by = 30.0;
  const hx = 2.15, hy = 1.65;
  const topX = bx + hx * 0.86, topY = 28.2 - 7.4;

  iconGroup(ctx, paint => {
    // 一个闭合轮廓同时围住符头、符干、符尾，不在内部接点描边。
    const silhouette = () => {
      paint.beginPath();
      paint.moveTo(topX - 0.675, by - 1.9);
      paint.lineTo(topX - 0.675, topY + 0.3);
      paint.quadraticCurveTo(topX - 0.675, topY - 0.82, topX + 0.48, topY - 0.52);
      paint.bezierCurveTo(topX + 3.5, topY + 0.2, topX + 5.2, topY + 1.9, topX + 4.86, topY + 4.48);
      paint.bezierCurveTo(topX + 4.72, topY + 5.4, topX + 3.5, topY + 5.22, topX + 3.53, topY + 4.3);
      paint.bezierCurveTo(topX + 3.8, topY + 2.5, topX + 2.4, topY + 1.38, topX + 0.675, topY + 0.94);
      paint.lineTo(topX + 0.675, by - 0.35);
      paint.bezierCurveTo(topX + 0.675, by + 0.8, bx + 1.3, by + 1.75, bx - 0.35, by + 1.75);
      paint.bezierCurveTo(bx - 3.5, by + 1.75, bx - 2.4, by - 1.65, bx + 0.35, by - 1.75);
      paint.quadraticCurveTo(bx + 0.85, by - 1.8, topX - 0.675, by - 1.9);
      paint.closePath();
    };
    silhouette();
    paint.fillStyle = stem;
    paint.fill();
    // 裁切内的颜色平滑过渡；只改变配色，不添加第二条内部轮廓。
    paint.save();
    paint.clip();
    const color = paint.createLinearGradient(0, by - hy - 0.65, 0, by - hy + 0.65);
    color.addColorStop(0, stem);
    color.addColorStop(1, head);
    paint.fillStyle = color;
    paint.fillRect(bx - hx - 2, by - hy - 0.65, hx * 2 + 4, hy * 2 + 2);
    paint.restore();
    paint.lineWidth = 0.5;
    paint.strokeStyle = withAlpha(ICON_INK, 0.92);
    paint.stroke();
  });
}

function decoDizzy(ctx, o, rnd) {
  // 晕圈：手绘「方形螺旋」（参考图那个），一圈圈往里收，不是同心圆
  const col = mixHex(o.highlight || DEFAULT_FACE_STATE.highlightColor, '#B9A6CB', 0.65);
  const cx = 79.2, cy = 25.0, rx = 7.2, ry = 6.4;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 线要细、圈距要大，才看得出一圈一圈往里收
  // 五边形螺旋（参考图是五个拐角一圈，不是四个）
  spiralPath(ctx, cx, cy, rx, ry, 2.4, rnd, 0.16, 5);
  ctx.lineWidth = 1.20; ctx.strokeStyle = withAlpha(ICON_INK, 0.38); ctx.stroke();
  spiralPath(ctx, cx, cy, rx, ry, 2.4, makeRng(11), 0.16, 5);
  ctx.lineWidth = 0.72; ctx.strokeStyle = withAlpha(col, 0.95); ctx.stroke();
  ctx.restore();
}

function decoExclaim(ctx, o, rnd) {
  // 感叹号：短粗的一竖 + 圆点（不要太长）
  const col = mixHex(o.anger, '#F3A6A6', 0.55);
  const x = 80.4, y0 = 19.4, y1 = 26.0;
  ctx.save();
  ctx.lineCap = 'round';
  const body = () => { ctx.moveTo(x, y0); ctx.lineTo(x, y1); };
  ctx.beginPath(); body();
  ctx.lineWidth = 2.9; ctx.strokeStyle = withAlpha(ICON_INK, 0.9); ctx.stroke();
  ctx.beginPath(); body();
  ctx.lineWidth = 1.9; ctx.strokeStyle = col; ctx.stroke();
  iconShape(ctx, () => { ctx.arc(x, 29.6, 1.55, 0, TAU); }, col, 0.5);
  ctx.restore();
}

function decoDots3(ctx, o, rnd) {
  // 省略号：三个等大圆点（参考图省略号那格）
  const col = mixHex(o.anger, '#F3A6A6', 0.55);
  for (let i = 0; i < 3; i++) iconShape(ctx, () => { ctx.arc(74.6 + i * 4.0, 25.4, 1.55, 0, TAU); }, col);
}

function decoBlushLines(ctx, o, rnd) {
  // 小斜线红晕：一片柔和粉晕 + 上面四五道斜线（参考图四为准）
  //
  // 【和 decoFlush 同样的避让】整组（粉晕 + 斜线）都要落在眼下沿之外：
  // 粉晕中心 60.9、纵向半径 3.6（上沿 57.3），斜线从 y+2.9 画到 y-2.6（最高 58.3），
  // 眼珠下沿 57.2 —— 全部在眼睛下面，不会盖住。
  for (const side of [-1, 1]) {
    const x = L.cx + side * (L.eyeDX + 2.2);
    const y = L.eyeY + 12.4;
    ctx.save();
    // 底层粉晕（虚边）
    const g = ctx.createRadialGradient(x, y, 0, x, y, 9.0);
    g.addColorStop(0, withAlpha('#F8C4D0', 0.58));
    g.addColorStop(0.72, withAlpha('#F8C4D0', 0.30));
    g.addColorStop(1, withAlpha('#F8C4D0', 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, 9.0, 3.3, 0, 0, TAU);
    ctx.fill();
    // 斜线（统一朝右上方向，四道）
    ctx.lineCap = 'round';
    ctx.strokeStyle = withAlpha(shade(o.blush, -0.12), 0.72);
    ctx.lineWidth = 1.05;
    for (let i = 0; i < 4; i++) {
      const ox = x - 4.2 + i * 2.8;
      ctx.beginPath();
      ctx.moveTo(ox, y + 2.4);
      ctx.lineTo(ox + 2.4, y - 2.2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function decoSteam(ctx, o, rnd) {
  // 冒气：三缕上飘的波浪线（参考图冒气那格，带描边）
  const col = '#D8D2CE';
  const xs = [73.4, 79.2, 85.2];
  ctx.save();
  ctx.lineCap = 'round';
  for (let k = 0; k < xs.length; k++) {
    const x0 = xs[k];
    const yb = 30.5, yt = 21.0;
    const amp = 1.5 + (k % 2) * 0.4;
    const path = () => {
      for (let i = 0; i <= 18; i++) {
        const t = i / 18;
        const x = x0 + Math.sin(t * Math.PI * 2.2 + k) * amp * (0.4 + t * 0.9);
        const y = yb - (yb - yt) * t;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    };
    ctx.beginPath(); path();
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = withAlpha(ICON_INK, 0.75);
    ctx.stroke();
    ctx.beginPath(); path();
    ctx.lineWidth = 0.85;
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.stroke();
  }
  ctx.restore();
}

function decoShine(ctx, o, rnd) {
  // 爆闪：从中心向外发散的短线（参考图爆闪那格）
  const col = '#F6B3BE';
  const cx = 79.6, cy = 25.2;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = withAlpha(col, 0.95);
  ctx.lineWidth = 1.15;
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * TAU + 0.16;
    const r0 = 2.3 + (k % 2) * 0.35;
    const r1 = 5.1 + (k % 2) * 0.55;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.92);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.92);
    ctx.stroke();
  }
  ctx.restore();
}

/* ---------------- 装饰层：小配饰 ---------------- */

function drawAccessories(ctx, o, items, rnd) {
  const list = normItems(items, 'acc');
  if (!list.length) return;
  const cx = L.cx + (o.accX || 0);
  const accScale = o.accScale == null ? 1 : o.accScale;

  const withItem = (it, drawFn) => {
    tintSwap(o, it.sid, it.color, () => {
      const a = ACC_ANCHOR[it.sid] || [cx, L.eyeY];
      ctx.save();
      ctx.translate(a[0] + it.x, a[1] + it.y);
      if (it.rot) ctx.rotate(it.rot);
      if (it.scale !== 1) ctx.scale(it.scale, it.scale);
      ctx.translate(-a[0], -a[1]);
      // 每个配饰的颜色、描边先画为整体，外层 alpha 只合成一次。
      iconGroup(ctx, drawFn);
      ctx.restore();
    });
  };

  for (const it of list) {
    switch (it.sid) {
      case 'bow': withItem(it, ctx => {
        // 蝴蝶结：两个圆润的环 + 中间方结 + 下摆（参考图蝴蝶结那格）
        const c = mixHex(o.blush, '#F2A0B4', 0.55);
        const K = 1.55 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 左右环
        iconShape(ctx, () => {
          ctx.moveTo(-0.45, 0);
          ctx.quadraticCurveTo(-4.2, -3.0, -4.0, -0.4);
          ctx.quadraticCurveTo(-3.9, 2.0, -0.45, 0.55);
        }, c, 0.4);
        iconShape(ctx, () => {
          ctx.moveTo(0.45, 0);
          ctx.quadraticCurveTo(4.2, -3.0, 4.0, -0.4);
          ctx.quadraticCurveTo(3.9, 2.0, 0.45, 0.55);
        }, c, 0.4);
        // 中间结
        iconShape(ctx, () => {
          roundRectPath(ctx, -0.9, -0.85, 1.8, 1.7, 0.45);
        }, shade(c, 0.12), 0.4);
        ctx.restore();
      }); break;

      case 'flower': withItem(it, ctx => {
        // 小花：五片粉瓣 + 米黄花心（参考图小花那格）
        const petal = mixHex(o.blush, '#F3AEBF', 0.5);
        const heart = '#F2D98F';
        const K = 1.5 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU - Math.PI / 2;
          const px = Math.cos(a) * 1.55, py = Math.sin(a) * 1.55;
          iconShape(ctx, () => { ctx.ellipse(px, py, 1.28, 1.28, 0, 0, TAU); }, petal, 0.34);
        }
        iconShape(ctx, () => { ctx.arc(0, 0, 1.05, 0, TAU); }, heart, 0.34);
        ctx.restore();
      }); break;

      case 'star': withItem(it, ctx => {
        // 星星夹：圆角五角星 + 后面一根细发夹（参考图星星夹那格）
        const gold = '#F5D98A';
        const K = 1.45 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 发夹（后面的细条）
        ctx.beginPath();
        ctx.moveTo(1.2, 0.4);
        ctx.lineTo(3.6, 1.4);
        ctx.lineWidth = 0.44;
        ctx.strokeStyle = withAlpha(shade(gold, -0.30), 0.85);
        ctx.stroke();
        iconShape(ctx, () => roundedStarPath(ctx, 0, 0, 2.35, 5, 0.46, 0.62), gold, 0.4);
        ctx.restore();
      }); break;

      case 'drop': withItem(it, ctx => {
        // 小水滴：一颗大蓝水滴（参考图小水滴那格）
        iconDrop(ctx, cx, L.eyeY + 0.6, 2.05 * accScale, '#BEDFF2', 1.05);
      }); break;

      case 'sprout': withItem(it, ctx => {
        // 小芽：两根绿芽叶 + 短茎（参考图小芽那格）
        const leaf = mixHex('#9BD08A', o.blush, 0.05);
        const K = 1.5 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 茎
        iconStroke(ctx, () => { ctx.moveTo(0, 2.6); ctx.lineTo(0, 0.4); }, '#8FC47E', 0.5, 0.95);
        // 左叶
        iconShape(ctx, () => { ctx.ellipse(-1.25, 0.15, 1.35, 0.72, -0.5, 0, TAU); }, leaf, 0.36);
        // 右叶
        iconShape(ctx, () => { ctx.ellipse(1.25, -0.5, 1.35, 0.72, 0.5, 0, TAU); }, leaf, 0.36);
        ctx.restore();
      }); break;

      case 'cherry': withItem(it, ctx => {
        // 小樱桃：两粒圆润红果 + 细梗 + 小叶子
        const berryCol = mixHex('#F0576A', o.blush, 0.20);
        const K = 1.15 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.rotate(-0.10);
        ctx.scale(K, K);
        ctx.lineCap = 'round';
        // 细梗
        iconStroke(ctx, () => {
          ctx.moveTo(-1.15, 0.45);
          ctx.quadraticCurveTo(-0.5, -1.65, 1.0, -1.85);
        }, shade(berryCol, -0.42), 0.42, 0.8);
        iconStroke(ctx, () => {
          ctx.moveTo(1.25, 0.62);
          ctx.quadraticCurveTo(1.1, -1.1, 1.0, -1.85);
        }, shade(berryCol, -0.42), 0.42, 0.8);
        // 叶
        iconShape(ctx, () => { ctx.ellipse(1.95, -1.6, 1.0, 0.46, 0.55, 0, TAU); }, '#A8D98C', 0.34);
        // 两粒果
        iconShape(ctx, () => { ctx.ellipse(-1.15, 0.75, 1.28, 1.24, 0, 0, TAU); }, berryCol, 0.4);
        iconShape(ctx, () => { ctx.ellipse(1.25, 0.95, 1.02, 1.0, 0, 0, TAU); }, berryCol, 0.4);
        ctx.restore();
      }); break;

      case 'bell': withItem(it, ctx => {
        // 小铃铛：钟形 + 顶环 + 底沿 + 锤丸
        const bellCol = '#EFC86E';
        const K = 1.25 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        ctx.lineCap = 'round';
        // 顶环
        iconStroke(ctx, () => { ctx.arc(0, -1.7, 0.38, Math.PI * 0.05, Math.PI * 1.95); }, shade(bellCol, -0.25), 0.3, 0.9);
        // 铃体
        iconShape(ctx, () => {
          ctx.moveTo(-0.38, -1.45);
          ctx.quadraticCurveTo(-1.5, -0.95, -1.55, 0.4);
          ctx.quadraticCurveTo(-1.2, 1.0, -0.5, 1.02);
          ctx.lineTo(0.5, 1.02);
          ctx.quadraticCurveTo(1.2, 1.0, 1.55, 0.4);
          ctx.quadraticCurveTo(1.5, -0.95, 0.38, -1.45);
        }, bellCol, 0.4);
        // 底沿
        iconStroke(ctx, () => {
          ctx.moveTo(-1.36, 0.68);
          ctx.quadraticCurveTo(0, 1.02, 1.36, 0.68);
        }, shade(bellCol, 0.35), 0.34, 0.9);
        // 锤丸
        iconShape(ctx, () => { ctx.arc(0, 1.42, 0.5, 0, TAU); }, shade(bellCol, -0.3), 0.32);
        ctx.restore();
      }); break;

      case 'ribbon': withItem(it, ctx => {
        // 细缎带：上方蝴蝶结 + 下方长缎带（参考图细缎带那格）
        const c = mixHex(o.blush, '#F2A0B4', 0.5);
        const K = 1.25 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 缎带横幅
        iconShape(ctx, () => {
          ctx.moveTo(-4.6, 0.9);
          ctx.quadraticCurveTo(0, 2.2, 4.6, 0.9);
          ctx.quadraticCurveTo(0, 0.2, -4.6, 0.9);
        }, c, 0.36);
        // 蝴蝶结环
        iconShape(ctx, () => {
          ctx.moveTo(-0.4, -1.1);
          ctx.quadraticCurveTo(-3.4, -3.4, -3.2, -1.4);
          ctx.quadraticCurveTo(-3.0, 0.2, -0.4, -0.6);
        }, c, 0.36);
        iconShape(ctx, () => {
          ctx.moveTo(0.4, -1.1);
          ctx.quadraticCurveTo(3.4, -3.4, 3.2, -1.4);
          ctx.quadraticCurveTo(3.0, 0.2, 0.4, -0.6);
        }, c, 0.36);
        // 结心
        iconShape(ctx, () => {
          roundRectPath(ctx, -0.72, -1.35, 1.44, 1.3, 0.35);
        }, shade(c, 0.14), 0.36);
        ctx.restore();
      }); break;

      case 'cloud': withItem(it, ctx => {
        // 小云朵：三团圆弧 + 底边（参考图小云朵那格）
        const K = 1.35 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        iconShape(ctx, () => {
          // 连续闭合轮廓，避免不同圆心的 arc 被隐式直线接起来。
          ctx.moveTo(-1.55, 1.3);
          ctx.bezierCurveTo(-2.95, 1.3, -3.0, -0.65, -1.75, -0.7);
          ctx.bezierCurveTo(-1.45, -0.72, -1.28, -0.56, -1.15, -0.76);
          ctx.bezierCurveTo(-0.88, -1.18, -0.95, -1.9, 0.05, -1.9);
          ctx.bezierCurveTo(1.05, -1.9, 1.0, -1.18, 1.3, -0.76);
          ctx.bezierCurveTo(1.44, -0.56, 1.6, -0.72, 1.9, -0.7);
          ctx.bezierCurveTo(3.15, -0.65, 3.1, 1.3, 1.7, 1.3);
          ctx.closePath();
        }, '#EAF4FA', 0.42);
        ctx.restore();
      }); break;

      case 'bandaid': withItem(it, ctx => {
        // 创可贴：奶油贴面 + 中间白方窗 + 两侧小气孔，外框柔和肉粉
        const bw = 5.4, bh = 2.0;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(1.45 * accScale, 1.45 * accScale);
        const rr = (w, h, r) => {
          roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
        };
        iconShape(ctx, () => rr(bw, bh, bh / 2), withAlpha(mixHex('#FFF4EC', o.blush, 0.22), 0.97), 0.28);
        iconShape(ctx, () => ctx.rect(-1.15, -bh / 2 + 0.42, 2.3, bh - 0.84), withAlpha('#FFFFFF', 0.94), 0.2);
        ctx.fillStyle = withAlpha(shade(o.blush, -0.18), 0.55);
        for (const sx of [-1, 1]) {
          for (const [px, py] of [[1.75, -0.42], [1.75, 0.42]]) {
            ctx.beginPath();
            ctx.arc(sx * px, py, 0.16, 0, TAU);
            ctx.fill();
          }
        }
        ctx.restore();
      }); break;

      case 'eyepatch': withItem(it, ctx => {
        // 眼罩：椭圆贴片，外圈半径 = 眼睛半径 × 1.20
        //   生成原点放在表情中心（和 ACC_ANCHOR 一致），想贴到某只眼睛上用 x/y 自己挪
        const ex = cx;
        const ey = L.eyeY;
        const er = L.eyeRX * 1.20 * accScale;
        const eh = L.eyeRY * 1.16 * accScale;
        ctx.save();
        // 横向系带（从贴片左右两侧平着伸出去，贴着脸上）
        iconStroke(ctx, () => {
          ctx.moveTo(ex - er * 1.05, ey - eh * 0.10);
          ctx.lineTo(ex - er * 1.85, ey - eh * 0.34);
          ctx.moveTo(ex + er * 1.05, ey - eh * 0.10);
          ctx.lineTo(ex + er * 1.85, ey - eh * 0.34);
        }, o.eye, 1.0, 0.85);
        // 贴片
        iconShape(ctx, () => { ctx.ellipse(ex, ey, er, eh, 0, 0, TAU); },
          withAlpha(mixHex('#FFFBF6', o.blush, 0.10), 0.97), 0.55);
        ctx.restore();
      }); break;

      case 'gauze': withItem(it, ctx => {
        // 敷料垫：圆角方垫，边长 ≈ 眼睛宽 × 2.1，中心名在表情中心
        const gx = cx;
        const gy = L.eyeY;
        const gw = L.eyeRX * 2.15 * accScale;
        const gh = L.eyeRY * 1.90 * accScale;
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(-0.07);
        const rrect = (w, h, r) => {
          roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
        };
        iconShape(ctx, () => rrect(gw, gh, gw * 0.18),
          withAlpha(mixHex('#FFFFFF', o.blush, 0.10), 0.97), 1.05);
        // 中间方窗：又大又圆（参考图那种「大圆角方形」）
        iconShape(ctx, () => rrect(gw * 0.86, gh * 0.72, gw * 0.27),
          withAlpha('#FFFFFF', 0.97), 0.42);
        ctx.restore();
      }); break;

      case 'medpatch': withItem(it, ctx => {
        // 医用眼罩：方棉垫 + 左右两条横向胶带，中心在表情中心
        const mx = cx;
        const my = L.eyeY;
        const mw = L.eyeRX * 2.20 * accScale;
        const mh = L.eyeRY * 1.95 * accScale;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(0.04);
        const rr2 = (w, h, r) => {
          roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
        };
        // 胶带（先画，压在棉垫下面），向左右伸出去
        for (const dir of [-1, 1]) {
          iconShape(ctx, () => {
            const w = mw * 0.52;
            const x0 = dir > 0 ? mw * 0.30 : -mw * 0.82;
            roundRectPath(ctx, x0, -mh * 0.17, w, mh * 0.34, mh * 0.12);
          }, withAlpha(mixHex('#FFFFFF', o.blush, 0.05), 0.92), 0.3);
        }
        // 棉垫
        iconShape(ctx, () => rr2(mw, mh, mw * 0.20),
          withAlpha(mixHex('#FFFDF9', o.blush, 0.08), 0.97), 1.05);
        // 中间方窗：又大又圆（参考图那种）
        iconShape(ctx, () => rr2(mw * 0.85, mh * 0.71, mw * 0.26), withAlpha('#FFFFFF', 0.96), 0.40);
        ctx.restore();
      }); break;

      default: break;
    }
  }
}

/* ---------------- 特效层 ---------------- */

/** 特效整体放大倍率。
 *  【第 58 轮】原来是 1.55（参考图的图标体量比原来的大一圈），
 *  但换成「沿脸外周椭圆环排布」之后，1.55 倍让一个汗滴长到和眼睛一样高、
 *  怒气符号比眉毛还大，反而喧宾夺主 —— 参考图里的特效是「小图标点缀」。
 *  现在收到 1.08：略大于原生尺寸，还能看清，又不会压过五官。 */
const FX_BOOST = 1.08;
/**
 * 每个配饰自己的「设计中心」（100 单位画布绝对坐标）。
 * 缩放 / 旋转都以这个点为轴 —— 这样眼罩放大时是「原地变大」，
 * 不会因为绕着脸中心转而被甩到别的地方。
 */
const ACC_ANCHOR = {
  bow:      [50.0, 49.3],
  flower:   [50.0, 49.3],
  star:     [50.0, 49.3],
  drop:     [50.0, 49.9],
  sprout:   [50.0, 49.3],
  cherry:   [50.0, 49.3],
  bell:     [50.0, 49.3],
  ribbon:   [50.0, 49.3],
  cloud:    [50.0, 49.3],
  bandaid:  [50.0, 49.3],
  eyepatch: [50.0, 49.3],
  gauze:    [50.0, 49.3],
  medpatch: [50.0, 49.3],
};

/** 每个特效在 100 单位画布里的「自然重心」；新建实例以表情中心为原点 */
const FX_ANCHOR = {
  anger:    [78.6, 23.2],
  sweat:    [79.0, 24.2],
  tears:    [81.0, 25.0],
  sparkles: [82.5, 25.0],
  hearts:   [80.6, 25.4],
  zzz:      [78.5, 24.4],
  question: [80.2, 25.0],
  flush:    [50.0, 58.3],
  notes:    [82.4, 25.6],
  dizzy:    [79.4, 25.4],
  exclaim:  [80.6, 25.0],
  dots3:    [78.6, 25.4],
  blushy:   [50.0, 58.0],
  steam:    [79.2, 25.8],
  shine:    [79.6, 25.2],
};

// 带状特效（红晕 / 小斜线红晕）：它们横跨整张脸，本质是「皮肤的颜色」，
// 不是贴上去的装饰。用户要求它们必须**被五官盖住**（m10712），
// 所以它们单独画在一层、renderOrder 排在五官之前；
// 而眼罩 / 创可贴 / 汗滴这些是贴上去的东西，要盖住五官（落在五官之后）。
const isBandFx = (sid) => sid === 'flush' || sid === 'blushy';

/**
 * @param {'all'|'only'|'skip'} bandMode
 *   all  = 全画（缩略图 / 2D 预览）
 *   only = 只画红晕带（送到「五官之下」那一层）
 *   skip = 跳过红晕带（送到「五官之上」那一层）
 */
function drawExtras(ctx, o, items, rnd, bandMode = 'all') {
  let list = normItems(items, 'fx');
  if (!list.length) return;
  if (bandMode === 'only') list = list.filter(it => isBandFx(it.sid));
  else if (bandMode === 'skip') list = list.filter(it => !isBandFx(it.sid));
  if (!list.length) return;
  ctx.save();
  if (o.fxX || o.fxY || (o.fxScale != null && o.fxScale !== 1)) {
    ctx.translate(50 + (o.fxX || 0), 50 + (o.fxY || 0));
    const s2 = o.fxScale == null ? 1 : o.fxScale;
    ctx.scale(s2, s2);
    ctx.translate(-50, -50);
  }
  const withItem = (it, drawFn) => {
    tintSwap(o, it.sid, it.color, () => {
      const anchor = FX_ANCHOR[it.sid];
      // 带状特效（红晕 / 小斜线红晕）横跨整张脸，本身就是「脸的一部分」：
      // 不能按单个图标那样绕锚点放大 1.55 倍，否则两个腮红会朝眼睛方向鼓上去。
      const band = it.sid === 'flush' || it.sid === 'blushy';
      ctx.save();
      ctx.translate(50 + (it.x || 0), 49.3 + (it.y || 0));
      if (!band) {
        ctx.rotate(it.rot || 0);
      }
      const ax = anchor ? anchor[0] : 50;
      const ay = anchor ? anchor[1] : 49.3;
      if (!band) {
        const k = (it.scale == null ? 1 : it.scale) * (anchor ? FX_BOOST : 1);
        ctx.scale(k, k);
        // 锚点画法：drawFn 在 (ax, ay) 处落笔，这里把它挪到表情中心
        ctx.translate(-ax, -ay);
      } else {
        // 带状图案直接按「表情中心」定位，尺寸就是画出来的尺寸
        const k = it.scale == null ? 1 : it.scale;
        if (k !== 1) ctx.scale(k, k);
        ctx.translate(-50, -49.3);
      }
      drawFn();
      ctx.restore();
    });
  };
  for (const it of list) {
    switch (it.sid) {
      case 'anger':    withItem(it, () => decoAnger(ctx, o, rnd)); break;
      case 'sweat':    withItem(it, () => decoSweat(ctx, o, rnd)); break;
      case 'tears':    withItem(it, () => decoTears(ctx, o, rnd)); break;
      case 'sparkles': withItem(it, () => decoSparkles(ctx, o, rnd)); break;
      case 'hearts':   withItem(it, () => decoHearts(ctx, o, rnd)); break;
      case 'zzz':      withItem(it, () => decoZzz(ctx, o, rnd)); break;
      case 'question': withItem(it, () => decoQuestion(ctx, o, rnd)); break;
      case 'flush':    withItem(it, () => decoFlush(ctx, o, rnd)); break;
      case 'notes':    withItem(it, () => decoNotes(ctx, o, rnd)); break;
      case 'dizzy':    withItem(it, () => decoDizzy(ctx, o, rnd)); break;
      case 'exclaim':  withItem(it, () => decoExclaim(ctx, o, rnd)); break;
      case 'dots3':    withItem(it, () => decoDots3(ctx, o, rnd)); break;
      case 'blushy':   withItem(it, () => decoBlushLines(ctx, o, rnd)); break;
      case 'steam':    withItem(it, () => decoSteam(ctx, o, rnd)); break;
      case 'shine':    withItem(it, () => decoShine(ctx, o, rnd)); break;
      default: break;
    }
  }
  ctx.restore();
}

function drawJellyPattern(ctx, o, pattern) {
  if (!pattern || pattern === 'none') return;
  const col = o.patternColor || '#FFFFFF';
  const alpha = o.patternAlpha == null ? 0.18 : o.patternAlpha;
  const scale = o.patternScale == null ? 1 : o.patternScale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = col;
  ctx.strokeStyle = col;
  ctx.lineWidth = 0.5 * scale;
  const step = 7.0 / scale;
  for (let y = -8; y < 108; y += step) {
    for (let x = -8; x < 108; x += step) {
      const ox = (Math.floor(y / step) % 2) * step * 0.5;
      const px = x + ox, py = y;
      if (pattern === 'dots') {
        ctx.beginPath(); ctx.arc(px, py, 1.25, 0, TAU); ctx.fill();
      } else if (pattern === 'stripe') {
        ctx.beginPath(); ctx.moveTo(px - 2, py + 2); ctx.lineTo(px + 2, py - 2); ctx.stroke();
      } else if (pattern === 'checker') {
        if ((Math.floor(px / step) + Math.floor(py / step)) % 2 === 0) ctx.fillRect(px, py, step * 0.5, step * 0.5);
      } else if (pattern === 'star') {
        starPath(ctx, px, py, 1.5, 0.34); ctx.fill();
      } else if (pattern === 'heart') {
        heartPath(ctx, px, py, 1.5); ctx.fill();
      } else if (pattern === 'spiral') {
        ctx.beginPath();
        for (let i = 0; i <= 12; i++) {
          const t = i / 12, a2 = t * TAU * 1.6, r = t * 2.1;
          const sx = px + Math.cos(a2) * r, sy = py + Math.sin(a2) * r;
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      } else if (pattern === 'cloud') {
        ctx.beginPath(); ctx.arc(px - 1.2, py + 0.4, 1.4, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(px + 0.1, py - 0.5, 1.8, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(px + 1.3, py + 0.4, 1.3, 0, TAU); ctx.fill();
      }
    }
  }
  if (pattern === 'tiger') {
    // 横向虎纹
    for (let y = 6; y < 100; y += 9) {
      ctx.beginPath();
      ctx.moveTo(-4, y);
      ctx.quadraticCurveTo(20, y + 2.4, 40, y);
      ctx.quadraticCurveTo(66, y - 2.4, 104, y);
      ctx.lineWidth = 1.8 * scale;
      ctx.stroke();
    }
  }
  if (pattern === 'cow') {
    // 奶牛斑：几块大一点的不规则色块
    const spots = [[16, 16, 12, 9], [62, 30, 15, 11], [30, 66, 17, 12], [80, 74, 12, 10]];
    for (const [px, py, rx, ry] of spots) {
      ctx.beginPath();
      ctx.ellipse(px * scale + (1 - scale) * 50, py * scale + (1 - scale) * 50, rx * scale, ry * scale, 0.4, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/* 特效（可单独开关） */
export const ACCESSORY_STYLES = [
  { id: 'bow',     names: names('蝴蝶结', '蝴蝶結', 'Bow') },
  { id: 'flower',  names: names('小花', '小花', 'Flower') },
  { id: 'star',    names: names('星星夹', '星星夾', 'Star Pin') , cat: 'happy' },
  { id: 'bandaid', names: names('创可贴', '創可貼', 'Bandaid') },
  { id: 'drop',    names: names('小水滴', '小水滴', 'Dew Drop') },
  { id: 'sprout',  names: names('小芽', '小芽', 'Sprout') },
  { id: 'cherry',  names: names('小樱桃', '小櫻桃', 'Cherry') },
  { id: 'bell',    names: names('小铃铛', '小鈴鐺', 'Bell') },
  { id: 'ribbon',  names: names('细缎带', '細緞帶', 'Ribbon') },
  { id: 'cloud',   names: names('小云朵', '小雲朵', 'Cloud') },
  { id: 'eyepatch', names: names('眼罩', '眼罩', 'Eyepatch') },
  { id: 'gauze',    names: names('敷料垫', '敷料墊', 'Gauze Pad') },
  { id: 'medpatch', names: names('医用眼罩', '醫用眼罩', 'Medical Patch') },
];

export const PATTERN_STYLES = [
  { id: 'none',    names: names('无花纹', '無花紋', 'None') },
  { id: 'dots',    names: names('圆点', '圓點', 'Dots') },
  { id: 'stripe',  names: names('斜条纹', '斜條紋', 'Stripes') },
  { id: 'checker', names: names('小格子', '小格子', 'Checker') },
  { id: 'star',    names: names('小星星', '小星星', 'Stars') },
  { id: 'heart',   names: names('小爱心', '小愛心', 'Hearts') },
  { id: 'spiral',  names: names('螺旋', '螺旋', 'Spiral') },
  { id: 'cloud',   names: names('云朵', '雲朵', 'Cloud') },
  { id: 'tiger',   names: names('虎纹', '虎紋', 'Tiger') },
  { id: 'cow',     names: names('奶牛斑', '奶牛斑', 'Cow spots') },
];

export const EXTRA_STYLES = [
  { id: 'anger',    names: names('怒气', '怒氣', 'Anger') },
  { id: 'sweat',    names: names('汗滴', '汗滴', 'Sweat') },
  { id: 'tears',    names: names('眼泪', '眼淚', 'Tears') },
  { id: 'sparkles', names: names('闪光', '閃光', 'Sparkles') },
  { id: 'hearts',   names: names('爱心', '愛心', 'Hearts') },
  { id: 'zzz',      names: names('困倦 Zzz', '睏倦 Zzz', 'Zzz') },
  { id: 'question', names: names('问号', '問號', 'Question') },
  { id: 'flush',    names: names('红晕', '紅暈', 'Flush') },
  { id: 'notes',    names: names('音符', '音符', 'Notes') },
  { id: 'dizzy',    names: names('晕圈', '暈圈', 'Dizzy') , cat: 'fun' },
  { id: 'exclaim',  names: names('感叹号', '驚嘆號', 'Exclaim') },
  { id: 'dots3',    names: names('省略号', '省略號', 'Ellipsis') },
  { id: 'blushy',   names: names('小斜线红晕', '小斜線紅暈', 'Blush lines') },
  { id: 'steam',    names: names('冒气', '冒氣', 'Steam') },
  { id: 'shine',    names: names('爆闪', '爆閃', 'Shine') },
];

/* =========================================================
 * 表情预设
 * ========================================================= */
export const EXPRESSION_CATEGORIES = [
  { id: 'basic',   names: names('基础', '基礎', 'Basic') },
  { id: 'happy',   names: names('开心', '開心', 'Happy') , cat: 'happy' },
  { id: 'sad',     names: names('难过', '難過', 'Sad') , cat: 'sad' },
  { id: 'angry',   names: names('生气', '生氣', 'Angry') , cat: 'angry' },
  { id: 'love',    names: names('心动', '心動', 'Love') , cat: 'love' },
  { id: 'shock',   names: names('惊讶', '驚訝', 'Shock') , cat: 'shock' },
  { id: 'fun',     names: names('搞怪', '搞怪', 'Fun') },
];

export const EXPRESSION_PRESETS = [
  { id: 'smile',      names: names('微笑', '微笑', 'Smile'),          eyes: 'soft',      mouth: 'w',          brows: 'none',   blush: 0.62, extras: [] , cat: 'basic' },
  { id: 'happy',      names: names('开心', '開心', 'Happy'),          eyes: 'arc',       mouth: 'open',       brows: 'none',   blush: 0.70, extras: ['sparkles'] , cat: 'happy' },
  { id: 'laugh',      names: names('大笑', '大笑', 'Laugh'),          eyes: 'arcStar',   mouth: 'openTongue', brows: 'raised', blush: 0.82, extras: ['sparkles'] , cat: 'happy' },
  { id: 'wink',       names: names('眨眼', '眨眼', 'Wink'),           eyes: 'blade',     mouth: 'w',          brows: 'soft',   blush: 0.72, extras: ['sparkles'] , cat: 'fun' },
  { id: 'shy',        names: names('害羞', '害羞', 'Shy'),            eyes: 'half',      mouth: 'w',          brows: 'soft',   blush: 1.00, extras: ['sweat', 'flush'] , cat: 'love' },
  { id: 'sad',        names: names('难过', '難過', 'Sad'),            eyes: 'sadInk',    mouth: 'w',          brows: 'sadOne', blush: 0.72, extras: [] , cat: 'sad' },
  { id: 'cry',        names: names('大哭', '大哭', 'Cry'),            eyes: 'cryArc',    mouth: 'wavy',       brows: 'sad',    blush: 0.60, extras: ['tears'] , cat: 'sad' },
  { id: 'angry',      names: names('生气', '生氣', 'Angry'),          eyes: 'chevron',   mouth: 'caret',          brows: 'soft',   blush: 0.60, extras: ['anger'] , cat: 'angry' },
  { id: 'squeeze',    names: names('＞＜', '＞＜', 'Squeezed ＞＜'),   eyes: 'squeeze',   mouth: 'tinyO',      brows: 'soft',   blush: 0.74, extras: ['sweat'] , cat: 'fun' },
  { id: 'puff',       names: names('鼓腮', '鼓腮', 'Puffed'),          eyes: 'soft',      mouth: 'puff',       brows: 'soft',   blush: 0.80, extras: ['sweat'] , cat: 'fun' },
  { id: 'surprised',  names: names('惊讶', '驚訝', 'Surprised'),      eyes: 'wide',      mouth: 'caret',      brows: 'raised', blush: 0.30, extras: [] , cat: 'shock' },
  { id: 'scared',     names: names('害怕', '害怕', 'Scared'),         eyes: 'wide',      mouth: 'caret',      brows: 'sadOne', blush: 0.40, extras: ['sweat', 'tears'] , cat: 'shock' },
  { id: 'sleepy',     names: names('困倦', '睏倦', 'Sleepy'),         eyes: 'sleepArc',  mouth: 'o',          brows: 'none',   blush: 0.32, extras: ['zzz'] , cat: 'basic' },
  { id: 'love',       names: names('心动', '心動', 'In Love'),        eyes: 'heart',     mouth: 'openTongue', brows: 'soft',   blush: 0.96, extras: ['hearts', 'flush', 'sparkles'] , cat: 'love' },
  { id: 'star',       names: names('星星眼', '星星眼', 'Starry'),     eyes: 'star',      mouth: 'openTongue', brows: 'raised', blush: 0.80, extras: ['sparkles', 'hearts'] , cat: 'happy' },
  { id: 'bubble',     names: names('气泡眼', '氣泡眼', 'Bubbly'),      eyes: 'bubble',    mouth: 'open',       brows: 'soft',   blush: 0.6,  extras: ['sparkles'] , cat: 'happy' },
  { id: 'smug',       names: names('得意', '得意', 'Smug'),           eyes: 'half',      mouth: 'smirk',      brows: 'soft',   blush: 0.50, extras: ['notes'] , cat: 'fun' },
  { id: 'blank',      names: names('发呆', '發呆', 'Blank'),          eyes: 'dot',       mouth: 'flat',       brows: 'none',   blush: 0.18, extras: [] , cat: 'basic' },
  { id: 'curious',    names: names('疑惑', '疑惑', 'Curious'),        eyes: 'up',        mouth: 'w',          brows: 'soft',   blush: 0.28, extras: ['question'] , cat: 'basic' },
  { id: 'blep',       names: names('吐舌', '吐舌', 'Blep'),           eyes: 'arcStar',   mouth: 'blep',       brows: 'none',   blush: 0.72, extras: [] , cat: 'fun' },
  { id: 'gentle',     names: names('温柔', '溫柔', 'Gentle'),         eyes: 'half',      mouth: 'smile',      brows: 'soft',   blush: 0.54, extras: [] , cat: 'love' },
  { id: 'dizzy',      names: names('晕乎', '暈乎', 'Dizzy'),          eyes: 'swirl',     mouth: 'wavy',       brows: 'soft',   blush: 0.62, extras: ['sweat', 'dizzy'] , cat: 'fun' },
  { id: 'dejected',   names: names('丧丧', '喪喪', 'Dejected'),        eyes: 'droopy',    mouth: 'flat',       brows: 'sad',    blush: 0.24, extras: [] , cat: 'sad' },
  { id: 'flustered',  names: names('红温', '紅溫', 'Flustered'),      eyes: 'droopy',    mouth: 'caret',          brows: 'angry',  blush: 1.05, extras: ['anger', 'flush', 'sweat'] , cat: 'angry' },
  { id: 'temper',     names: names('炸毛', '炸毛', 'Tantrum'),        eyes: 'chevron',   mouth: 'caret',          brows: 'angry',  blush: 0.90, extras: ['anger', 'flush'] , cat: 'angry' },
  { id: 'tongue',     names: names('俏皮吐舌', '俏皮吐舌', 'Cheeky'),   eyes: 'soft',      mouth: 'tongue',     brows: 'soft',   blush: 0.66, extras: [] , cat: 'fun' },
  { id: 'hetero',     names: names('异色瞳', '異色瞳', 'Odd Eyes'),    eyes: 'hetero',    mouth: 'smile',      brows: 'soft',   blush: 0.5,  extras: [] , cat: 'love' },
  { id: 'tehepero',   names: names('吐舌卖萌', '吐舌賣萌', 'Tehepero'), eyes: 'arcStar',   mouth: 'blep',       brows: 'soft',   blush: 0.80, extras: ['sweat'] , cat: 'fun' },
  { id: 'shock',      names: names('震惊', '震驚', 'Shock'),           eyes: 'wide',      mouth: 'bigO',       brows: 'raised', blush: 0.22, extras: ['sweat', 'sparkles'] , cat: 'shock' },
  { id: 'wronged',    names: names('委屈', '委屈', 'Wronged'),         eyes: 'sadInk',    mouth: 'caret',      brows: 'sadOne', blush: 0.70, extras: ['tears'] , cat: 'sad' },
  { id: 'proud',      names: names('得意洋洋', '得意洋洋', 'Proud'),    eyes: 'arc',       mouth: 'smirk',      brows: 'raised', blush: 0.62, extras: ['sparkles'] , cat: 'happy' },
  { id: 'awkward',    names: names('尴尬', '尷尬', 'Awkward'),         eyes: 'side',      mouth: 'wavy',       brows: 'soft',   blush: 0.58, extras: ['sweat'] , cat: 'fun' },
  { id: 'cross',      names: names('叉号眼', '叉號眼', 'Cross Eyes'),   eyes: 'x',         mouth: 'open',       brows: 'none',   blush: 0.40, extras: ['sparkles'] , cat: 'fun' },
  { id: 'dozing',     names: names('小憩', '小憩', 'Dozing'),          eyes: 'sleepArc',  mouth: 'caret',      brows: 'none',   blush: 0.36, extras: ['zzz'] , cat: 'basic' },
  { id: 'beg',        names: names('求求了', '求求了', 'Begging'),      eyes: 'teary',     mouth: 'tinyO',      brows: 'sad',    blush: 0.70, extras: ['tears', 'sweat'] , cat: 'sad' },
  { id: 'smugface',   names: names('坏笑', '壞笑', 'Sly'),             eyes: 'half',      mouth: 'smirk',      brows: 'angry',  blush: 0.55, extras: ['notes'] , cat: 'fun' },

  // 更多预设
  { id: 'beam',        names: names('超开心', '超開心', 'Beaming'),      eyes: 'arc',       mouth: 'open',       brows: 'raised', blush: 0.86, extras: ['sparkles', 'shine'] , cat: 'happy' },
  { id: 'grin',        names: names('咧嘴笑', '咧嘴笑', 'Grin'),         eyes: 'arcStar',   mouth: 'teeth',      brows: 'soft',   blush: 0.78, extras: ['sparkles'] , cat: 'happy' },
  { id: 'chuckle',     names: names('偷笑', '偷笑', 'Chuckle'),         eyes: 'arc',       mouth: 'smile',      brows: 'soft',   blush: 0.70, extras: ['notes'] , cat: 'happy' },
  { id: 'meow',        names: names('喵', '喵', 'Meow'),               eyes: 'sparkle',   mouth: 'w',          brows: 'soft',   blush: 0.72, extras: [] , cat: 'basic' },
  { id: 'blink',       names: names('一眨眼', '一眨眼', 'Blink'),       eyes: 'wink',      mouth: 'smile',      brows: 'soft',   blush: 0.66, extras: ['sparkles'] , cat: 'fun' },
  { id: 'sulk',        names: names('闹别扭', '鬧彆扭', 'Sulk'),        eyes: 'droopy',    mouth: 'caret',          brows: 'angry',  blush: 0.52, extras: ['steam'] , cat: 'angry' },
  { id: 'rage',        names: names('暴怒', '暴怒', 'Rage'),            eyes: 'chevron',   mouth: 'caret',      brows: 'angry',  blush: 0.95, extras: ['anger', 'steam'] , cat: 'angry' },
  { id: 'melt',        names: names('融化', '融化', 'Melting'),         eyes: 'droopy',    mouth: 'wavy',       brows: 'soft',   blush: 0.66, extras: ['sweat', 'tears'] , cat: 'sad' },
  { id: 'sob',         names: names('抽泣', '抽泣', 'Sobbing'),         eyes: 'cryArc',    mouth: 'tinyO',      brows: 'sad',    blush: 0.66, extras: ['tears', 'dots3'] , cat: 'sad' },
  { id: 'smitten',     names: names('迷糊', '迷糊', 'Smitten'),         eyes: 'bubble',    mouth: 'tinyO',      brows: 'soft',   blush: 1.00, extras: ['hearts', 'flush'] , cat: 'love' },
  { id: 'dumbfounded', names: names('傻眼', '傻眼', 'Dumbfounded'),     eyes: 'dot',       mouth: 'o',          brows: 'raised', blush: 0.26, extras: ['exclaim'] , cat: 'shock' },
  { id: 'gasp',        names: names('倒吸一口气', '倒吸一口氣', 'Gasp'),  eyes: 'wide',      mouth: 'bigO',       brows: 'raised', blush: 0.30, extras: ['exclaim', 'sweat'] , cat: 'shock' },
  { id: 'panic',       names: names('慌张', '慌張', 'Panic'),            eyes: 'swirl',     mouth: 'wavy',       brows: 'sad',    blush: 0.44, extras: ['sweat', 'dizzy', 'steam'] , cat: 'shock' },
  { id: 'tease',       names: names('调戏', '調戲', 'Tease'),            eyes: 'side',      mouth: 'tongue',     brows: 'soft',   blush: 0.76, extras: ['notes'] , cat: 'fun' },
  { id: 'yawn',        names: names('打哈欠', '打哈欠', 'Yawn'),          eyes: 'sleepArc',  mouth: 'bigO',       brows: 'none',   blush: 0.34, extras: ['zzz'] , cat: 'basic' },
  { id: 'oops',        names: names('糟糕', '糟糕', 'Oops'),            eyes: 'wide',      mouth: 'o',          brows: 'soft',   blush: 0.48, extras: ['sweat', 'exclaim'] , cat: 'shock' },
  { id: 'smirkpro',    names: names('意味深长', '意味深長', 'Smug Pro'), eyes: 'half',      mouth: 'smirk',      brows: 'raised', blush: 0.52, extras: ['dots3'] , cat: 'fun' },
];

export function getPreset(id) {
  return EXPRESSION_PRESETS.find(p => p.id === id) || EXPRESSION_PRESETS[0];
}

/* =========================================================
 * 对外主入口
 * ========================================================= */

/**
 * 预设自带的特效怎么摆。
 *
 * 【第 58 轮 · 为什么整体重排】
 *   实测「画布坐标 → 身体」的对应：**画布 y=16 是果冻头顶、y=78 是盘口**，
 *   眼睛在 y≈49.3、左右各 20.4，腮红在 y≈63、左右各 31.2。
 *   旧表把 anger / zzz / question / hearts 放在画布 y≈13~23 —— 那是头顶之上，
 *   那里根本没有身体，贴片上没有面片可落脚：3D 里要么完全消失、
 *   要么被摊在圆顶上拉成一根长条、几笔糊在一起（用户说的「都重叠了」）。
 *   另外 notes 与 steam 共用同一个坐标，同时带这两个特效的预设必然叠在一起。
 *
 *   现在改成**上半圈一条弧 + 下巴一排**，13 个特效各占一个互不重复的槽位。
 *
 *   为什么不是简单画一个椭圆环：腮红（含红晕特效）占据 dx∈[−33,−17]∪[17,33]、
 *   y∈[59,66] 这一条横带，椭圆环正好从带子中间穿过去 ——
 *   实测 love 预设里那颗闪星就压在腮红光晕上，看着像脏了一块。
 *   所以改成：
 *     · 上半圈弧（y ≤ 55，整条都在腮红带之上）：惊叹号 / Z / 眩晕 / 怒气 / 问号 /
 *       泪 / 汗 / 闪星 / 高光 共 9 个；
 *     · 下巴一排（y ≥ 68，整条都在腮红带之下）：蒸汽 / 爱心 / 音符 / 省略号 共 4 个。
 *   两条带子与腮红带首尾都不重叠，横向相邻的槽位也隔开 ≥12 单位，
 *   1.08 倍放大后任意两个图标都碰不到一起。
 *   ★ 数值直接按槽位排好，改单个值前先确认它不会滑进腮红带、也不会和邻居相撞。
 */
function presetFxLayoutLocal(extras) {
  // [画布 x 偏移, 画布 y 偏移]，原点 = 表情中心 (50, 49.3)
  //
  // 【第 69 轮 · 按「身体可达区域」重排】
  //   实测（__diag_reach.html）把 resampleDecalToWrap 的映射反过来跑，
  //   果冻表面在表情画布上只占 y∈[15,79]：
  //     y=16 → 只剩 x 33..66（顶部收窄）
  //     y=24 → 17..82    y=28 → 12..87    y=32 → 8..91
  //     y≥44 → 全部 0..99
  //   y<15 与 y>79 没有任何面片，特效画在那里 3D 里直接消失。
  //   旧表把 steam / hearts / notes / dots3 放在 y≈68~71 —— 落进下巴以下的白色下腹，
  //   看着像贴在下半身而不是脸周围；用户说「摆放位置不妥当」就是这条。
  //
  //   排位规则（三条必须同时满足）：
  //     ① 全部落在 y∈[26,73]、且 |x-50| ≤ 该行的可达半宽（自动避开头顶切角）；
  //     ② 避开眼睛框 y∈[41,58] x∈[22,78]、腮红带 y∈[59,67] x∈[10,40]∪[60,90]；
  //     ③ 任意两个槽位横向间距 ≥14、纵向错开 ≥10，1.08 倍放大后也不相撞。
  //   ★ 这份表与 main.js 的 presetFxLayout 必须逐项一致。
  // 【第 70 轮 · 自动避让】同侧两个图标挤一起会糊住，见下面 placed 循环。
  const FX_POS = {
    // ---- 右上偏内（Zzz 另有缩放/旋转，见 FX_EXTRA）----
    exclaim:  [21, -21],     // 右
    zzz:      [12, -13],     // 右
    // ---- 左上 ----
    dizzy:    [-26, -18],    // 左
    // ---- 右太阳穴 / 左太阳穴 ----
    question: [33, -11],     // 右
    anger:    [-33, -11],    // 左
    // ---- 右脸外侧 / 左脸外侧 ----
    sweat:    [38, -1],      // 右
    tears:    [-38, -1],     // 左
    // ---- 右脸偏上 ----
    shine:    [28, -19],     // 右
    // ---- 左脸偏下 ----
    sparkles: [-34, 7],      // 左
    // ---- 右 / 左 ----
    steam:    [26, -16],     // 右
    dots3:    [-26, -13],    // 左
    // ---- 左 / 右 ----
    hearts:   [-24, -15],    // 左
    notes:    [24, -15],     // 右
  };
  const FX_EXTRA = { zzz: { scale: 0.72, rot: -16 } };
  const placed = [];
  return extras.map((sid, k) => {
    const band = sid === 'flush' || sid === 'blushy';
    const ex = FX_EXTRA[sid];
    let x = 0, y = 0;
    if (!band) {
      const spot = FX_POS[sid] || [0, 22];
      x = spot[0]; y = spot[1];
      // 与 main.js 的 presetFxLayout 保持同一套自动避让
      let guard = 0;
      while (guard++ < 8) {
        const near = placed.find(p2 => Math.hypot(p2.x - x, p2.y - y) < 13);
        if (!near) break;
        const flipped = -x;
        if (flipped !== x && Math.abs(flipped) <= 34
            && !placed.some(p2 => Math.hypot(p2.x - flipped, p2.y - y) < 13)) {
          x = flipped;
        } else {
          y -= 8;
        }
      }
      placed.push({ x, y });
    }
    return {
      sid, on: true, centered: true,
      x, y,
      scale: ex ? ex.scale : 1,
      rot: ex ? ex.rot : 0,
    };
  });
}

/**
 * 把表情绘制到画布上（正方形画布，内容自动清空）。
 * @param {HTMLCanvasElement} canvas
 * @param {object} state 表情参数
 * @param {object} opts { blink: 0~1 }
 */
export function renderFace(canvas, state = {}, opts = {}) {
  const size = Math.min(canvas.width, canvas.height);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (size <= 0) return canvas;

  const k = size / 100;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 1;

  const preset = getPreset(state.presetId);
  const eyeStyle = state.eyeStyle || preset.eyes;
  const mouthStyle = state.mouthStyle || preset.mouth;
  const browStyle = state.browStyle || preset.brows;
  const blushAmount = clamp((preset.blush || 0) * (state.blushScale == null ? 1 : state.blushScale), 0, 1.6);
  const blink = clamp(opts.blink || 0, 0, 1);
  // 没显式传 extras 时（比如外部单独调用 renderFace），按预设自带的特效摆位，
  // 用和主程序一样的固定插槽，避免所有图标叠在正中。
  const extras = Array.isArray(state.extras)
    ? state.extras
    : presetFxLayoutLocal(preset.extras || []);

  const seedBase = `${state.presetId}|${eyeStyle}|${mouthStyle}|${browStyle}`;
  const rngL = makeRng(hashStr(seedBase + '|eyeL'));
  const rngR = makeRng(hashStr(seedBase + '|eyeR'));
  const rngMouth = makeRng(hashStr(seedBase + '|mouth'));
  const rngBrow = makeRng(hashStr(seedBase + '|brow'));
  const rngBlush = makeRng(hashStr(seedBase + '|blush'));
  const rngDeco = makeRng(hashStr(seedBase + '|deco'));

  const o = {
    ink: state.lineColor || DEFAULT_FACE_STATE.lineColor,
    eye: state.eyeColor || state.lineColor || DEFAULT_FACE_STATE.eyeColor,
    highlight: state.highlightColor || DEFAULT_FACE_STATE.highlightColor,
    hlStyle: state.highlightStyle || 'eight',
    lash: state.lashStyle || 'none',
    patternColor: state.patternColor || '#FFFFFF',
    patternAlpha: state.patternAlpha == null ? 0.16 : state.patternAlpha,
    patternScale: state.patternScale == null ? 1 : state.patternScale,
    accX: state.accX || 0,
    accY: state.accY || 0,
    accScale: state.accScale == null ? 1 : state.accScale,
    fxX: state.fxX || 0,
    fxY: state.fxY || 0,
    fxScale: state.fxScale == null ? 1 : state.fxScale,
    hlOn: state.highlightOn == null ? DEFAULT_FACE_STATE.highlightOn : Boolean(state.highlightOn),
    hlScale: state.highlightScale == null ? DEFAULT_FACE_STATE.highlightScale : state.highlightScale,
    heteroR: state.heteroRight || DEFAULT_FACE_STATE.heteroRight,
    heteroOn: state.heteroOn == null ? DEFAULT_FACE_STATE.heteroOn : Boolean(state.heteroOn),
    tongue: state.tongueColor || DEFAULT_FACE_STATE.tongueColor,
    mouth: state.mouthColor || DEFAULT_FACE_STATE.mouthColor,
    blush: state.blushColor || DEFAULT_FACE_STATE.blushColor,
    tear: state.tearColor || DEFAULT_FACE_STATE.tearColor,
    anger: state.angerColor || DEFAULT_FACE_STATE.angerColor,
    glasses: state.glassesColor || DEFAULT_FACE_STATE.glassesColor,
    glassesStyle: state.glassesStyle || DEFAULT_FACE_STATE.glassesStyle,
    blushStyle: state.blushStyle || DEFAULT_FACE_STATE.blushStyle,
    blushSize: state.blushSize == null ? 1 : state.blushSize,
    rx: L.eyeRX,
    ry: L.eyeRY,
    rndL: rngL,
    rndR: rngR,
    rndMouth: rngMouth,
  };

  // opts.layer：
  //   'face'  = 只画五官本身（眼睛 / 眉毛 / 嘴 / 眼镜）
  //   'band'  = 只画带状特效（红晕 / 小斜线红晕）—— 必须画在五官**之下**
  //   'blush' = 只画腮红 —— 必须画在装饰**之上**、五官之下
  //   'deco'  = 只画「小配饰 + 特效 + 花纹」这层贴上去的东西 —— 必须画在五官**之上**
  //   'all'   = 全部按从下到上的视觉顺序叠一张（缩略图用）
  //
  // 【第 71 轮 · 为什么拆成四层】
  //   用户明确要求两件互相矛盾的事：
  //     ① 眼罩 / 创可贴 / 汗滴这类「贴上去的东西」要盖住五官；
  //     ② 红晕这类「皮肤的颜色」要被五官盖住，而且道具和特效都不能盖住腮红。
  //   单一贴图做不到 —— 谁在上谁在下由渲染顺序决定，不是由画在哪一层决定。
  //   所以拆成三张独立贴图 + 三个渲染顺序：
  //     红晕(9) → 五官(10) → 装饰(11) → 腮红(12)
  //   腮红排在装饰之上，是因为它是皮肤本身的红，不该被一块贴纸盖住。
  const layer = opts.layer || 'all';

  if (layer === 'band' || layer === 'all') {
    // 红晕画的是「脸上的血色」，属于皮肤颜色，不含任何五官
    drawExtras(ctx, o, extras, rngDeco, 'only');
  }

  if (layer === 'blush' || layer === 'all') {
    drawBlush(ctx, o, blushAmount, rngBlush);
  }

  if (layer === 'face' || layer === 'all') {
    if (opts.patternInFace !== false) drawJellyPattern(ctx, o, state.patternStyle || 'none');
    drawEyes(ctx, o, eyeStyle, blink, rngL, rngR);
    drawBrows(ctx, o, browStyle, rngBrow);
    drawMouth(ctx, o, mouthStyle);
    const glassesOn = state.glassesStyle ? true : Boolean(state.glasses);
    if (glassesOn) drawGlasses(ctx, o, rngDeco);
  }

  if (layer === 'deco' || layer === 'all') {
    if (layer === 'deco' && opts.patternInDeco !== false) drawJellyPattern(ctx, o, state.patternStyle || 'none');
    drawDecoLayer(ctx, o, extras, state.accessories, rngDeco, 'skip');
  }

  return canvas;
}

/* =========================================================
 * 独立装饰层
 *   只画「特效 + 小配饰」，和表情本体分开，
 *   这样应用到 3D 时可以单独贴到果冻正面 / 背面，
 *   而耳朵永远只用表情本体那层（不受装饰影响）。
 * ========================================================= */

/** 在给定 2D 上下文里绘制整块装饰层（坐标都用 100 单位的表情空间） */
export function drawDecoLayer(ctx, o, extras, accessories, rnd, bandMode = 'all') {
  const rng = rnd || makeRng(hashStr('deco-layer'));
  ctx.save();
  drawExtras(ctx, o, extras, rng, bandMode);
  // 配饰（眼罩 / 创可贴 / 敷料贴）永远属于「贴上去的东西」，
  // 只在 skip 那一层画。画到 only 那层就会被五官盖住 ——
  // 用户看到的「眼罩上透出眼睛」正是这么来的。
  if (bandMode !== 'only') drawAccessories(ctx, o, accessories, rng);
  ctx.restore();
}

/** 装饰层是否需要绘制（避免空层白白上传纹理） */
export function hasDecoItems(side) {
  return Boolean(side && side.decor && side.decor.length);
}

/** 语言取词小工具 */
export function localized(namesObj, lang) {
  if (!namesObj) return '';
  return namesObj[lang] || namesObj['zh-CN'] || namesObj.en || '';
}
