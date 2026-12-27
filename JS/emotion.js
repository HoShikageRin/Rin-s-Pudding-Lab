/* =========================================================
 * emotion.js — 粉笔手绘风萌系表情贴图生成器
 * ---------------------------------------------------------
 * 全部表情在运行时用 Canvas 2D 实时绘制，输出透明底贴图，
 * 不依赖 old_assets/emotion/ 目录里的预制 PNG。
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
  // 以下数值直接量自手绘稿 old_assets/emotion/*.png（480×480 画布换算成 100 单位网格）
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
  followEyes: false,
  pupilScale: 1,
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
  glassesStyle: null,        // null 或 GLASSES_STYLES 中的款式 ID
  blushStyle: 'soft',        // soft | lines | dots | heart | none
  blushScale: 1.0,
  glasses: false,
  // 惊讶眼环眼样式（可选开关）：开启后 wide / wideAngry / wideSad 改用
  // old_assets/emotion/surprised.png 那种「粗墨环 + 白心」的手绘圆环眼。
  wideRing: false,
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
  withReliefTag(.94, false, () => ctx.fill());
  ctx.globalAlpha = Math.min(1, alpha * 0.9);
  withReliefTag(.94, false, () => dot(ctx, x - r * 0.3, y + r * 0.06, r * 0.26, '#ffffff'));
  ctx.globalAlpha = 1;
}

/* =========================================================
 * 眼型
 * ========================================================= */
export const EYE_STYLES = [
  { id: 'soft',     names: names('水润大眼', '水潤大眼', 'Dewy') },
  { id: 'orbitInk', names: names('星环手帐', '星環手帳', 'Orbit Sketch'), cat: 'fun' },
  { id: 'moonInk', names: names('月牙流星', '月牙流星', 'Moon & Meteor'), cat: 'fun' },
  { id: 'loveInk', names: names('心愿星信', '心願星信', 'Starry Letter'), cat: 'love' },
  { id: 'nightInk', names: names('星座夜航', '星座夜航', 'Constellation'), cat: 'fun' },
  { id: 'sunInk', names: names('晴云日记', '晴雲日記', 'Sunny Skies'), cat: 'fun' },
  { id: 'pawInk', names: names('猫爪小鱼', '貓爪小魚', 'Paw & Fish'), cat: 'fun' },
  { id: 'bloomInk', names: names('花间小蝶', '花間小蝶', 'Flower & Butterfly'), cat: 'love' },
  { id: 'cherryInk', names: names('樱桃绒结', '櫻桃絨結', 'Cherries & Bow'), cat: 'love' },
  { id: 'musicInk', names: names('耳机小调', '耳機小調', 'Headphones & Notes'), cat: 'fun' },
  { id: 'rainInk', names: names('雨伞水滴', '雨傘水滴', 'Umbrella & Drops'), cat: 'fun' },
  { id: 'pupInk', names: names('汪汪饼干', '汪汪餅乾', 'Puppy & Bone'), cat: 'fun' },
  { id: 'beeInk', names: names('蜂蜜罐罐', '蜂蜜罐罐', 'Bee & Honey'), cat: 'fun' },
  { id: 'sailInk', names: names('鲸鱼小船', '鯨魚小船', 'Whale & Boat'), cat: 'fun' },
  { id: 'candyInk', names: names('糖果旋旋', '糖果旋旋', 'Candy & Lollipop'), cat: 'fun' },
  { id: 'bunnyInk', names: names('兔兔萝卜', '兔兔蘿蔔', 'Bunny & Carrot'), cat: 'love' },
  { id: 'keyInk', names: names('心锁密钥', '心鎖密鑰', 'Heart & Key'), cat: 'love' },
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
  { id: 'wideCry',  names: names('惊讶哭泣眼', '驚訝哭泣眼', 'Shocked Crying') },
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
  { id: 'ring',     names: names('圆环眼', '圓環眼', 'Ring') },
  { id: 'flat',     names: names('一字眼', '一字眼', 'Flat Line') },
  { id: 'slash',    names: names('斜线眼', '斜線眼', 'Slash') },
  { id: 'blank',    names: names('呆滞眼', '呆滯眼', 'Blank Stare') },
  { id: 'peachRound', names: names('圆圆大眼', '圓圓大眼', 'Round Wide Eyes') },
  { id: 'diamond', names: names('圆角方瞳', '圓角方瞳', 'Rounded Square Eyes') },
  { id: 'jelly', names: names('糯糯眼', '糯糯眼', 'Mochi Eyes') },
  { id: 'comet', names: names('弯弯豆眼', '彎彎豆眼', 'Curved Bean Eyes') },
  { id: 'daisyEye', names: names('小雏菊瞳', '小雛菊瞳', 'Daisy Eyes'), cat: 'happy' },
  { id: 'kittyEye', names: names('猫耳瞳', '貓耳瞳', 'Kitty Ears'), cat: 'fun' },
  { id: 'dewEye', names: names('晨露眼', '晨露眼', 'Morning Dew'), cat: 'sad' },
  { id: 'flutterEye', names: names('蝶翼眼', '蝶翼眼', 'Butterfly Wings'), cat: 'love' },
  { id: 'shellEye', names: names('扇贝眼', '扇貝眼', 'Scallop Eyes'), cat: 'shock' },
  { id: 'custardEye', names: names('焦糖布丁眼', '焦糖布丁眼', 'Caramel Custard'), cat: 'happy' },
  { id: 'mistLid', names: names('泪珠垂眸','淚珠垂眸','Misty Lids'), cat: 'sad' },
  { id: 'braveArc', names: names('含泪弯弯','含淚彎彎','Brave Smile'), cat: 'sad' },
  { id: 'scrunch', names: names('用力皱皱','用力皺皺','Scrunched'), cat: 'fun' },
  { id: 'poolEye', names: names('盈泪圆瞳','盈淚圓瞳','Pooling Tears'), cat: 'sad' },
  { id: 'bearEye', names: names('熊耳眼', '熊耳眼', 'Bear Ears'), cat: 'fun' },
  { id: 'leafEye', names: names('新叶眼', '新葉眼', 'Fresh Leaves'), cat: 'basic' },
  { id: 'gemEye', names: names('切面宝石眼', '切面寶石眼', 'Faceted Gems'), cat: 'shock' },
  { id: 'tulipEye', names: names('郁金香眼', '鬱金香眼', 'Tulip Eyes'), cat: 'love' },
];

/** 自身就是闭合造型的眼型，不参与眨眼动画 */
export const CLOSED_EYES = new Set(['scrunch', 'braveArc', 'arc', 'arcStar', 'cryArc', 'sleepArc', 'x', 'chevron', 'squeeze', 'wink', 'blade', 'flat', 'slash']);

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
  { id: 'pair',    names: names('对角双点', '對角雙點', 'Diagonal pair') },
  { id: 'triple',  names: names('三点高光', '三點高光', 'Triple dots') },
  { id: 'diamond', names: names('菱形高光', '菱形高光', 'Diamond') },
  { id: 'twinkle', names: names('星群高光', '星群高光', 'Twinkle') },
  { id: 'plus',    names: names('加号高光', '加號高光', 'Plus') },
  { id: 'flower',  names: names('小花高光', '小花高光', 'Flower') },
  { id: 'window',  names: names('窗格高光', '窗格高光', 'Window') },
  { id: 'bar',     names: names('竖条高光', '豎條高光', 'Bar') },
  { id: 'wing',    names: names('羽翼高光', '羽翼高光', 'Wing') },
  { id: 'hearts',  names: names('双爱心高光', '雙愛心高光', 'Twin hearts') },
  { id: 'crescent2', names: names('双月牙高光', '雙月牙高光', 'Twin crescents') },
  { id: 'petal',   names: names('花瓣高光', '花瓣高光', 'Petal') },
  { id: 'paw',     names: names('猫爪高光', '貓爪高光', 'Paw print') },
  { id: 'crown',   names: names('皇冠高光', '皇冠高光', 'Crown') },
  { id: 'bolt',    names: names('闪电高光', '閃電高光', 'Lightning') },
  { id: 'note',    names: names('音符高光', '音符高光', 'Music note') },
  { id: 'ribbon',  names: names('蝴蝶结高光', '蝴蝶結高光', 'Bow') },
  { id: 'dewdrop', names: names('露珠高光', '露珠高光', 'Dewdrop') },
  { id: 'none',    names: names('无高光', '無高光', 'None') },
];

/** 按款式画高光 */
function drawHighlight(ctx, cx, cy, rx, ry, o) {
  if (!o.hlOn) return;
  const hs = o.hlScale == null ? 1 : o.hlScale;
  const col = holeColor(o);
  const style = o.hlStyle || 'eight';

  if (['paw', 'crown', 'bolt', 'note', 'ribbon', 'dewdrop'].includes(style)) {
    // 使用同一局部坐标系，让各部分随大小一起移动，避免小图案散开。
    const unit = Math.min(rx, ry) * hs;
    ctx.save();
    ctx.translate(cx - rx * .07, cy - ry * .10);
    ctx.scale(unit, unit);
    ctx.fillStyle = withAlpha(col, .98);
    ctx.beginPath();
    if (style === 'paw') {
      ctx.moveTo(-.34, .23);
      ctx.bezierCurveTo(-.34, .08, -.15, -.10, 0, -.10);
      ctx.bezierCurveTo(.15, -.10, .34, .08, .34, .23);
      ctx.bezierCurveTo(.34, .46, .12, .34, 0, .34);
      ctx.bezierCurveTo(-.12, .34, -.34, .46, -.34, .23);
      for (const x of [-.39, -.14, .14, .39]) {
        const y = Math.abs(x) > .2 ? -.14 : -.35;
        ctx.moveTo(x, y);
        ctx.ellipse(x, y, .108, .15, x, 0, TAU);
      }
    } else if (style === 'crown') {
      ctx.moveTo(-.38, .31); ctx.lineTo(-.53, -.32); ctx.lineTo(-.22, -.07);
      ctx.lineTo(0, -.48); ctx.lineTo(.22, -.07); ctx.lineTo(.53, -.32); ctx.lineTo(.38, .31);
    } else if (style === 'bolt') {
      ctx.moveTo(.05, -.58); ctx.lineTo(.38, -.58); ctx.lineTo(.10, -.10);
      ctx.lineTo(.42, -.10); ctx.lineTo(-.25, .59); ctx.lineTo(-.08, .09); ctx.lineTo(-.40, .09);
    } else if (style === 'note') {
      ctx.ellipse(-.15, .26, .26, .19, -.42, 0, TAU);
      ctx.moveTo(-.06, .26); ctx.lineTo(-.06, -.49); ctx.lineTo(.42, -.34);
      ctx.lineTo(.42, -.10); ctx.lineTo(.09, -.21); ctx.lineTo(.09, .26);
    } else if (style === 'ribbon') {
      for (const side of [-1, 1]) {
        ctx.moveTo(side * .09, 0);
        ctx.bezierCurveTo(side * .65, -.67, side * .65, .67, side * .09, 0);
      }
      ctx.moveTo(.14, 0); ctx.arc(0, 0, .14, 0, TAU);
    } else {
      ctx.moveTo(0, -.56);
      ctx.bezierCurveTo(-.05, -.33, -.37, -.06, -.37, .14);
      ctx.bezierCurveTo(-.37, .61, .37, .61, .37, .14);
      ctx.bezierCurveTo(.37, -.06, .05, -.33, 0, -.56);
      ctx.moveTo(.19, .17); ctx.arc(.08, .17, .11, 0, TAU);
    }
    ctx.fill();
    ctx.restore();
    return;
  }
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
    const g = ctx.createLinearGradient(cx, cy - ry * hs, cx, cy + ry * hs);
    g.addColorStop(0, withAlpha(col, 0.92));
    g.addColorStop(0.55, withAlpha(col, 0.42));
    g.addColorStop(1, withAlpha(col, 0.10));
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.82 * hs, ry * 0.84 * hs, 0, 0, TAU);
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
  if (style === 'pair') {
    pupilHole(ctx, cx - rx * 0.26, cy - ry * 0.34, rx * 0.28 * hs, ry * 0.22 * hs, col, 0.98);
    pupilHole(ctx, cx + rx * 0.24, cy + ry * 0.28, rx * 0.20 * hs, ry * 0.16 * hs, col, 0.92);
    return;
  }
  if (style === 'triple') {
    pupilHole(ctx, cx - rx * 0.30, cy - ry * 0.30, rx * 0.26 * hs, ry * 0.20 * hs, col, 0.98);
    pupilHole(ctx, cx + rx * 0.28, cy - ry * 0.10, rx * 0.16 * hs, ry * 0.13 * hs, col, 0.95);
    pupilHole(ctx, cx - rx * 0.05, cy + ry * 0.40, rx * 0.34 * hs, ry * 0.22 * hs, col, 0.95);
    return;
  }
  if (style === 'diamond') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.97);
    const dx = cx - rx * 0.06, dy = cy - ry * 0.30;
    const dw = rx * 0.40 * hs, dh = ry * 0.42 * hs;
    ctx.beginPath();
    ctx.moveTo(dx, dy - dh); ctx.lineTo(dx + dw, dy); ctx.lineTo(dx, dy + dh); ctx.lineTo(dx - dw, dy);
    ctx.closePath(); ctx.fill();
    const sx = cx + rx * 0.32, sy = cy + ry * 0.32;
    const sw = rx * 0.18 * hs, sh = ry * 0.20 * hs;
    ctx.beginPath();
    ctx.moveTo(sx, sy - sh); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx - sw, sy);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'twinkle') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.98);
    starPath(ctx, cx - rx * 0.22, cy - ry * 0.28, rx * 0.46 * hs, 0.22); ctx.fill();
    starPath(ctx, cx + rx * 0.30, cy + ry * 0.10, rx * 0.26 * hs, 0.22); ctx.fill();
    starPath(ctx, cx - rx * 0.10, cy + ry * 0.44, rx * 0.18 * hs, 0.22); ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'plus') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.98);
    const t = rx * 0.16 * hs;
    const px = cx - rx * 0.18, py = cy - ry * 0.24;
    ctx.fillRect(px - rx * 0.34 * hs, py - t / 2, rx * 0.68 * hs, t);
    ctx.fillRect(px - t / 2, py - ry * 0.34 * hs, t, ry * 0.68 * hs);
    ctx.beginPath();
    ctx.arc(cx + rx * 0.30, cy + ry * 0.34, rx * 0.14 * hs, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'flower') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.96);
    const fx = cx - rx * 0.12, fy = cy - ry * 0.22;
    const pr = rx * 0.22 * hs;
    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI / 2 + (i * TAU) / 5;
      ctx.beginPath();
      ctx.ellipse(fx + Math.cos(ang) * pr * 1.15, fy + Math.sin(ang) * pr * 1.15, pr * 0.78, pr * 0.62, ang, 0, TAU);
      ctx.fill();
    }
    ctx.beginPath(); ctx.arc(fx, fy, pr * 0.42, 0, TAU); ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'window') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.95);
    ctx.translate(cx - rx * 0.10, cy - ry * 0.18);
    ctx.rotate(-0.32);
    ctx.fillRect(-rx * 0.52 * hs, -ry * 0.46 * hs, rx * 0.34 * hs, ry * 0.80 * hs);
    ctx.fillRect(-rx * 0.04 * hs, -ry * 0.36 * hs, rx * 0.26 * hs, ry * 0.66 * hs);
    ctx.restore();
    return;
  }
  if (style === 'bar') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.97);
    ctx.beginPath();
    ctx.roundRect(cx - rx * 0.44 * hs, cy - ry * 0.46 * hs, rx * 0.30 * hs, ry * 0.88 * hs, rx * 0.15 * hs);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + rx * 0.28, cy + ry * 0.30, rx * 0.18 * hs, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'wing') {
    ctx.save();
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.lineWidth = Math.max(0.4, rx * 0.14 * hs);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - rx * 0.22, cy - ry * 0.20, rx * 0.34 * hs, Math.PI * 0.95, Math.PI * 1.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + rx * 0.22, cy - ry * 0.20, rx * 0.34 * hs, Math.PI * 1.25, Math.PI * 2.05);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (style === 'hearts') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.97);
    heartPath(ctx, cx - rx * 0.22, cy - ry * 0.26, rx * 0.36 * hs); ctx.fill();
    heartPath(ctx, cx + rx * 0.28, cy + ry * 0.28, rx * 0.24 * hs); ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'crescent2') {
    ctx.save();
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.lineWidth = Math.max(0.4, rx * 0.15 * hs);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - rx * 0.10, cy - ry * 0.18, rx * 0.40 * hs, Math.PI * 1.10, Math.PI * 1.70);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + rx * 0.12, cy + ry * 0.32, rx * 0.34 * hs, Math.PI * 0.10, Math.PI * 0.70);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (style === 'petal') {
    ctx.save();
    ctx.fillStyle = withAlpha(col, 0.94);
    for (const [ox, oy, rot] of [[-0.24, -0.26, -0.6], [0.22, -0.20, 0.6], [-0.10, 0.32, 0.5], [0.30, 0.30, -0.4]]) {
      ctx.beginPath();
      ctx.ellipse(cx + rx * ox, cy + ry * oy, rx * 0.30 * hs, ry * 0.18 * hs, rot, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (style === 'none') return;

  // 默认 8 字：上小下大两个洞
  pupilHole(ctx, cx, cy - ry * 0.40, rx * 0.34 * hs, ry * 0.185 * hs, col, 0.98);
  pupilHole(ctx, cx - rx * 0.02, cy + ry * 0.42, rx * 0.53 * hs, ry * 0.245 * hs, col, 0.98);
}

/** 选择器里的单眼预览和实际表情共用墨眼与高光路径。 */
export function renderHighlightPreview(canvas, state) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  const scale = Math.min(canvas.width, canvas.height) / (2.2 * Math.max(L.eyeRX, L.eyeRY));
  ctx.scale(scale, scale);
  inkEye(ctx, {
    rx: L.eyeRX, ry: L.eyeRY, eye: state.eyeColor, highlight: state.highlightColor,
    hlOn: state.highlightOn, hlStyle: state.highlightStyle, hlScale: state.highlightScale,
  }, makeRng(83));
  ctx.restore();
}

// The current path is the fixed eye socket. Keep lids and tears stationary;
// move only the coloured part and its highlights inside the socket.
export function canFollowEyes(style) {
  return (!CLOSED_EYES.has(style) || style === 'wink') &&
    !['heart', 'wide', 'wideAngry', 'wideSad', 'wideCry', 'blank', 'ring', 'swirl'].includes(style);
}
function fillPupil(ctx, o, cx, cy, rx, ry) {
  if (o.followEyes) {
    ctx.save();
    ctx.fillStyle = '#fffdf7';
    ctx.strokeStyle = withAlpha(o.eye, .58);
    ctx.lineWidth = .46;
    withReliefTag(.64, false, () => ctx.fill());
    withReliefTag(.36, false, () => ctx.stroke());
    ctx.restore();
    ctx.clip();
    // Left eye is drawn in mirrored coordinates.
    const dx = (o.side === 'L' ? -1 : 1) * o.gazeX * rx * .29;
    const dy = o.gazeY * ry * .24;
    ctx.translate(cx + dx, cy + dy);
    ctx.scale(.86 * o.pupilScale, .91 * o.pupilScale);
    ctx.translate(-cx, -cy);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  }
  ctx.fill();
  ctx.clip();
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
  fillPupil(ctx, o, cx, cy, rx, ry);
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  if (opts.sketch) withReliefTag(.98, false, () => drawSketchPupil(ctx, o, rx, ry, opts.sketch));
  else drawHighlight(ctx, cx, cy + (opts.highlightY || 0), rx, ry * (opts.highlightHeight || 1), o);
  ctx.restore();
}

/* ---------------- 原创萌系追加绘制（共用既有眨眼 / 配色 / 图层） ---------------- */
function crescentPath(ctx, x, y, r) {
  ctx.moveTo(x + r * 0.5, y - r * 0.88);
  ctx.bezierCurveTo(x - r * 1.4, y - r, x - r * 1.4, y + r, x + r * 0.5, y + r * 0.88);
  ctx.bezierCurveTo(x - r * 0.38, y + r * 0.4, x - r * 0.38, y - r * 0.4, x + r * 0.5, y - r * 0.88);
  ctx.closePath();
}

function eyeKawaii(ctx, o, style) {
  const rx = o.rx, ry = o.ry;
  ctx.save();
  ctx.fillStyle = o.eye;
  ctx.beginPath();
  if (style === 'peachRound') {
    // A full, soft oval instead of a hollow crescent silhouette.
    ctx.moveTo(0, -ry * .94);
    ctx.bezierCurveTo(rx * 1.28, -ry * .94, rx * 1.22, ry * .85, 0, ry);
    ctx.bezierCurveTo(-rx * 1.22, ry * .85, -rx * 1.28, -ry * .94, 0, -ry * .94);
  } else if (style === 'diamond') {
    // A visibly squat rounded square, distinct from the tall round eyes.
    roundRectPath(ctx,-rx*1.1,-ry*.68,rx*2.2,ry*1.36,Math.min(rx,ry)*.47);
  } else if (style === 'jelly') {
    // Retain the original squat mochi silhouette: a broad dome and full,
    // shallow lower edge make the face look plump rather than wide-eyed.
    ctx.moveTo(-rx, ry * 0.5);
    ctx.bezierCurveTo(-rx * 1.05, -ry * 1.15, rx * 1.05, -ry * 1.15, rx, ry * 0.5);
    ctx.bezierCurveTo(rx * 0.5, ry * 0.95, -rx * 0.5, ry * 0.95, -rx, ry * 0.5);
  } else {
    // A plump kidney bean with tangent joins at both ends of the dip.
    ctx.moveTo(-rx, 0);
    ctx.bezierCurveTo(-rx,-ry*.55,-rx*.63,-ry*.82,-rx*.29,-ry*.82);
    ctx.bezierCurveTo(rx*.09,-ry*.82,rx*.12,-ry*.46,rx*.55,-ry*.46);
    ctx.bezierCurveTo(rx*.83,-ry*.46,rx*1.03,-ry*.26,rx*1.03,ry*.1);
    ctx.bezierCurveTo(rx*1.03,ry*.59,rx*.55,ry*.86,0,ry*.86);
    ctx.bezierCurveTo(-rx*.57,ry*.86,-rx,ry*.58,-rx,0);
  }
  ctx.closePath();
  fillPupil(ctx, o, 0, 0, rx, style === 'diamond' ? ry * .68 : ry);
  drawHighlight(ctx, 0, 0, rx * 0.8, ry * 0.8, o);
  ctx.restore();
}

function browKawaii(ctx, o, style, rnd) {
  const c = withAlpha(o.ink, 0.85);
  if (style === 'boltBrow') {
    iconStroke(ctx, () => {
      ctx.moveTo(-5, 1.7); ctx.lineTo(-0.4, -1.1); ctx.lineTo(0.4, 0.85); ctx.lineTo(5, -2.1);
    }, o.ink, 1.65, 0.9, 0.2);
  } else if (style === 'pearlBrow') {
    for (const [x, y, r] of [[-3.6, 0.6, 1.3], [0, -0.6, 1.05], [3, -0.3, 0.78]]) icingDot(ctx, x, y, r, r, c, 0, 0.2);
  } else if (style === 'curlBrow') {
    iconStroke(ctx, () => {
      ctx.moveTo(-5, 1.75); ctx.bezierCurveTo(-3, -2.5, 5.6, -3.5, 4.4, 0.45);
      ctx.bezierCurveTo(3.8, 2.45, 1.3, 1.7, 1.8, 0.28);
    }, o.ink, 1.26, 0.88, 0.2);
  } else if (style === 'wingBrow') {
    ctx.beginPath(); ctx.moveTo(-5.6, 1.4); ctx.quadraticCurveTo(-1.8, -2.4, 5.4, -2.8);
    ctx.lineTo(2.4, -0.5); ctx.lineTo(5.7, -0.7); ctx.quadraticCurveTo(2, 2.4, -5.6, 1.4);
    ctx.fillStyle = c; ctx.fill();
  } else if (style === 'beanBrow') {
    ctx.beginPath();
    ctx.moveTo(-3.4, 0.5);
    ctx.bezierCurveTo(-4.6, -2.4, 2.7, -3.3, 3.5, -0.8);
    ctx.bezierCurveTo(3.7, 0.9, -2.4, 1.5, -3.4, 0.5);
    ctx.fillStyle = c; ctx.fill();
  } else if (style === 'splitBrow') {
    chalkArc(ctx, quadPts({ x: -4.8, y: 0.8 }, { x: -2.8, y: -1.8 }, { x: -0.7, y: -1.1 }), 1.6, c, rnd);
    chalkArc(ctx, [{ x: 1.5, y: -0.7 }, { x: 4.1, y: 0.4 }], 1.2, c, rnd);
  } else {
    chalkArc(ctx, quadPts({ x: -4.4, y: 0.8 }, { x: -1.2, y: -2.4 }, { x: 3.9, y: -0.2 }), 1.25, c, rnd);
    chalkArc(ctx, quadPts({ x: 0.4, y: -0.7 }, { x: 1.1, y: -3.2 }, { x: 3.2, y: -3.0 }), 1.1, c, rnd);
  }
}

// One continuous lip: short upright corners, broad round lobes and a low,
// smooth centre. Keep the same path for clipping and the final lip stroke.
function catLip(ctx, width, top) {
  ctx.beginPath();
  ctx.moveTo(-width, top);
  ctx.bezierCurveTo(-width*1.06, top+1.35, -width*.86, top+1.68, -width*.59, top+1.60);
  ctx.bezierCurveTo(-width*.34, top+1.57, -width*.15, top+1.02, 0, top+1.02);
  ctx.bezierCurveTo(width*.15, top+1.02, width*.34, top+1.57, width*.59, top+1.60);
  ctx.bezierCurveTo(width*.86, top+1.68, width*1.06, top+1.35, width, top);
}

function drawCatMouth(ctx, o, style) {
  const bear = style === 'bearMuzzle', fox = style === 'foxSmile';
  const width = fox ? 3.65 : style === 'hamsterNibble' ? 3.35 : style === 'kittenMew' ? 2.74 : 3.0;
  const top = bear ? .04 : -.66;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  if (bear) {
    ctx.beginPath(); ctx.moveTo(0, -.82); ctx.lineTo(0, top+1.02);
    ctx.strokeStyle = o.mouth; ctx.lineWidth = .85; ctx.stroke();
  } else if (style !== 'w') {
    ctx.save();
    catLip(ctx, width, top);
    ctx.lineTo(width, 6); ctx.lineTo(-width, 6); ctx.closePath(); ctx.clip();
    if (style === 'wOpen' || style === 'kittenMew') {
      const small = style === 'kittenMew';
      const w = small ? 1.48 : 2.43, h = small ? 2.65 : 3.72;
      ctx.beginPath(); ctx.moveTo(-w, 0);
      ctx.bezierCurveTo(-w, h*.62, -w*.57, h, 0, h);
      ctx.bezierCurveTo(w*.57, h, w, h*.62, w, 0);
      ctx.closePath(); ctx.fillStyle = shade(o.mouth, -.43);
      withReliefTag(.06, false, () => ctx.fill());
      ctx.clip();
      if (!small) icingDot(ctx, 0, h, 1.93, 1.34, o.tongue, -.08, .38);
    } else if (style === 'puppyPant' || style === 'blep') {
      const puppy = style === 'puppyPant';
      if (!puppy) ctx.translate(.68, 0);
      const w = puppy ? 1.53 : .96, h = puppy ? 4.38 : 2.26;
      ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(w, 0);
      ctx.bezierCurveTo(w, h*.79, w*.88, h, 0, h);
      ctx.bezierCurveTo(-w*.88, h, -w, h*.79, -w, 0);
      ctx.fillStyle = o.tongue; withReliefTag(.85, false, () => ctx.fill());
      // The lip is the boldest stroke; keep the tongue edge and crease lighter.
      ctx.strokeStyle = shade(o.tongue, -.28); ctx.lineWidth = puppy ? .38 : .26;
      withReliefTag(.65, false, () => ctx.stroke());
      if (puppy) {
        ctx.beginPath(); ctx.moveTo(0, 1.43); ctx.quadraticCurveTo(.14, 2.16, -.03, 2.93);
        ctx.strokeStyle = withAlpha(shade(o.tongue, -.36), .62);
        ctx.lineWidth = .16; withReliefTag(.36, false, () => ctx.stroke());
      }
    } else {
      const h = fox ? 2.35 : style === 'lopBunnyMouth' ? 3.23 : 2.55;
      ctx.beginPath();
      if (fox) roundRectPath(ctx, 1.28, -.1, 1.32, h+.1, .65);
      else roundRectPath(ctx, -1.31, -.1, 2.62, h+.1, .64);
      ctx.fillStyle = '#fffaf6'; withReliefTag(.92, false, () => ctx.fill());
      // Enamel stands proud of the lip. Its rim slopes down; only the split is cut in.
      ctx.strokeStyle = fox ? withAlpha(o.mouth, .65) : shade(o.mouth, -.23);
      ctx.lineWidth = fox ? .29 : .36;
      withReliefTag(fox ? .2 : .48, false, () => ctx.stroke());
      if (!fox) {
        ctx.save(); ctx.clip();
        ctx.beginPath(); ctx.moveTo(0, top + 1.02); ctx.lineTo(0, h - .13);
        ctx.lineWidth = .23; ctx.strokeStyle = withAlpha(shade(o.mouth, -.31), .84);
        withReliefTag(.33, false, () => ctx.stroke());
        ctx.restore();
      }
    }
    ctx.restore();
  }
  catLip(ctx, width, top);
  ctx.strokeStyle = o.mouth; ctx.lineWidth = .96;
  ctx.stroke(); ctx.restore();
}

function mouthKawaii(ctx, o, style) {
  ctx.save();
  if (style === 'whistle') {
    // Tiny pursed lips: one continuous rounded outline, with the opening
    // centered inside it. No detached side dot or angular zigzag lip line.
    ctx.beginPath();
    ctx.moveTo(-1.9, 0.9);
    ctx.bezierCurveTo(-2.6, -0.4, -0.9, -1.2, 0, -0.65);
    ctx.bezierCurveTo(1.2, -1.0, 2.3, -0.1, 1.9, 1.05);
    ctx.bezierCurveTo(1.6, 2.6, -1.35, 2.7, -1.9, 0.9);
    ctx.closePath();
    ctx.fillStyle = shade(o.mouth, 0.32); withReliefTag(.72,false,()=>ctx.fill());
    ctx.strokeStyle = o.mouth; ctx.lineWidth = 0.65;
    ctx.lineJoin = 'round'; withReliefTag(.72, false, () => ctx.stroke());
    ctx.beginPath(); ctx.ellipse(0.15, 0.8, 0.68, 0.85, 0, 0, TAU);
    ctx.fillStyle = shade(o.mouth, -0.35); withReliefTag(.06,false,()=>ctx.fill());
  } else {
    ctx.beginPath();
    if (style === 'bean') {
      ctx.moveTo(-3.0, 1.2);
      ctx.bezierCurveTo(-3.0,-.6,-.8,-.5,.2,.15);
      ctx.bezierCurveTo(1.4,-.45,3.1,.1,3.0,1.6);
      ctx.bezierCurveTo(2.8,4.4,-3.0,4.4,-3.0,1.2);
    } else {
      ctx.moveTo(-3.0, .25);
      ctx.bezierCurveTo(-1.5,.65,1.5,.65,3.0,.25);
      ctx.bezierCurveTo(4.8,-.05,4.35,2.8,2.5,3.8);
      ctx.bezierCurveTo(.9,4.8,-.9,4.8,-2.5,3.8);
      ctx.bezierCurveTo(-4.35,2.8,-4.8,-.05,-3.0,.25);
    }
    ctx.closePath(); ctx.fillStyle = shade(o.mouth, -0.48); withReliefTag(.06,false,()=>ctx.fill());
    ctx.save(); ctx.clip();
    ctx.beginPath(); ctx.ellipse(0, 4.2, 2.7, 1.4, 0, 0, TAU);
    ctx.fillStyle = o.tongue; withReliefTag(.38,false,()=>ctx.fill());
    if (style !== 'bean') {
      ctx.beginPath();
      if (style === 'fangSmile') {
        roundRectPath(ctx, 1.0, -.3, 1.7, 2.3, .8);
      } else {
        roundRectPath(ctx, -1.8, -0.5, 3.6, 2.6, 0.9);
      }
      ctx.closePath(); ctx.fillStyle = '#FFFFFF'; withReliefTag(.92,false,()=>ctx.fill());
      if (style === 'bunnyTooth') {
        ctx.beginPath(); ctx.moveTo(0, 0.4); ctx.lineTo(0, 1.7);
        ctx.strokeStyle = withAlpha(shade(o.mouth, .30), .75); ctx.lineWidth = .30;
        withReliefTag(.2,false,()=>ctx.stroke());
      }
    }
    ctx.restore();
    if (style === 'bunnyTooth') {
      // Draw the lip last: its edge must cover the clipped teeth/tongue roots.
      ctx.beginPath();
      ctx.moveTo(-3.0,.25);
      ctx.bezierCurveTo(-1.5,.65,1.5,.65,3.0,.25);
      ctx.bezierCurveTo(4.8,-.05,4.35,2.8,2.5,3.8);
      ctx.bezierCurveTo(.9,4.8,-.9,4.8,-2.5,3.8);
      ctx.bezierCurveTo(-4.35,2.8,-4.8,-.05,-3.0,.25);
      ctx.closePath();ctx.strokeStyle=o.mouth;ctx.lineWidth=.65;ctx.lineJoin='round';
      withReliefTag(.16,false,()=>ctx.stroke());
    }
  }
  ctx.restore();
}

function blushKawaii(ctx, o, style, x, y, bs, a) {
  ctx.save(); ctx.translate(x, y); ctx.scale(bs, bs);
  const c = withAlpha(o.blush, clamp(0.45 + 0.3 * a, 0, 0.92));
  ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineCap = 'round';
  if (style === 'freckles') {
    for (const [dx, dy, r] of [[-4, 0, 0.8], [-1.5, -1.5, 0.65], [1.2, 1, 0.85], [3.9, -1, 0.65]]) {
      ctx.beginPath(); ctx.arc(dx, dy, r, 0, TAU); ctx.fill();
    }
    ctx.beginPath(); starPath(ctx, 0.1, -2.5, 1.2); ctx.fill();
  } else if (style === 'sakura') {
    for (let i = 0; i < 5; i++) {
      ctx.save(); ctx.rotate(i * TAU / 5);
      ctx.beginPath(); ctx.moveTo(0, 0.3);
      ctx.bezierCurveTo(-3.3, -1.2, -2.3, -5, 0, -3.5);
      ctx.bezierCurveTo(2.3, -5, 3.3, -1.2, 0, 0.3); ctx.fill(); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, 0.8, 0, TAU); ctx.fillStyle = withAlpha('#FFFFFF', 0.75); ctx.fill();
  } else {
    ctx.lineWidth = 1.1;
    for (const dx of [-3.3, 0, 3.3]) {
      ctx.beginPath(); ctx.moveTo(dx - 0.95, -1.5); ctx.lineTo(dx + 0.95, 1.5);
      ctx.moveTo(dx + 0.95, -1.5); ctx.lineTo(dx - 0.95, 1.5); ctx.stroke();
    }
  }
  ctx.restore();
}

function accessoryKawaii(ctx, o, style, cx, scale) {
  ctx.save(); ctx.translate(cx, L.eyeY); ctx.scale(scale * 1.35, scale * 1.35);
  if (style === 'moonPin') {
    iconShape(ctx, () => crescentPath(ctx, -0.5, 0, 3.9), o.highlight, 0.48);
    iconShape(ctx, () => starPath(ctx, 3.2, 1.5, 1.5), mixHex(o.highlight, o.blush, 0.25), 0.38);
  } else if (style === 'candyPin') {
    for (const side of [-1, 1]) iconShape(ctx, () => {
      ctx.moveTo(side * 1.8, 0); ctx.lineTo(side * 4.8, -2.3);
      ctx.quadraticCurveTo(side * 4.0, 0, side * 4.8, 2.3); ctx.closePath();
    }, shade(o.blush, 0.25), 0.48);
    iconShape(ctx, () => roundRectPath(ctx, -2.5, -2, 5, 4, 1.1), o.blush, 0.5);
    ctx.beginPath(); ctx.moveTo(-0.9, -1.5); ctx.lineTo(0.9, 1.5);
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 0.8; ctx.stroke();
  } else {
    for (const side of [-1, 1]) {
      iconShape(ctx, () => {
        ctx.moveTo(0, 1.8); ctx.quadraticCurveTo(side * 6, 0.5, side * 3.7, -3.8);
        ctx.quadraticCurveTo(side * 0.4, -3.5, 0, 1.8);
      }, o.tear, 0.48);
      ctx.beginPath(); ctx.moveTo(0, 1.6); ctx.lineTo(side * 2.9, -2.4);
      ctx.strokeStyle = shade(o.tear, -0.32); ctx.lineWidth = 0.45; ctx.stroke();
    }
  }
  ctx.restore();
}

function decoKawaii(ctx, o, style) {
  ctx.save(); ctx.translate(80, 25);
  if (style === 'bubbles') {
    for (const [x, y, r] of [[-2, 1, 2.7], [2.7, -3, 1.7], [3.3, 3.3, 0.9]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = withAlpha(o.tear, 0.23); ctx.fill();
      ctx.strokeStyle = o.tear; ctx.lineWidth = 0.65; ctx.stroke();
      ctx.beginPath(); ctx.arc(x - r * 0.2, y - r * 0.15, r * 0.55, Math.PI * 1.05, Math.PI * 1.55);
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 0.55; ctx.stroke();
    }
  } else if (style === 'petals') {
    for (const [x, y, r] of [[-3, -2, -0.4], [2.7, 0.2, 0.7], [-0.7, 4.0, 1.7]]) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(r);
      iconShape(ctx, () => {
        ctx.moveTo(0, 2.2); ctx.bezierCurveTo(-4, -0.4, -1.8, -3.7, 0, -1.8);
        ctx.bezierCurveTo(1.8, -3.7, 3.7, -0.1, 0, 2.2);
      }, o.blush, 0.38); ctx.restore();
    }
  } else {
    for (const [x, y, r, c] of [[-3.7, -2, -0.5, o.mouth], [2.8, -3, 0.6, o.tear], [3.7, 2.5, -0.3, o.highlight], [-2.3, 3, 0.7, o.tear]]) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(r);
      iconShape(ctx, () => { ctx.rect(-0.7, -1.4, 1.4, 2.8); }, c, 0.32); ctx.restore();
    }
    iconShape(ctx, () => starPath(ctx, 0, 0, 1.5), o.highlight, 0.3);
  }
  ctx.restore();
}

/* ---------- 各眼型 ---------- */

// Draw inside fillPupil's clip and transform, so the ink follows the pupil.
function drawSketchPupil(ctx, o, rx, ry, style) {
  if (!o.hlOn) return;
  const left = o.side === 'L';
  ctx.save();
  ctx.scale(rx / 7, ry / 8);
  if (left) ctx.scale(-1, 1);
  ctx.fillStyle = ctx.strokeStyle = holeColor(o);
  ctx.lineJoin = ctx.lineCap = 'round';
  const line = (alpha, thickness, path) => {
    ctx.globalAlpha = alpha; ctx.lineWidth = thickness;
    ctx.beginPath(); path(); ctx.stroke();
  };
  const star = (x,y,r,n=4) => {
    ctx.globalAlpha = .94;
    starPathRounded(ctx,x,y,r,n,.5,.68); ctx.fill();
  };
  const heart = (x,y,r) => {
    ctx.globalAlpha = .92; heartPath(ctx,x,y,r); ctx.fill();
  };
  // Thin reflection along the rim; pencil hatching across the lower iris.
  line(.88,.56,()=>ctx.ellipse(0,.1,6.57,7.6,-.07,3.75,5.53));
  // Pencil marks sit below the iris glaze, not below the whole eyeball.
  withReliefTag(.72, false, () => {
    for(let j=0;j<4;j++) {
      const w=[2.65,4.26,4.01,2.87][j], y=1.34+j*1.03;
      line(.34,.21,()=>{ctx.moveTo(-w,y+.55);ctx.quadraticCurveTo(0,y-.25,w,y-.61);});
    }
  });
  ctx.translate(0,-2.25); ctx.scale(o.hlScale,o.hlScale);
  const dot = (x,y,w,h=w,angle=0) => {
    ctx.globalAlpha=.94; ctx.beginPath(); ctx.ellipse(x,y,w,h,angle,0,TAU); ctx.fill();
  };
  const trace = path => line(.94,.42,path);
  if (style==='pupInk' && left) {
    // A broad forehead and low cheeks framed by two hanging ears.
    trace(()=>{
      ctx.moveTo(-1.86,-1.4);
      ctx.bezierCurveTo(-1.09,-2.47,1.09,-2.47,1.86,-1.4);
      ctx.moveTo(-2.42,.61);
      ctx.bezierCurveTo(-2.32,2.86,2.32,2.86,2.42,.61);
    });
    for(const s of [-1,1]) {
      ctx.beginPath();
      ctx.moveTo(s*1.62,-1.43);
      ctx.bezierCurveTo(s*2.67,-2.46,s*3.55,-.61,s*3.61,.57);
      ctx.bezierCurveTo(s*3.69,1.79,s*2.13,1.81,s*2.1,.62);
      ctx.quadraticCurveTo(s*2.06,-.63,s*1.62,-1.43);
      ctx.fill();
      dot(s*1.03,-.28,.27,.36);
    }
    dot(0,.19,.46,.3);
    line(.94,.26,()=>{
      ctx.moveTo(-.86,.8); ctx.quadraticCurveTo(-.4,1.33,0,.44);
      ctx.quadraticCurveTo(.4,1.33,.86,.8);
    });
  } else if (style==='pupInk') {
    // One continuous biscuit silhouette, with a notch between each pair of lobes.
    ctx.save(); ctx.rotate(-.47); ctx.globalAlpha=.94;
    ctx.beginPath(); ctx.moveTo(-1.64,-.64);
    for(const s of [1,-1]) {
      ctx.lineTo(s*1.64,-s*.64);
      ctx.bezierCurveTo(s*1.83,-s*2.18,s*4.08,-s*1.17,s*3.02,0);
      ctx.bezierCurveTo(s*4.08,s*1.17,s*1.83,s*2.18,s*1.64,s*.64);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore(); heart(2.66,1.54,1.03);
  } else if (style==='beeInk' && left) {
    trace(()=>ctx.ellipse(0,.62,2.22,1.39,0,0,TAU));
    for(const x of [-1,.07]) trace(()=>{ctx.moveTo(x,-.52);ctx.lineTo(x,1.78);});
    dot(1.19,.44,.26);dot(-.9,-1.42,.65,1.13,-.65);dot(.48,-1.46,.61,1,.57);
    star(3.15,-1,.78);
  } else if (style==='beeInk') {
    trace(()=>{roundRectPath(ctx,-2.32,-1.49,4.64,4.03,1.18);});
    trace(()=>{ctx.moveTo(-2.28,-2.14);ctx.lineTo(2.28,-2.14);});
    heart(0,.61,1.33);
  } else if (style==='sailInk' && left) {
    trace(()=>{ctx.moveTo(-1.9,.33);ctx.bezierCurveTo(-.66,-2.55,3.66,-1.39,3.04,.82);ctx.bezierCurveTo(2.6,2.68,-1.59,2.68,-1.9,.33);});
    dot(-2.61,-.12,1,.53,.57);dot(-1.89,-.66,.52,.88);dot(1.89,.35,.27);
    dot(.46,-2.11,.21,.54,-.48);dot(1.44,-2.09,.21,.51,.48);
  } else if (style==='sailInk') {
    trace(()=>{ctx.moveTo(-2.9,.72);ctx.lineTo(2.9,.72);ctx.bezierCurveTo(2.43,3.18,-2.43,3.18,-2.9,.72);});
    trace(()=>{ctx.moveTo(-.32,.02);ctx.lineTo(-.32,-2.68);ctx.quadraticCurveTo(1.95,-1.27,2.07,.02);ctx.closePath();});star(-2.36,-1.2,.95);
  } else if (style==='candyInk' && left) {
    trace(()=>ctx.arc(0,0,1.69,0,TAU));
    for(const s of [-1,1]) dot(s*2.58,0,.67,1.17);
    trace(()=>{ctx.moveTo(-.68,1.37);ctx.lineTo(.68,-1.37);});
  } else if (style==='candyInk') {
    trace(()=>{ctx.moveTo(.58,.76);ctx.lineTo(2.26,2.72);});
    trace(()=>{for(let j=0;j<=60;j++){const a=j*.175,r=.12+j*.033;ctx.lineTo(-.6+r*Math.cos(a),-.54+r*Math.sin(a));}});star(2.7,-1.44,.82);
  } else if (style==='bunnyInk' && left) {
    trace(()=>ctx.ellipse(0,.83,2.15,1.61,0,0,TAU));
    for(const s of [-1,1]) {dot(s*.98,-1.69,.57,1.36,s*.19);dot(s*.87,.71,.25);}
    dot(0,1.16,.29,.19);
  } else if (style==='bunnyInk') {
    ctx.save();ctx.rotate(.62);
    trace(()=>{ctx.moveTo(0,2.95);ctx.bezierCurveTo(-.86,2.95,-3.35,-1.75,0,-1.75);ctx.bezierCurveTo(3.35,-1.75,.86,2.95,0,2.95);});
    for(const s of [-1,1])dot(s*.52,-2.24,.37,.86,s*.56);
    trace(()=>{ctx.moveTo(-1.37,-.14);ctx.lineTo(-.41,-.14);ctx.moveTo(.95,1.02);ctx.lineTo(.37,1.02);});ctx.restore();
  } else if (style==='keyInk' && left) {
    trace(()=>{roundRectPath(ctx,-2.19,-.6,4.38,3.24,.76);});
    trace(()=>{ctx.arc(0,-1.04,1.36,Math.PI,TAU);});heart(0,1.06,1.18);
  } else if (style==='keyInk') {
    ctx.save();ctx.rotate(-.53);trace(()=>ctx.arc(-1.65,0,1.37,0,TAU));
    trace(()=>{ctx.moveTo(-.28,0);ctx.lineTo(2.94,0);ctx.lineTo(2.94,1.23);ctx.moveTo(1.86,0);ctx.lineTo(1.86,.84);});ctx.restore();star(2.54,1.46,1);
  } else if (style==='sunInk' && left) {
    dot(0,0,1.36);
    for(let i=0;i<8;i++) {
      const a=i*TAU/8;
      dot(2.28*Math.cos(a),2.28*Math.sin(a),.46,.21,a);
    }
  } else if (style==='sunInk') {
    trace(()=>{
      ctx.moveTo(-2,1.46);ctx.bezierCurveTo(-4,1.46,-3.95,-.96,-2,-.87);
      ctx.bezierCurveTo(-1.5,-3.36,1.83,-2.85,1.88,-.7);
      ctx.bezierCurveTo(4,-.94,4,1.46,2,1.46);ctx.closePath();
    });
    star(2.9,-2,.77);heart(-1.4,2.8,.87);
  } else if (style==='pawInk' && left) {
    dot(0,1,1.64,1.08);dot(0,.44,1.02);
    for(const s of [-1,1]) { dot(s*.78,-1.68,.58,.85,s*.2);dot(s*2.14,-.66,.55,.78,s*.48); }
  } else if (style==='pawInk') {
    trace(()=>{
      ctx.ellipse(-.86,.2,2.28,1.54,0,0,TAU);
      ctx.moveTo(1.42,.2);ctx.bezierCurveTo(4,-2.4,3.88,2.8,1.42,.2);
    });
    dot(-1.87,0,.29);dot(-3.42,-1.65,.31);dot(-2.67,-2.52,.21);
  } else if (style==='bloomInk' && left) {
    for(let i=0;i<5;i++) {
      const a=i*TAU/5-Math.PI/2;
      dot(1.58*Math.cos(a),1.58*Math.sin(a),1.07,.85,a);
    }
    dot(0,0,.3);star(3.34,1.63,.84);
  } else if (style==='bloomInk') {
    for(const s of [-1,1]) {
      dot(s*1.57,-.64,1.55,.94,-s*.66);dot(s*1.26,1.19,.98,.78,s*.72);
      trace(()=>{ctx.moveTo(0,-.58);ctx.quadraticCurveTo(0,-1.9,s*.79,-2.23);});
    }
    dot(0,.32,.27,1.28);
  } else if (style==='cherryInk' && left) {
    dot(-1.64,.88,1.19);dot(1.25,1.44,1.15);
    trace(()=>{ctx.moveTo(-1.64,.88);ctx.quadraticCurveTo(-1.7,-.95,.52,-2.16);ctx.quadraticCurveTo(.3,-.68,1.25,1.44);});
    dot(1.66,-1.83,1.13,.47,.35);
  } else if (style==='cherryInk') {
    for(const s of [-1,1]) trace(()=>{
      ctx.moveTo(s*.54,0);ctx.bezierCurveTo(s*4.14,-4.58,s*4.14,3.96,s*.54,0);
      ctx.quadraticCurveTo(s*.6,1.52,s*1.73,2.21);
    });
    dot(0,0,.81);
  } else if (style==='musicInk' && left) {
    trace(()=>{ctx.arc(0,.31,2.55,Math.PI,TAU);});
    for(const s of [-1,1]) dot(s*2.28,.99,.72,1.28,-s*.22);
    heart(0,.43,1.32);
  } else if (style==='musicInk') {
    trace(()=>{ctx.moveTo(-1.26,1.55);ctx.lineTo(-1.26,-1.42);ctx.lineTo(2.23,-2.28);ctx.lineTo(2.23,.75);});
    dot(-1.99,1.55,1,.72,-.4);dot(1.5,.75,1,.72,-.4);star(-3.15,-1.7,.84);
  } else if (style==='rainInk' && left) {
    trace(()=>{
      ctx.moveTo(-3,.15);ctx.bezierCurveTo(-2.87,-3.23,2.87,-3.23,3,.15);
      for(const x of [2,0,-2])ctx.quadraticCurveTo(x,-.65,x-1,.15);
      ctx.moveTo(0,.15);ctx.lineTo(0,1.82);ctx.bezierCurveTo(0,3.1,1.73,3,1.73,1.8);
    });
  } else if (style==='rainInk') {
    for(const [x,y,r] of [[-1.37,.5,1.47],[1.94,-1.3,.83],[2.47,1.62,.66]]) {
      ctx.beginPath();ctx.moveTo(x,y-1.74*r);
      ctx.bezierCurveTo(x+2*r,y+1.87*r,x-2*r,y+1.87*r,x,y-1.74*r);
      ctx.globalAlpha=.94;ctx.fill();
    }
  } else if(style==='orbitInk' && !left) {
    ctx.save(); ctx.translate(-1.21,-.45); ctx.rotate(-.56);
    line(.93,.34,()=>ctx.arc(0,0,1.66,0,TAU));
    line(.95,.34,()=>ctx.ellipse(0,0,2.92,.71,0,-.45,Math.PI+.45));
    star(-.38,-.6,.62); ctx.restore();
    heart(2.94,1.01,1.35); heart(3.96,3.92,.96);
  } else if(style==='moonInk' && left) {
    ctx.globalAlpha=.94; crescentPath(ctx,-1,-.1,2.45); ctx.fill(); star(2.4,1,1.22);
  } else if(style==='moonInk') {
    star(-1.75,1.1,1.9,5);
    for(const y of [-.6,.29]) line(.84,.32,()=>{ctx.moveTo(-.5,y+.7);ctx.quadraticCurveTo(1,y-.91,3.86,y-1.36);});
  } else if(style==='loveInk' && !left) {
    line(.95,.36,()=>{roundRectPath(ctx,-3,-1.53,6,3.8,.62);ctx.moveTo(-3,-1.53);ctx.lineTo(0,.63);ctx.lineTo(3,-1.53);});
    heart(0,.73,1.22);
  } else if(style==='loveInk') {
    heart(-1.37,0,2.66);star(2.56,.48,1.35);
  } else if(style==='nightInk') {
    const points=left?[[-3,1.2],[-1,-1.67],[1,.37],[3,-.61]]:[[-3,-.76],[-.88,.84],[1.05,-1.48],[3.5,1.66]];
    line(.67,.24,()=>points.forEach(([x,y])=>ctx.lineTo(x,y)));
    points.forEach(([x,y],i)=>star(x,y,i===1?1.32:.73));
  } else {
    star(-2.08,-.42,2.07,5); star(2.59,1.1,1.32,5);
  }
  star(-3.32,3.81,.69);star(-4.23,5.48,.47);
  for(const [x,y] of [[.74,7.47],[2.36,7.98]]) {
    ctx.globalAlpha=.78;ctx.beginPath();ctx.ellipse(x,y,.64,.35,-.4,0,TAU);ctx.fill();
  }
  ctx.restore();
}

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
  // 仅默认双洞附带小星，避免叠在所选图案上。
  if (!o.hlOn || o.hlStyle !== 'eight') return;
  ctx.save();
  ctx.fillStyle = withAlpha(holeColor(o), 0.95);
  starPath(ctx, -o.rx * 0.02, o.ry * 0.42, o.rx * 0.30 * o.hlScale, 0.32);
  ctx.fill();
  ctx.restore();
}

function eyeBubble(ctx, o, rnd) {
  inkEye(ctx, o, rnd);
  // 洞里一串小气泡
  if (!o.hlOn || o.hlStyle !== 'eight') return;
  const bubbles = [[-0.12, 0.34, 0.22], [0.16, 0.45, 0.15], [-0.20, 0.15, 0.12]];
  for (const [bx, by, br] of bubbles) {
    ctx.beginPath();
    ctx.ellipse(o.rx * bx, o.ry * by, o.rx * br * o.hlScale, o.ry * br * 0.9 * o.hlScale, 0, 0, TAU);
    ctx.fillStyle = withAlpha(holeColor(o), 0.92);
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
  if (o.followEyes) {
    ctx.save();
    fillPupil(ctx, o, 0, .4, o.rx * .80, o.ry * .74);
    drawHighlight(ctx, 0, .4, o.rx * .78, o.ry * .68, o);
    ctx.restore(); return;
  }
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = 0.38;
  ctx.strokeStyle = shade(o.eye, -0.25);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();
  if (!o.hlOn) return;
  ctx.save();
  ctx.clip();
  if (o.hlStyle === 'eight') {
    ctx.fillStyle = withAlpha(holeColor(o), 0.92);
    starPathRounded(ctx, -o.rx * 0.20, -o.ry * 0.22, o.rx * 0.36 * o.hlScale, 4, 0.42, 0.78);
    ctx.fill();
  } else {
    drawHighlight(ctx, 0, .4, o.rx * .78, o.ry * .68, o);
  }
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
  if (!o.hlOn) return;
  ctx.save();
  ctx.clip();
  if (o.hlStyle === 'eight') {
    dot(ctx, -o.rx * 0.30, -o.ry * 0.26, o.rx * 0.24 * o.hlScale, holeColor(o), .8);
  } else {
    drawHighlight(ctx, 0, o.ry * .15, o.rx * .65, o.ry * .55, o);
  }
  ctx.restore();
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

/** 环眼款的几何（m06099 手绘稿实测）：外半径 8.85 单位（rx=7 时 = 1.264×rx），
 *  描边粗细约 1.0，白区半径约 7.85。返回圆心半径 R（描边中心线）与外半径 outer。 */
function wideRingGeom(o) {
  const outer = o.rx * 1.264;
  const lw = Math.max(1.0, outer * 0.113);
  return { outer, lw, R: outer - lw * 0.5 };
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

  // 环眼款（可选开关 wideRing）：按手绘稿（m04984）重做 ——
  // 正圆碗形眼白 + 粗墨环（碗底粗、平顶略细）。wideAngry / wideSad 的斜眼睑
  // 裁剪在调用方已经套好，这里直接画整圆，被裁掉上半后剩下的就是「碗」。
  if (o.wideRing) {
    const g = wideRingGeom(o);
    const R = g.R;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = g.lw;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = body;
    ctx.shadowColor = withAlpha(body, 0.2);
    ctx.shadowBlur = 1.0;
    ctx.stroke();
    ctx.restore();
    if (!(opts && opts.noWrinkles)) drawWideRingWrinkle(ctx, o);
    return;
  }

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

/** 环眼（手绘款）左下外侧的两道皱纹：一条长弧 + 一条短划（按 m05615/m05617 手绘稿） */
function drawWideRingWrinkle(ctx, o) {
  const outer = wideRingGeom(o).outer;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = withAlpha(o.eye, 0.95);
  ctx.shadowColor = withAlpha(o.eye, 0.15);
  ctx.shadowBlur = 0.6;
  // 长弧：半径约 1.13×外径，从 25° 扫到 45°（局部 +x = 眼尾外侧，y 向下）
  ctx.lineWidth = Math.max(0.46, o.rx * 0.065);
  ctx.beginPath();
  ctx.arc(0, 0, outer * 1.13, 25 * Math.PI / 180, 45 * Math.PI / 180);
  ctx.stroke();
  // 短划：半径约 1.26×外径，从 41° 到 49°
  ctx.lineWidth = Math.max(0.39, o.rx * 0.055);
  ctx.beginPath();
  ctx.arc(0, 0, outer * 1.26, 41 * Math.PI / 180, 49 * Math.PI / 180);
  ctx.stroke();
  ctx.restore();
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
  // 环眼款：按手绘稿用平直斜顶（外上角高 → 内角低），两个端点正好落在圆上，
  // 裁掉上半后就是「碗」形；普通款保持原来的二次曲线眼睑。
  const ringLid = o.wideRing;
  const R = ringLid ? wideRingGeom(o).R : o.rx * 1.08;
  const p0 = ringLid ? { x: R * 0.57, y: -R * 0.82 } : { x: rx, y: -o.ry * 0.95 };
  const c  = ringLid ? { x: -R * 0.215, y: -R * 0.49 } : { x: 0, y: -o.ry * 0.30 };
  const p1 = ringLid ? { x: -R, y: 0 } : { x: -rx, y: o.ry * 0.10 };
  const lid = extendQuad(p0, c, p1);
  ctx.save();
  eyeLidClipBelow(ctx, lid, o.ry * 3);
  // 再收一道眼眶边界，免得眼睑线的收笔伸出眼角外
  ctx.beginPath();
  ctx.ellipse(0, 0, o.rx * (ringLid ? 1.42 : 1.18), o.ry * (ringLid ? 1.32 : 1.14), 0, 0, TAU);
  ctx.clip();
  eyeWide(ctx, o, rnd, { thinOutline: true, noWrinkles: true });
  // 眼睑线只需要一道和描边同细的线，勾出被眼皮压住的上沿；
  // 以前 rx*0.30 的粗黑条横在眼球上（m50288 要求去掉）。
  chalk(ctx, quadPts(p0, c, p1, 20), ringLid ? Math.max(0.85, R * 0.09) : Math.max(1.4, o.rx * 0.05), o.eye, rnd, { jitter: 0.04, taper: 0.15, blur: 0.25, alpha: 0.9 });
  ctx.restore();
  if (ringLid) drawWideRingWrinkle(ctx, o);
}

function eyeWideSad(ctx, o, rnd) {
  // 惊讶眼基础上，上眼睑外侧下垂 → 又惊又难过
  // （内眼角高、外眼角低才是难过；之前写反成了内低外高）
  // 同样把眼睑以上整块裁掉，只留下半只眼。
  const rx = o.rx * 1.10;
  const ringLid = o.wideRing;
  const R = ringLid ? wideRingGeom(o).R : o.rx * 1.08;
  const p0 = ringLid ? { x: -R * 0.57, y: -R * 0.82 } : { x: -rx, y: -o.ry * 0.55 };
  const c  = ringLid ? { x: R * 0.215, y: -R * 0.49 } : { x: 0, y: -o.ry * 0.95 };
  const p1 = ringLid ? { x: R, y: 0 } : { x: rx, y: -o.ry * 0.20 };
  const lid = extendQuad(p0, c, p1);
  ctx.save();
  eyeLidClipBelow(ctx, lid, o.ry * 3);
  ctx.beginPath();
  ctx.ellipse(0, 0, o.rx * (ringLid ? 1.42 : 1.18), o.ry * (ringLid ? 1.32 : 1.14), 0, 0, TAU);
  ctx.clip();
  eyeWide(ctx, o, rnd, { thinOutline: true, noWrinkles: true });
  // 上眼睑用同样细的线勾边（与 wideAngry 一致），不再压一根粗黑条
  chalkArc(ctx, quadPts(p0, c, p1, 14), ringLid ? Math.max(0.85, R * 0.09) : Math.max(1.4, o.rx * 0.05), o.eye, rnd, { taper: 0.15, jitter: 0.04, blur: 0.25, alpha: 0.9 });
  ctx.restore();
  if (ringLid) drawWideRingWrinkle(ctx, o);
}

/** 惊讶哭泣眼的轮廓路径：大圆眶 + 下外角的小圆凸耳（两圆并集，交界处是内凹缺口）。
 *  R 是描边中心线半径；手绘环眼款与普通款共用这一份几何，只是描边粗细不同。 */
function wideCryOutlinePath(ctx, R) {
  const th = 68 * Math.PI / 180;
  const d = R * 0.85;
  const r = R * 0.40;
  const cx = d * Math.cos(th), cy = d * Math.sin(th);
  // 圆眶与小凸耳的两个交点（在圆眶上的极角）
  const a = (R * R - r * r + d * d) / (2 * d);
  const phi = Math.acos(Math.max(-1, Math.min(1, a / R)));
  const p1a = th + phi, p2a = th - phi;
  const p1 = { x: R * Math.cos(p1a), y: R * Math.sin(p1a) };
  const p2 = { x: R * Math.cos(p2a), y: R * Math.sin(p2a) };
  let b1 = Math.atan2(p1.y - cy, p1.x - cx);
  const b2 = Math.atan2(p2.y - cy, p2.x - cx);
  while (b1 < b2) b1 += TAU;
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.arc(0, 0, R, p1a, p2a + TAU, false);
  ctx.arc(cx, cy, r, b2, b1, false);
  ctx.closePath();
}

/** 惊讶哭泣眼（设计稿 m06208 / m06210）：白色大圆眼眶 + 细墨描边，
 *  下外角带一个小圆凸耳（与眼眶相接处是内凹缺口），眶内纯白无高光、不挂泪滴。
 *  受「惊讶眼皱纹」开关（wideRing）影响：开启后改用粗墨环 + 皱纹的手绘款，
 *  但下外角的小圆凸耳必须保留（m07941）。 */
function eyeWideCry(ctx, o, rnd) {
  const body = o.hetero ? (o.side === 'L' ? o.eye : o.heteroR) : o.eye;
  const ring = o.wideRing;
  const R = ring ? wideRingGeom(o).R : o.rx * 1.05;
  ctx.save();
  wideCryOutlinePath(ctx, R);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = ring ? wideRingGeom(o).lw : Math.max(1.0, o.rx * 0.13);
  ctx.strokeStyle = body;
  ctx.shadowColor = withAlpha(body, 0.2);
  ctx.shadowBlur = 1.0;
  ctx.stroke();
  ctx.restore();
  if (ring) drawWideRingWrinkle(ctx, o);
}

/** 圆环眼：白心 + 粗墨环（手绘稿 surprised.png 的圆环款） */
function eyeRing(ctx, o, rnd) {
  const R = o.rx * 1.05;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TAU);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = Math.max(2.0, R * 0.20);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = o.eye;
  ctx.shadowColor = withAlpha(o.eye, 0.2);
  ctx.shadowBlur = 1.0;
  ctx.stroke();
  ctx.restore();
}

/** 一字眼：眯成一条水平线，带一点点手绘弧度 */
function eyeFlat(ctx, o, rnd) {
  const hw = o.rx * 1.15;
  chalk(ctx, quadPts({ x: -hw, y: 0.2 }, { x: 0, y: -0.35 }, { x: hw, y: 0.2 }, 12),
    Math.max(2.2, o.ry * 0.28), o.eye, rnd, { jitter: 0.2, taper: 0.3, blur: 0.8, alpha: 0.97 });
}

/** 斜线眼：两道向内下方倾斜的短粗线（无语 / 不屑） */
function eyeSlash(ctx, o, rnd) {
  const s = o.rx * 0.9;
  chalk(ctx, [{ x: s, y: -s * 0.55 }, { x: -s, y: s * 0.45 }],
    Math.max(2.2, o.rx * 0.30), o.eye, rnd, { jitter: 0.2, taper: 0.25, blur: 0.8, alpha: 0.97 });
}

/** 呆滞眼：白眼球 + 中间一颗小墨点（发呆 / 无语） */
function eyeBlank(ctx, o, rnd) {
  const R = o.rx * 1.02;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TAU);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, R * 0.14);
  ctx.strokeStyle = o.eye;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.26, 0, TAU);
  ctx.fillStyle = o.eye;
  ctx.fill();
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
  inkEye(ctx, o, rnd, o.hlStyle === 'eight' ? {} : { highlightY: o.ry * .40, highlightHeight: .54 });
  ctx.restore();
  // 眼皮上缘：手绘稿里是一条细的横向弧，不是眼线
  withReliefTag(.27, false, () => chalkArc(ctx, quadPts(
    { x: -o.rx * 1.06, y: lidY - 0.1 },
    { x: 0, y: lidY + 1.1 },
    { x: o.rx * 1.06, y: lidY - 0.1 }, 12
  ), 1.1, o.eye, rnd, { taper: 0.35, jitter: 0.22, blur: 0.9, alpha: 0.85 }));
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
  inkEye(ctx, o, rnd, o.hlStyle === 'eight' ? {} : { highlightY: o.ry * .42, highlightHeight: .50 });
  ctx.restore();
  // 下垂眼皮线
  withReliefTag(.27, false, () => chalkArc(ctx, quadPts(
    { x: -o.rx * 1.04, y: lidY + 0.1 },
    { x: o.rx * 0.1, y: lidY - o.ry * 0.26 },
    { x: o.rx * 1.04, y: lidY + o.ry * 0.3 }, 14
  ), 1.6, o.eye, rnd, { taper: 0.45, jitter: 0.25, blur: 1.1, alpha: 0.9 }));
}

function eyeTeary(ctx, o, rnd) {
  inkEye(ctx, o, rnd);
  // 眼底一点水光 + 挂下来的泪滴
  if (o.hlOn && o.hlStyle === 'eight') dot(ctx, -o.rx * 0.10, o.ry * 0.62, o.rx * 0.16 * o.hlScale, holeColor(o), 0.55);
  drawDrop(ctx, -o.rx * 0.02, o.ry * 1.18, o.rx * 0.24, o.tear, 0.95);
}

function eyeDot(ctx, o, rnd) {
  organicPath(ctx, 0, 0.4, o.rx * 0.40, o.ry * 0.44, rnd, 0.1);
  ctx.fillStyle = o.eye;
  ctx.save();
  ctx.globalAlpha = 0.92;
  fillPupil(ctx, o, 0, .4, o.rx * .40, o.ry * .44);
  ctx.globalAlpha = 1;
  if (!o.hlOn) { ctx.restore(); return; }
  if (o.hlStyle === 'eight') dot(ctx, -o.rx * 0.1, -o.ry * 0.06, o.rx * 0.1 * o.hlScale, holeColor(o), 0.6);
  else drawHighlight(ctx, 0, .4, o.rx * .40, o.ry * .44, o);
  ctx.restore();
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
  if (!o.hlOn) return;
  for (const t of [0.28, 0.72]) {
    const i = Math.round(t * (pts.length - 1));
    const p = pts[i];
    ctx.save();
    ctx.fillStyle = withAlpha(holeColor(o), 0.95);
    starPath(ctx, p.x, p.y + 2.2, 1.5 * o.hlScale, 0.32);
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
  if (style === 'wide' || style === 'wideAngry' || style === 'wideSad' || style === 'wideCry') {
    return withReliefTag(0.5, true, () => drawOneEyeImpl(ctx, o, style, blink));
  }
  if (style === 'wink') {
    const tag = o.side === 'R' ? 0.9 : 0.2;
    return withReliefTag(tag, false, () => drawOneEyeImpl(ctx, o, style, blink));
  }
  // Closed lids are engraved strokes; sadInk is an open, clipped pupil.
  const lineEye = CLOSED_EYES.has(style);
  return withReliefTag(lineEye ? 0.2 : 0.9, false, () => drawOneEyeImpl(ctx, o, style, blink));
}

// 整颗眼珠共用同一轮廓裁切高光与内纹，外层仍负责眨眼、睫毛和异色瞳。
function sweetEye(ctx, o, style) {
  ctx.save();
  ctx.scale(o.rx / 7, o.ry / 7.9);
  ctx.beginPath();
  let cy = 0;
  switch (style) {
    case 'bearEye':
      ctx.moveTo(-6.1, -3);
      ctx.bezierCurveTo(-10, -7.5, -4.1, -10.5, -2.4, -6);
      ctx.quadraticCurveTo(0, -6.6, 2.4, -6);
      ctx.bezierCurveTo(4.1, -10.5, 10, -7.5, 6.1, -3);
      ctx.bezierCurveTo(12, 11.2, -12, 11.2, -6.1, -3);
      break;
    case 'leafEye':
      ctx.moveTo(4.5,-7.7);
      ctx.bezierCurveTo(8.6,-7.7,7.5,7.4,-2.4,7.4);
      ctx.bezierCurveTo(-10,7.4,-8.4,-7.7,4.5,-7.7);
      break;
    case 'gemEye':
      ctx.moveTo(-3,-6.8); ctx.lineTo(3,-6.8);
      ctx.bezierCurveTo(6,-6.8,7.7,-3.8,7.7,-1.6);
      ctx.bezierCurveTo(7.7,1,2.5,8,0,8);
      ctx.bezierCurveTo(-2.5,8,-7.7,1,-7.7,-1.6);
      ctx.bezierCurveTo(-7.7,-3.8,-6,-6.8,-3,-6.8);
      break;
    case 'tulipEye':
      ctx.moveTo(-7.4,-4.8);
      ctx.bezierCurveTo(-7.4,-9.7,-5.3,-5.4,-3.6,-5.4);
      ctx.bezierCurveTo(-2.4,-5.4,-2.1,-8.1,0,-8.1);
      ctx.bezierCurveTo(2.1,-8.1,2.4,-5.4,3.6,-5.4);
      ctx.bezierCurveTo(5.3,-5.4,7.4,-9.7,7.4,-4.8);
      ctx.bezierCurveTo(7.4,12.3,-7.4,12.3,-7.4,-4.8);
      break;
    case 'daisyEye':
      ctx.moveTo(0, -5.94);
      for (let i = 0; i < 6; i++) {
        ctx.bezierCurveTo(1.9, -9.4, 7.45, -6.18, 5.145, -2.97);
        ctx.rotate(TAU / 6);
      }
      break;
    case 'kittyEye':
      ctx.moveTo(-6.52, -2.31);
      ctx.bezierCurveTo(-6.78, -9.54, -5.25, -9.82, -2.11, -5.92);
      ctx.quadraticCurveTo(0, -6.47, 2.18, -5.88);
      ctx.bezierCurveTo(5.88, -10.18, 6.92, -9.23, 6.48, -2.2);
      ctx.bezierCurveTo(10.55, 10.51, -10.24, 10.37, -6.52, -2.31);
      break;
    case 'dewEye':
      cy = 1.52;
      ctx.moveTo(0.99, -8.45);
      ctx.bezierCurveTo(2.1, -8.48, 6.86, -1.46, 6.52, 2.09);
      ctx.bezierCurveTo(5.88, 10.31, -6.57, 9.62, -6.45, 1.69);
      ctx.bezierCurveTo(-6.39, -2.55, -0.88, -8.39, 0.99, -8.45);
      break;
    case 'flutterEye':
      ctx.moveTo(-5.48, 3.1);
      ctx.bezierCurveTo(-9.5, -3.76, 5.34, -11.77, 7.53, -6.61);
      ctx.quadraticCurveTo(9.09, -2.57, 4.72, 0.2);
      ctx.bezierCurveTo(11.34, 6.48, 1.11, 11.94, -5.48, 3.1);
      break;
    case 'shellEye':
      ctx.moveTo(-7.54, -1.59);
      ctx.quadraticCurveTo(-8.72, -6.33, -4.36, -5.77);
      ctx.bezierCurveTo(-4.08, -9.02, 3.65, -9.08, 4.16, -5.77);
      ctx.quadraticCurveTo(9.09, -6.02, 7.4, -1.32);
      ctx.lineTo(3.98, 5.61);
      ctx.quadraticCurveTo(0, 9.53, -4.02, 5.56);
      break;
    case 'custardEye':
      ctx.moveTo(-5.08, -5.35);
      ctx.bezierCurveTo(-4.38, -8.55, 4.36, -8.4, 5.06, -5.13);
      ctx.lineTo(7.18, 4.08);
      ctx.bezierCurveTo(8.19, 8.51, -8.09, 8.86, -7.26, 4.04);
      break;
  }
  ctx.closePath();
  ctx.fillStyle = o.eye;
  fillPupil(ctx, o, 0, cy, o.rx, o.ry);
  const milk = shade(o.eye, 0.35);
  if (style === 'bearEye') {
    for (const s of [-1, 1]) icingDot(ctx, s * 5.5, -5.95, 1.35, 1.35, mixHex(o.eye, o.blush, 0.63), 0, 0.58);
  } else if (style === 'leafEye') {
    iconStroke(ctx, () => {
      ctx.moveTo(-5, 7); ctx.quadraticCurveTo(1, 4.8, 5.7, -6.4);
      ctx.moveTo(0, 3.1); ctx.lineTo(5, 1.3);
    }, milk, 0.86, 0.78, 0.61);
  } else if (style === 'gemEye') {
    ctx.beginPath(); ctx.moveTo(-8, -1.5); ctx.lineTo(-3.6, -1.5); ctx.lineTo(0, 8.7);
    ctx.lineTo(3.6, -1.5); ctx.lineTo(8, -1.5); ctx.lineTo(0, 8.7);
    ctx.fillStyle = milk; withReliefTag(0.7, false, () => ctx.fill());
  } else if (style === 'tulipEye') {
    iconStroke(ctx, () => {
      ctx.moveTo(-6, 6); ctx.quadraticCurveTo(0, 6, 3.6, -4.1);
    }, mixHex(o.blush, o.eye, 0.55), 1.15, 1, 0.6);
  } else if (style === 'custardEye') {
    ctx.beginPath(); ctx.moveTo(-6, -8); ctx.lineTo(6, -8); ctx.lineTo(6, -3.8);
    ctx.bezierCurveTo(3.9, -4.48, 4.72, 0.35, 2.79, -0.85);
    ctx.bezierCurveTo(1.92, -1.48, 3.19, -4.22, 0, -3.6);
    ctx.quadraticCurveTo(-3.79, -2.62, -6, -4.11);
    ctx.fillStyle = mixHex(o.eye, '#E49B68', 0.58);
    withReliefTag(0.99, false, () => ctx.fill());
  } else if (style === 'kittyEye') {
    for (const s of [-1, 1]) icingDot(ctx, s * 4.86, -5.5, 0.74, 1.38, mixHex(o.blush, o.eye, 0.22), s * 0.34, 0.57);
  } else if (style === 'flutterEye') {
    icingDot(ctx, 4.36, -4.45, 1.08, 2.09, milk, 0.83, 0.69);
    icingDot(ctx, 4.09, 3.59, 1.28, 1.1, milk, 0, 0.69);
  } else if (style === 'shellEye') {
    for (const s of [-1, 1]) iconStroke(ctx, () => {
      ctx.moveTo(2.18 * s, 4.49); ctx.quadraticCurveTo(4.38 * s, 0, 4.32 * s, -4.27);
    }, milk, 0.76, 0.86, 0.57);
  } else if (style === 'daisyEye') {
    icingDot(ctx, 0, 0, 4.66, 4.66, shade(o.eye, 0.19), 0, 0.98);
  } else {
    iconStroke(ctx, () => {
      ctx.moveTo(-4.8, 2.05); ctx.quadraticCurveTo(-4.1, 5.98, 0.52, 5.96);
    }, mixHex(o.eye, o.tear, 0.74), 1.22, 1, 0.98);
  }
  // Reflections sit on the pupil, not at the bottom of a carved hole.
  drawHighlight(ctx, 0, cy, 5.58, 5.64, o);
  ctx.restore();
}

function drawOneEyeImpl(ctx, o, style, blink) {
  switch (style) {
    case 'bearEye': case 'leafEye': case 'gemEye': case 'tulipEye':
    case 'daisyEye': case 'kittyEye': case 'dewEye':
    case 'flutterEye': case 'shellEye': case 'custardEye':
      sweetEye(ctx, o, style); break;
    case 'peachRound': case 'diamond': case 'jelly': case 'comet':
      eyeKawaii(ctx, o, style); break;
    case 'scrunch':
      eyeSqueeze(ctx, o, o.rnd);
      for (const sign of [-1, 1]) {
        iconStroke(ctx, () => {
          ctx.moveTo(o.rx * 1.12, sign * 1.3);
          ctx.quadraticCurveTo(o.rx * 1.37, sign * 1.6, o.rx * 1.5, sign * 3.1);
        }, o.ink || o.eye, .85, .8, .25);
      }
      break;
    case 'mistLid': case 'braveArc': case 'poolEye': {
      const arc = style === 'braveArc';
      if (arc) eyeArc(ctx, o, o.rnd);
      else if (style === 'mistLid') eyeDroopy(ctx, o, o.rnd);
      else inkEye(ctx, o, o.rnd);
      // Mirror with the eye so the stream always clings to the outer corner.
      const x = o.rx * .61, y = arc ? o.ry * .11 : o.ry * .76;
      const end = y + o.ry * (o.side === 'L' ? .94 : .73);
      iconStroke(ctx, () => {
        ctx.moveTo(x - 1.6, y); ctx.quadraticCurveTo(x + 1, y + .9, x, end);
      }, o.tear, 1.55, .78, .8);
      icingDot(ctx, x, end, 1.34, 1.55, o.tear);
      icingDot(ctx, x - .32, end - .46, .46, .51, '#fff');
      break;
    }
    case 'pupInk': case 'beeInk': case 'sailInk': case 'candyInk': case 'bunnyInk': case 'keyInk':
    case 'sunInk': case 'pawInk': case 'bloomInk': case 'cherryInk': case 'musicInk': case 'rainInk':
    case 'orbitInk': case 'moonInk': case 'loveInk': case 'nightInk':
      inkEye(ctx, o, o.rnd, { sketch: style, ryScale: 1.08, wobble: .028 }); break;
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
    case 'wideCry':   eyeWideCry(ctx, o, o.rnd); break;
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
    case 'ring':     eyeRing(ctx, o, o.rnd); break;
    case 'flat':     eyeFlat(ctx, o, o.rnd); break;
    case 'slash':    eyeSlash(ctx, o, o.rnd); break;
    case 'blank':    eyeBlank(ctx, o, o.rnd); break;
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
  const wideLegacy = o.eyeStyle === 'wide' || o.eyeStyle === 'wideAngry' || o.eyeStyle === 'wideSad' || o.eyeStyle === 'wideCry';
  if (fade > 0.01) {
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(0, o.ry * (1 - squash) * 0.5);
    ctx.scale(1 + b * 0.04, squash);
    withReliefTag(0.9, wideLegacy, drawOpen);
    ctx.restore();
  }
  if (b > 0.30) {
    ctx.save();
    const k = Math.min(1, (b - 0.30) / 0.34);
    ctx.globalAlpha = k;
    ctx.translate(0, o.ry * 0.2 * k);
    const wideLegacy = o.eyeStyle === 'wide' || o.eyeStyle === 'wideAngry' || o.eyeStyle === 'wideSad' || o.eyeStyle === 'wideCry';
    withReliefTag(0.2, wideLegacy, () => eyeArc(ctx, o, o.rnd, 1.0 + 1.1 * k));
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
      eyeStyle: orig,
      hetero: heteroOn,
      eye: (heteroOn && side === 'R') ? o.heteroR : o.eye
    };

    // 闭眼造型（弯弯眼 / 星星弯眼 / 闭眼哭 / 困困眼 / 叉叉眼 / 生气眼 / ＞＜ / 刀片眯眼）
    // 本来就没有眼球上缘，不再画睫毛；单眼眨只有睁着的那侧画。
    const closedThisSide = CLOSED_EYES.has(orig) && !(orig === 'wink' && side === 'R');
    // 豆豆眼只有一颗圆点，没有眼皮可挂睫毛，一律不画
    const lashOn = o.lash && o.lash !== 'none' && !closedThisSide && orig !== 'dot';

    const wideLegacy = orig === 'wide' || orig === 'wideAngry' || orig === 'wideSad' || orig === 'wideCry';
    const drawLashHere = () => {
      ctx.save();
      withReliefTag(0.2, wideLegacy, () => drawLashes(ctx, { ...eyeO, eyeStyle: orig }, o.lash));
      ctx.restore();
    };

    // 「眼球 + 睫毛」作为一个整体：眨眼时两者用同一个压扁变换，睫毛跟着眼睑一起动
    const drawOpenPair = () => {
      if (lashOn) drawLashHere();
      drawOneEye(ctx, eyeO, orig === 'wink' ? 'soft' : orig, 0);
    };

    if (orig === 'wink' && side === 'L') {
      withReliefTag(.2, false, () => eyeArcStar(ctx, eyeO, rnd));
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
  { id: 'flat',   names: names('一字眉', '一字眉', 'Flat') },
  { id: 'firm',   names: names('坚定眉', '堅定眉', 'Firm') },
  { id: 'high',   names: names('高挑眉', '高挑眉', 'High arch') },
  { id: 'arch',   names: names('拱眉', '拱眉', 'Arch') },
  { id: 'wavy',   names: names('波浪眉', '波浪眉', 'Wavy') },
  { id: 'short',  names: names('短眉', '短眉', 'Short') },
  { id: 'thick',  names: names('粗眉', '粗眉', 'Thick') },
  { id: 'long',   names: names('长眉', '長眉', 'Long') },
  { id: 'dot',    names: names('豆豆眉', '豆豆眉', 'Dot') },
  { id: 'slash',  names: names('斜眉', '斜眉', 'Slash') },
  { id: 'peak',   names: names('尖挑眉', '尖挑眉', 'Peak') },
  { id: 'outerUp', names: names('外挑眉', '外挑眉', 'Outer up') },
  { id: 'innerUp', names: names('内挑眉', '內挑眉', 'Inner up') },
  { id: 'oneAngry', names: names('单边怒眉', '單邊怒眉', 'Angry (one)') },
  { id: 'beanBrow', names: names('糯米眉', '糯米眉', 'Rice Brows') },
  { id: 'splitBrow', names: names('双节眉', '雙節眉', 'Split Brows') },
  { id: 'sproutBrow', names: names('嫩芽眉', '嫩芽眉', 'Sprout Brows') },
  { id: 'boltBrow', names: names('闪电眉', '閃電眉', 'Lightning Brows') },
  { id: 'pearlBrow', names: names('串珠眉', '串珠眉', 'Pearl Brows') },
  { id: 'curlBrow', names: names('卷尾眉', '捲尾眉', 'Curled Brows') },
  { id: 'wingBrow', names: names('燕翼眉', '燕翼眉', 'Swallow Wings') },
];

function drawBrows(ctx, o, style, rnd) {
  if (!style || style === 'none') return;
  for (const side of ['L', 'R']) {
    if ((style === 'oneSide') && side === 'R') continue;
    // 手绘稿里的眉毛只有外侧那一条（sad.png / angry.png 都是单边示意）
    if ((style === 'sadOne' || style === 'oneAngry') && side === 'L') continue;
    const x = L.cx + (side === 'L' ? -1 : 1) * L.eyeDX;

    ctx.save();
    ctx.translate(x, L.browY);
    if (side === 'L') ctx.scale(-1, 1);

    let pts;
    let bw = 1.3;
    if (['beanBrow', 'splitBrow', 'sproutBrow', 'boltBrow', 'pearlBrow', 'curlBrow', 'wingBrow'].includes(style)) {
      withReliefTag(0.2, false, () => browKawaii(ctx, o, style, rnd));
      ctx.restore();
      continue;
    }
    if (style === 'soft') {
      pts = quadPts({ x: -5.2, y: 1.0 }, { x: 0, y: -1.4 }, { x: 5.2, y: 0.6 }, 12);
    } else if (style === 'sad' || style === 'sadOne') {
      pts = quadPts({ x: -4.6, y: -1.6 }, { x: 0, y: -1.2 }, { x: 4.6, y: 1.4 }, 12);
    } else if (style === 'angry' || style === 'oneAngry') {
      pts = quadPts({ x: -5.2, y: 2.2 }, { x: 0, y: 0.9 }, { x: 5.2, y: -1.9 }, 12);
    } else if (style === 'raised') {
      // 挑眉：原来的拱太高，看着像惊讶的毛毛虫；压平一些
      pts = quadPts({ x: -4.6, y: 1.0 }, { x: 0, y: -1.7 }, { x: 4.6, y: 0.5 }, 12);
    } else if (style === 'flat') {
      // 一字眉：几乎水平的一条，略带手绘弧度
      pts = quadPts({ x: -5.0, y: 0.4 }, { x: 0, y: -0.1 }, { x: 5.0, y: 0.3 }, 12);
    } else if (style === 'firm') {
      // 坚定眉：内侧微微压低、外侧略抬，比怒眉温和
      pts = quadPts({ x: -5.0, y: 1.1 }, { x: 0, y: 0.4 }, { x: 5.0, y: -0.9 }, 12);
    } else if (style === 'high') {
      // 高挑眉：高高拱起
      pts = quadPts({ x: -4.6, y: 2.4 }, { x: 0, y: -3.0 }, { x: 4.6, y: 1.9 }, 12);
    } else if (style === 'arch') {
      // 拱眉：对称的圆拱
      pts = quadPts({ x: -4.8, y: 1.6 }, { x: 0, y: -2.3 }, { x: 4.8, y: 1.5 }, 12);
    } else if (style === 'wavy') {
      // 波浪眉：两段起伏
      pts = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        pts.push({ x: -5.0 + 10.0 * t, y: Math.sin(t * Math.PI * 2) * 1.1 });
      }
    } else if (style === 'short') {
      pts = quadPts({ x: -2.9, y: 1.0 }, { x: 0, y: -1.1 }, { x: 2.9, y: 0.6 }, 10);
    } else if (style === 'thick') {
      // 粗眉：更粗的平眉
      pts = quadPts({ x: -4.8, y: 1.2 }, { x: 0, y: -1.5 }, { x: 4.8, y: 0.7 }, 12);
      bw = 2.5;
    } else if (style === 'long') {
      pts = quadPts({ x: -6.4, y: 1.2 }, { x: 0, y: -1.5 }, { x: 6.4, y: 0.8 }, 14);
    } else if (style === 'dot') {
      // 豆豆眉：一个小圆点
      ctx.beginPath();
      ctx.ellipse(0, -1.2, 1.5, 1.0, 0, 0, TAU);
      ctx.fillStyle = withAlpha(o.ink, 0.85);
      withReliefTag(0.2, false, () => ctx.fill());
      ctx.restore();
      continue;
    } else if (style === 'slash') {
      // 斜眉：一条直斜线
      pts = quadPts({ x: -4.6, y: -1.4 }, { x: 0, y: 0.2 }, { x: 4.6, y: 1.8 }, 12);
    } else if (style === 'peak') {
      // 尖挑眉：中间尖尖地挑起
      pts = [{ x: -4.8, y: 1.5 }, { x: -1.4, y: -1.4 }, { x: 0, y: -2.4 }, { x: 1.4, y: -1.4 }, { x: 4.8, y: 1.5 }];
    } else if (style === 'outerUp') {
      // 外挑眉：外侧抬起
      pts = quadPts({ x: -4.8, y: 1.0 }, { x: 0, y: 0.2 }, { x: 4.8, y: -2.0 }, 12);
    } else if (style === 'innerUp') {
      // 内挑眉：内侧抬起（比八字眉更明显）
      pts = quadPts({ x: -4.8, y: -2.0 }, { x: 0, y: -0.6 }, { x: 4.8, y: 1.2 }, 12);
    } else {
      pts = quadPts({ x: -4.8, y: 1.2 }, { x: 0, y: -1.5 }, { x: 4.8, y: 0.7 }, 12);
    }
    withReliefTag(0.2, false, () => chalkArc(ctx, pts, bw, withAlpha(o.ink, 0.85), rnd, { taper: 0.4, jitter: 0.3, blur: 1.2, alpha: 0.85 }));
    ctx.restore();
  }
}

/* =========================================================
 * 嘴型
 * ========================================================= */
export const MOUTH_STYLES = [
  { id: 'w',      names: names('猫嘴 w', '貓嘴 w', 'Cat w') },
  { id: 'wOpen',  names: names('猫嘴张嘴', '貓嘴張嘴', 'Cat w Open') },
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
  { id: 'wavyOpen', names: names('波浪张嘴', '波浪張嘴', 'Wavy Open'), cat: 'fun' },
  { id: 'pout',   names: names('撅嘴', '撅嘴', 'Pout'), cat: 'fun' },
  { id: 'fangSmile', names: names('小虎牙笑', '小虎牙笑', 'Tiny Fang') },
  { id: 'bunnyTooth', names: names('兔牙笑', '兔牙笑', 'Bunny Tooth') },
  { id: 'bean', names: names('豆豆张嘴', '豆豆張嘴', 'Bean Mouth') },
  { id: 'whistle', names: names('吹口哨', '吹口哨', 'Whistle') },
  { id: 'kittenMew', names: names('猫咪小口', '貓咪小口', 'Kitten Mew'), cat: 'fun' },
  { id: 'lopBunnyMouth', names: names('垂耳兔嘴', '垂耳兔嘴', 'Lop Bunny'), cat: 'fun' },
  { id: 'puppyPant', names: names('狗狗吐舌', '狗狗吐舌', 'Puppy Pant'), cat: 'fun' },
  { id: 'bearMuzzle', names: names('小熊嘴', '小熊嘴', 'Bear Smile'), cat: 'fun' },
  { id: 'hamsterNibble', names: names('仓鼠啃啃', '倉鼠啃啃', 'Hamster Nibble'), cat: 'fun' },
  { id: 'foxSmile', names: names('小狐狸嘴', '小狐狸嘴', 'Fox Smile'), cat: 'fun' },
  { id: 'duckBill', names: names('小鸭扁嘴', '小鴨扁嘴', 'Duckling Bill'), cat: 'fun' },
  { id: 'jamLick', names: names('舔果酱', '舔果醬', 'Jam Lick'), cat: 'happy' },
  { id: 'heartGasp', names: names('心形惊呼', '心形驚呼', 'Heart Gasp'), cat: 'shock' },
  { id: 'milkPaci', names: names('含奶嘴', '含奶嘴', 'Pacifier'), cat: 'basic' },
  { id: 'batFangs', names: names('小蝙蝠牙', '小蝙蝠牙', 'Bat Fangs'), cat: 'fun' },
  { id: 'gumPop', names: names('吹泡泡糖', '吹泡泡糖', 'Bubblegum Pop'), cat: 'happy' },
  { id: 'berryBreath', names: names('莓果喘气','莓果喘氣','Berry Breath'), cat: 'shock' },
  { id: 'riceClench', names: names('糯米咬牙','糯米咬牙','Rice Cake Grit'), cat: 'angry' },
  { id: 'puddingWail', names: names('布丁嚎啕','布丁嚎啕','Custard Wail'), cat: 'sad' },
  { id: 'wobbleSmile', names: names('颤颤浅笑','顫顫淺笑','Wavering Smile'), cat: 'sad' },
  { id: 'sharkGrin', names: names('小鲨鱼笑', '小鯊魚笑', 'Shark Grin'), cat: 'fun' },
  { id: 'zipLip', names: names('拉链嘴', '拉鍊嘴', 'Zipped Lips'), cat: 'fun' },
  { id: 'songMouth', names: names('放声唱', '放聲唱', 'Singing'), cat: 'happy' },
  { id: 'crookedLip', names: names('歪嘴笑', '歪嘴笑', 'Lopsided Smile'), cat: 'fun' },
];

function drawSoftMouth(ctx, o, style) {
  ctx.lineCap = ctx.lineJoin = 'round';
  const tongue = o.tongue;
  const wide = style === 'openTongue';
  if (style === 'smile' || style === 'tongue') {
    if (style === 'tongue') {
      // A short, centred tip tucked behind a relaxed lip.
      ctx.beginPath(); ctx.moveTo(-1.12, .68);
      ctx.bezierCurveTo(-1.12, 2.78, 1.12, 2.78, 1.12, .68);
      ctx.closePath(); ctx.fillStyle = tongue;
      withReliefTag(.78, false, () => ctx.fill());
      ctx.strokeStyle = shade(tongue, -.18); ctx.lineWidth = .32;
      withReliefTag(.55, false, () => ctx.stroke());
      iconStroke(ctx, () => {
        ctx.moveTo(-2.84, .06); ctx.bezierCurveTo(-1.68, 1.04, 1.68, 1.04, 2.84, .06);
      }, o.mouth, .91, 1, .18);
      return;
    }
    iconStroke(ctx, () => {
      ctx.moveTo(-3.52, -.53);
      ctx.bezierCurveTo(-2.42, 2.13, 2.42, 2.13, 3.52, -.53);
    }, o.mouth, 1.24, 1, .18);
    return;
  }

  const tiny = style === 'tinyO';
  const rim = () => {
    if (tiny) {
      ctx.moveTo(-1.66, .72);
      ctx.bezierCurveTo(-1.66, -1.1, 1.66, -1.1, 1.66, .72);
      ctx.bezierCurveTo(1.66, 2.99, -1.66, 2.99, -1.66, .72);
    } else {
      // Softly upturned corners and a continuous bowl-shaped lower lip.
      const h = wide ? 4.1 : 3.38;
      ctx.moveTo(-3.33, -1.04);
      ctx.bezierCurveTo(-1.28, -.58, 1.28, -.58, 3.33, -1.04);
      ctx.bezierCurveTo(5.12, -1.44, 3.88, h, 0, h);
      ctx.bezierCurveTo(-3.88, h, -5.12, -1.44, -3.33, -1.04);
    }
    ctx.closePath();
  };
  ctx.beginPath(); rim();
  ctx.fillStyle = shade(o.mouth, -.46);
  withReliefTag(.06, false, () => ctx.fill());
  ctx.save(); ctx.clip();
  if (!wide) {
    icingDot(ctx, 0, tiny ? 2.48 : 3.83, tiny ? 1.56 : 3.6,
      tiny ? .98 : 1.76, shade(o.mouth, .13), 0, .31);
  }
  ctx.restore();
  iconStroke(ctx, rim, shade(o.mouth, -.12), tiny ? .51 : .76, 1, .22);
  if (wide) {
    // Draw across the bottom rim so the tongue visibly sticks out.
    ctx.beginPath(); ctx.moveTo(-2.05, 2.64);
    ctx.bezierCurveTo(-2.05, .37, 2.05, .37, 2.05, 2.64);
    ctx.bezierCurveTo(2.05, 6.68, -2.05, 6.68, -2.05, 2.64);
    ctx.fillStyle = tongue;
    withReliefTag(.87, false, () => ctx.fill());
    ctx.strokeStyle = shade(tongue, -.27); ctx.lineWidth = .45;
    withReliefTag(.49, false, () => ctx.stroke());
    iconStroke(ctx, () => {
      ctx.moveTo(0, 1.28); ctx.quadraticCurveTo(-.13, 2.09, 0, 2.94);
    }, shade(tongue, -.32), .36, .76, .56);
  }
}

function sweetMouth(ctx, o, style) {
  const rim = shade(o.mouth, -0.27);
  const cavity = shade(o.mouth, -0.49);
  const fill = (color, depth) => {
    ctx.closePath(); ctx.fillStyle = color;
    withReliefTag(depth, false, () => ctx.fill());
  };
  if (style === 'wobbleSmile') {
    iconStroke(ctx, () => {
      ctx.moveTo(-3.9, -.45); ctx.quadraticCurveTo(-3, -1.16, -2.43, .04);
      ctx.bezierCurveTo(-1, 2.03, .76, 1.42, 2.46, -.02);
      ctx.quadraticCurveTo(3.15, -.83, 3.8, -.18);
    }, o.mouth, 1.06, 1, .18);
    return;
  }
  if (style === 'riceClench') {
    ctx.beginPath(); ctx.moveTo(-4.69, .35);
    ctx.bezierCurveTo(-4.63, -2.95, 4.63, -2.95, 4.69, .35);
    ctx.bezierCurveTo(4.69, 3, -4.69, 3, -4.69, .35);
    fill('#fff7df', .81); ctx.strokeStyle = rim; ctx.lineWidth = .74;
    withReliefTag(.13, false, () => ctx.stroke());
    ctx.clip();
    for (const x of [-2.23, .06, 2.23]) iconStroke(ctx, () => {
      ctx.moveTo(x, -2); ctx.quadraticCurveTo(x - .37, -.35, x, 1.36);
    }, rim, .35, .83, .28);
    return;
  }
  if (style === 'berryBreath' || style === 'puddingWail') {
    const wail = style === 'puddingWail';
    ctx.beginPath();
    if (wail) {
      ctx.moveTo(-5, 2.4); ctx.bezierCurveTo(-4.85, -5.55, 4.85, -5.55, 5, 2.4);
      ctx.bezierCurveTo(4.25, 5.52, -4.25, 5.52, -5, 2.4);
    } else {
      ctx.moveTo(-2.45, .64); ctx.bezierCurveTo(-2.7, -3.6, 1.67, -3.29, 2.35, -.6);
      ctx.bezierCurveTo(3.57, 3.65, -1.98, 4.34, -2.45, .64);
    }
    fill(cavity, .04); ctx.lineWidth = .69; ctx.strokeStyle = rim;
    withReliefTag(.18, false, () => ctx.stroke()); ctx.clip();
    if (wail) icingDot(ctx, -.4, -3.03, 3.3, 1.28, '#fff7e7', -.08, .8);
    icingDot(ctx, .37, wail ? 3.84 : 2.48, wail ? 3.94 : 1.95, wail ? 2.12 : 1.32, o.tongue, -.14, .32);
    return;
  }
  if (style === 'sharkGrin') {
    ctx.beginPath(); ctx.moveTo(-4.45,-.42);
    ctx.bezierCurveTo(-4.45,-2.02,-2.7,-1.05,0,-1.05);
    ctx.bezierCurveTo(2.7,-1.05,4.45,-2.02,4.45,-.42);
    ctx.bezierCurveTo(4.45,4.12,-4.45,4.12,-4.45,-.42); fill(cavity,.13);
    ctx.save(); ctx.clip();
    icingDot(ctx, 0, 3.1, 2.9, 1.62, o.tongue, 0, 0.38);
    ctx.beginPath(); ctx.moveTo(-4, -1.9);
    for (let i = -3; i <= 3; i += 2) {
      const bottom = Math.abs(i) === 3 ? .36 : .95;
      ctx.bezierCurveTo(i-.88,bottom+.7,i+.88,bottom+.7,i+1,-1.9);
    }
    fill('#FFF8E9', 0.83); ctx.restore();
  } else if (style === 'zipLip') {
    iconStroke(ctx, () => {
      ctx.moveTo(-4.6, 0); ctx.lineTo(4.4, 0);
    }, rim, 0.78, 1, 0.19);
    iconStroke(ctx, () => {
      for (let x = -3.6; x < 3; x += 1.65) {
        ctx.moveTo(x, -0.85); ctx.lineTo(x, 0.85);
      }
    }, rim, 0.78, 1, 0.77);
    iconStroke(ctx, () => ctx.ellipse(4.7, 1.16, 0.78, 1.39, -0.48, 0, TAU), o.mouth, 0.72, 1, 0.89);
  } else if (style === 'songMouth') {
    // A lifted smile with a deep rounded opening and a small tongue.
    ctx.beginPath(); ctx.moveTo(-4.65, -2.06);
    ctx.bezierCurveTo(-4.9, -3.55, -2.75, -2.44, 0, -2.48);
    ctx.bezierCurveTo(2.75, -2.44, 4.9, -3.55, 4.65, -2.06);
    ctx.bezierCurveTo(4.2, 1.88, 2.49, 4.04, 0, 4.04);
    ctx.bezierCurveTo(-2.49, 4.04, -4.2, 1.88, -4.65, -2.06);
    fill(cavity, .10);
    ctx.save(); ctx.clip();
    icingDot(ctx, 0, -3.18, 4.32, 1.79, '#fff9ed', 0, .76);
    icingDot(ctx, .16, 3.63, 3.54, 2.53, o.tongue, -.09, .38);
    ctx.restore();
  } else if (style === 'crookedLip') {
    iconStroke(ctx, () => {
      ctx.moveTo(-4.1, 0.23); ctx.bezierCurveTo(-1.6, 1.8, 2.7, 1.3, 3.7, -1.8);
      ctx.moveTo(2.45, -2.12); ctx.quadraticCurveTo(3.8, -2.4, 4.58, -0.84);
    }, rim, 1.06, 1, 0.18);
  } else if (style === 'duckBill') {
    ctx.beginPath(); ctx.moveTo(-3.85, 0.28);
    ctx.bezierCurveTo(-4.5, -0.8, -2.48, -0.67, -1.43, -1.45);
    ctx.bezierCurveTo(0.57, -2.67, 1.31, -0.84, 3.21, -0.66);
    ctx.bezierCurveTo(5.44, -0.19, 2.95, 1.03, 2.27, 1.59);
    ctx.quadraticCurveTo(-0.54, 3.89, -3.85, 0.28);
    fill(mixHex(o.mouth, '#FFBF6A', 0.46), 0.84);
    iconStroke(ctx, () => {
      ctx.moveTo(-3.46, 0.32); ctx.quadraticCurveTo(0.08, 1.12, 3.58, 0.14);
    }, rim, 0.5, 1, 0.08);
  } else if (style === 'jamLick') {
    iconStroke(ctx, () => {
      ctx.moveTo(-3.69, -0.94); ctx.bezierCurveTo(-2.32, 2.38, 1.49, 2.33, 3.47, -0.45);
    }, o.mouth, 0.96);
    ctx.beginPath(); ctx.moveTo(0.43, 1.41);
    ctx.bezierCurveTo(0.5, -0.6, 3.09, -3.84, 4.32, -2.56);
    ctx.bezierCurveTo(5.84, -0.85, 3.3, 1.99, 0.43, 1.41);
    fill(o.tongue, 0.88);
    iconStroke(ctx, () => {
      ctx.moveTo(1.22, 1.04); ctx.quadraticCurveTo(1.94, 0.02, 2.98, -0.54);
    }, shade(o.tongue, -0.25), 0.38, 1, .39);
  } else if (style === 'heartGasp') {
    heartPath(ctx, 0, 0.35, 3.71); fill(cavity, 0.04);
    ctx.clip();
    icingDot(ctx, 0.39, 2.68, 2.6, 1.63, o.tongue, -0.16, 0.38);
  } else if (style === 'milkPaci') {
    ctx.beginPath(); ctx.moveTo(0, -1.34);
    ctx.bezierCurveTo(-5.82, -4.16, -4.36, 3.64, 0, 2.1);
    ctx.bezierCurveTo(4.36, 3.64, 5.82, -4.16, 0, -1.34);
    fill(o.mouth, 0.73);
    for (const x of [-2.6, 2.6]) icingDot(ctx, x, 0, 0.36, 0.38, rim, 0, 0.16);
    iconStroke(ctx, () => ctx.ellipse(0, 2, 1.61, 1.69, 0, 0, TAU), rim, 0.77, 1, 0.94);
    icingDot(ctx, 0, 0, 1.44, 1.26, shade(o.mouth, 0.71));
  } else if (style === 'batFangs') {
    ctx.beginPath(); ctx.moveTo(-3.97,-.3);
    ctx.bezierCurveTo(-3.97,-1.76,-2.3,-.72,0,-.72);
    ctx.bezierCurveTo(2.3,-.72,3.97,-1.76,3.97,-.3);
    ctx.bezierCurveTo(3.97,3.58,-3.97,3.58,-3.97,-.3);
    fill(cavity,.05); ctx.clip();
    icingDot(ctx, 0, 2.59, 2.32, 1.09, o.tongue, 0, 0.32);
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * 3.12, -1.14);
      ctx.bezierCurveTo(s * 3.04, 1.99, s * 1.46, 1.99, s * 1.38, -1.06);
      fill('#FFFBEF', 0.91);
    }
  } else {
    iconStroke(ctx, () => {
      ctx.moveTo(-3.2, -0.64); ctx.quadraticCurveTo(-1.32, 1.2, 0.43, 0.12);
    }, o.mouth, 0.93);
    icingDot(ctx, 2.48, 1.62, 3.63, 3.48, withAlpha(shade(o.mouth, 0.33), 0.88), 0, 0.91);
    iconStroke(ctx, () => ctx.ellipse(2.48, 1.62, 3.63, 3.48, 0, 0, TAU), o.mouth, 0.44, 1, 0.68);
    iconStroke(ctx, () => ctx.arc(2.48, 1.62, 2.44, 3.62, 4.48), '#FFFFFF', 0.66, 0.95, 1);
    icingDot(ctx, 4.57, 2.97, 0.43, 0.43, '#FFFFFF');
  }
}

function drawMouthByStyle(ctx, o, style) {
  const rnd = o.rnd;
  const K = 1.38;   // 手绘稿的小嘴偏大一点（46px ≈ 9.6 单位宽），这里按此放大
  ctx.save();
  ctx.scale(K, K);
  switch (style) {
    case 'berryBreath': case 'riceClench': case 'puddingWail': case 'wobbleSmile':
    case 'sharkGrin': case 'zipLip': case 'songMouth': case 'crookedLip':
    case 'duckBill': case 'jamLick': case 'heartGasp':
    case 'milkPaci': case 'batFangs': case 'gumPop':
      sweetMouth(ctx, o, style); break;
    case 'kittenMew': case 'lopBunnyMouth': case 'puppyPant':
    case 'bearMuzzle': case 'hamsterNibble': case 'foxSmile':
    case 'w': case 'wOpen': case 'blep':
      drawCatMouth(ctx, o, style); break;
    case 'fangSmile': case 'bunnyTooth': case 'bean': case 'whistle':
      mouthKawaii(ctx, o, style); break;
    case 'v': case 'caret': {
      // Keep the short sides, but soften the bend into a rounded tip.
      if (style === 'caret') { ctx.translate(0, 1.55); ctx.scale(1, -1); }
      ctx.lineCap = 'round';
      iconStroke(ctx, () => {
        ctx.moveTo(-2.35, -0.12);
        ctx.bezierCurveTo(-1.22, 0.62, -0.92, 1.67, 0, 1.67);
        ctx.bezierCurveTo(0.92, 1.67, 1.22, 0.62, 2.35, -0.12);
      }, o.mouth, 1.27);
      break;
    }
    case 'smile': case 'open': case 'openTongue': case 'tongue': case 'tinyO':
      drawSoftMouth(ctx, o, style); break;
    case 'o': case 'bigO': {
      const gasp = style === 'bigO';
      const w = gasp ? 2.86 : 1.78, h = gasp ? 3.39 : 1.92;
      ctx.translate(0, gasp ? 1.28 : 0.84);
      const rim = () => ctx.ellipse(0, 0, w, h, 0, 0, TAU);
      ctx.beginPath(); rim();
      ctx.fillStyle = shade(o.mouth, gasp ? -0.36 : -0.22);
      withReliefTag(0.06, false, () => ctx.fill());
      ctx.save(); ctx.clip();
      // A small arc inside the opening, never a detached highlight.
      icingDot(ctx, 0, h * 1.04, w * 1.04, h * (gasp ? 0.81 : 0.54), shade(o.mouth, 0.45), 0, 0.39);
      ctx.restore();
      iconStroke(ctx, rim, o.mouth, gasp ? 0.78 : 0.64, 1, 0.24);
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
      ctx.lineCap = 'round';
      iconStroke(ctx, () => {
        ctx.moveTo(-3.58, 1.75);
        ctx.bezierCurveTo(-2.97, -0.57, 2.97, -0.57, 3.58, 1.75);
      }, o.mouth, 1.31);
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
        withReliefTag(0.5, false, () => ctx.fill());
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
      ctx.lineCap = 'round';
      iconStroke(ctx, () => {
        ctx.moveTo(-3.57, 0.71);
        ctx.bezierCurveTo(-1.64, 1.57, 2.85, 1.96, 3.43, -0.94);
      }, o.mouth, 1.32);
      break;
    }
    case 'teeth': {
      // 一整排牙从上唇内侧露出，只在下缘留浅浅的齿尖起伏。
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-4.76, -1.02);
      ctx.bezierCurveTo(-5.02, -1.84, -4.56, -1.93, -3.73, -1.66);
      ctx.bezierCurveTo(-1.77, -1.12, 1.77, -1.12, 3.73, -1.66);
      ctx.bezierCurveTo(4.56, -1.93, 5.02, -1.84, 4.76, -1.02);
      ctx.bezierCurveTo(3.89, 1.64, 2.13, 2.64, 0, 2.64);
      ctx.bezierCurveTo(-2.13, 2.64, -3.89, 1.64, -4.76, -1.02);
      ctx.closePath();
      ctx.fillStyle = shade(o.mouth, -.46);
      withReliefTag(.08, false, () => ctx.fill());
      ctx.clip();
      icingDot(ctx, 0, 2.84, 2.81, 1.65, o.tongue, -.06, .36);
      ctx.beginPath();
      ctx.moveTo(-4.33, -2.2);
      ctx.quadraticCurveTo(-4.08, -.29, -2.08, -.04);
      ctx.quadraticCurveTo(-1.92, -.02, -1.82, -.18);
      ctx.bezierCurveTo(-1.64, .25, -.25, .46, 0, .12);
      ctx.bezierCurveTo(.25, .46, 1.64, .25, 1.82, -.18);
      ctx.quadraticCurveTo(1.92, -.02, 2.08, -.04);
      ctx.quadraticCurveTo(4.08, -.29, 4.33, -2.2);
      ctx.closePath();
      ctx.fillStyle = mixHex('#ffffff', o.mouth, .045);
      withReliefTag(.76, false, () => ctx.fill());
      ctx.restore();
      break;
    }
    case 'dot': {
      dot(ctx, 0, 0.6, 1.0, o.mouth, 0.95);
      break;
    }
    case 'pout': {
      // 撅嘴：两片小嘴唇向前嘟起，中间一条浅浅的唇缝
      const w = 2.4, h = 1.6;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-w, 0.2);
      ctx.quadraticCurveTo(-w * 0.45, -h * 0.9, 0, -h * 0.2);
      ctx.quadraticCurveTo(w * 0.45, -h * 0.9, w, 0.2);
      ctx.quadraticCurveTo(w * 0.55, h * 1.5, 0, h * 1.1);
      ctx.quadraticCurveTo(-w * 0.55, h * 1.5, -w, 0.2);
      ctx.closePath();
      ctx.fillStyle = withAlpha(shade(o.mouth, -0.08), 0.95);
      withReliefTag(0.35, false, () => ctx.fill());
      ctx.strokeStyle = withAlpha(shade(o.mouth, -0.45), 0.9);
      ctx.lineWidth = 0.8;
      withReliefTag(0.15, false, () => ctx.stroke());
      // 唇缝
      ctx.beginPath();
      ctx.moveTo(-w * 0.55, 0.35);
      ctx.quadraticCurveTo(0, 0.9, w * 0.55, 0.35);
      ctx.strokeStyle = withAlpha(shade(o.mouth, -0.55), 0.75);
      ctx.lineWidth = 0.55;
      withReliefTag(0.05, false, () => ctx.stroke());
      ctx.restore();
      break;
    }
    case 'wavyOpen': {
      // 波浪张嘴：哭闹/委屈时上下唇都在抖的粉色张嘴（参考 ref-mouth-16x）
      // 上下边都是波浪形，口腔粉色填充 + 深一号唇线描边，底部微微鼓起。
      const w = 3.3, h = 4.2;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      // 上唇：两个小波浪（左低、中高、右低）
      ctx.moveTo(-w, -0.2);
      ctx.quadraticCurveTo(-w * 0.5, -1.2, -w * 0.05, -0.5);
      ctx.quadraticCurveTo(w * 0.45, 0.2, w, -0.3);
      // 右侧向下
      ctx.quadraticCurveTo(w * 1.05, h * 0.5, w * 0.95, h * 0.85);
      // 下唇：波浪（中段向上鼓）
      ctx.quadraticCurveTo(w * 0.5, h * 1.15, w * 0.1, h * 0.8);
      ctx.quadraticCurveTo(-w * 0.35, h * 0.5, -w * 0.75, h * 0.9);
      ctx.quadraticCurveTo(-w * 1.05, h * 0.55, -w, -0.2);
      ctx.closePath();
      ctx.fillStyle = shade(o.mouth, -0.12);
      ctx.shadowColor = withAlpha(o.mouth, 0.4);
      ctx.shadowBlur = 1.2;
      withReliefTag(0.06, false, () => ctx.fill());
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = withAlpha(o.mouth, 0.95);
      withReliefTag(0.2, false, () => ctx.stroke());
      ctx.restore();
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
  withReliefTag(0.16, false, () => drawMouthByStyle(ctx, { ...o, rnd: o.rndMouth }, style));
  ctx.restore();
}

/* =========================================================
 * 腮红（手绘稿：一块粉色 + 里面三道白色斜杠，没有外挑猫须）
 * ========================================================= */
const SWEET_CHEEKS = new Set(['cloudCheek', 'pawCheek', 'rainbowCheek', 'bowCheek', 'moonCheek', 'laceCheek',
  'cherryCheek', 'waveCheek', 'whiskerCheek', 'quiltCheek']);

function sweetCheek(ctx, color, style, x, y, side, size, amount) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(side * size, size);
  ctx.globalAlpha *= clamp(amount * 1.13, 0, 1);
  const light = shade(color, 0.72);
  const shadow = shade(color, -0.13);
  const wash = (c, depth = 0.54) => {
    ctx.closePath(); ctx.fillStyle = c;
    withReliefTag(depth, false, () => ctx.fill());
  };
  if (style === 'cherryCheek') {
    for (const s of [-1, 1]) {
      iconStroke(ctx, () => {
        ctx.moveTo(0, -3.9); ctx.quadraticCurveTo(s, -1.4, s * 3, 0.9);
      }, shadow, 0.86, 1, 0.53);
      icingDot(ctx, s * 3, 1.3, 2.7, 2.55, color, 0, 0.57);
      icingDot(ctx, s * 3 - 0.64, 0.49, 0.61, 0.76, light, 0.5, 0.59);
    }
    icingDot(ctx, 2, -3.58, 2.24, 0.92, shadow, 0.2, 0.54);
  } else if (style === 'waveCheek') {
    for (const dy of [-2.25, 0.2, 2.65]) iconStroke(ctx, () => {
      ctx.moveTo(-6.8, dy); ctx.bezierCurveTo(-4.1, dy - 3.2, 2, dy + 3.2, 6.8, dy - 0.55);
    }, dy === 0.2 ? shadow : color, 1.38, 1, 0.53);
  } else if (style === 'whiskerCheek') {
    icingDot(ctx, -1.9, 0, 5.2, 3.5, color, -0.1, 0.52);
    for (const n of [-1, 0, 1]) iconStroke(ctx, () => {
      ctx.moveTo(0.14, n * 1.45); ctx.lineTo(n === 0 ? 8 : 6.7, n * 3.1);
    }, shadow, 1.06, 1, 0.58);
  } else if (style === 'quiltCheek') {
    for (const n of [-1, 0, 1]) {
      const d = n * 4.95, h = n === 0 ? 4.5 : 3;
      ctx.beginPath(); ctx.moveTo(d, -h); ctx.lineTo(d + 2.32, 0);
      ctx.lineTo(d, h); ctx.lineTo(d - 2.32, 0); wash(n === 0 ? shadow : color);
    }
  } else if (style === 'cloudCheek') {
    ctx.beginPath(); ctx.moveTo(-5.53, 2.84);
    ctx.bezierCurveTo(-9.65, 2.57, -7.67, -2.72, -4.46, -1.62);
    ctx.bezierCurveTo(-3.55, -5.57, 1.57, -5.02, 2.28, -2.1);
    ctx.quadraticCurveTo(5.85, -3.06, 5.96, -0.39);
    ctx.bezierCurveTo(9.42, 0.88, 6.15, 3.85, 3.19, 2.89);
    ctx.quadraticCurveTo(0.22, 4.39, -5.53, 2.84); wash(color);
    iconStroke(ctx, () => {
      ctx.moveTo(-3.1, -1.42); ctx.quadraticCurveTo(-2.3, -2.98, -0.75, -2.53);
    }, light, 0.86, 1, 0.65);
  } else if (style === 'pawCheek') {
    ctx.rotate(0.19);
    ctx.beginPath(); ctx.moveTo(-3.92, 2.38);
    ctx.bezierCurveTo(-4.35, 1, -1.42, -1.35, 0, -1.16);
    ctx.bezierCurveTo(2.89, -1.42, 6.97, 4.87, 1.03, 3.38);
    ctx.bezierCurveTo(-0.84, 2.72, -3.53, 4.8, -3.92, 2.38); wash(color);
    for (const n of [-3, -1, 1, 3]) {
      icingDot(ctx, n * 1.51, Math.abs(n) === 1 ? -2.97 : -1.03, 1.12, 1.5, color, n * 0.19, 0.56);
    }
  } else if (style === 'rainbowCheek') {
    const bands = [color, mixHex(color, '#FFE5A1', 0.68), mixHex(color, '#B6E3EF', 0.68)];
    bands.forEach((c, i) => iconStroke(ctx, () => {
      ctx.ellipse(0, 2.43, 6.83 - i * 1.98, 5.82 - i * 1.91, 0, Math.PI, TAU);
    }, c, 1.52, 1, 0.56));
  } else if (style === 'bowCheek') {
    ctx.rotate(-0.18);
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.bezierCurveTo(6.57 * s, -5.12, 7.2 * s, -3.81, 6.11 * s, 2.67);
      ctx.quadraticCurveTo(5.82 * s, 4.56, 0, 0); wash(color);
      iconStroke(ctx, () => {
        ctx.moveTo(s * 1.04, 0.14); ctx.lineTo(s * 3.91, -0.5);
      }, light, 0.66, 1, 0.49);
    }
    icingDot(ctx, 0, 0, 1.63, 1.72, shadow, 0, 0.62);
  } else if (style === 'moonCheek') {
    ctx.beginPath(); ctx.moveTo(0.15, -4.1);
    ctx.bezierCurveTo(8.63, -3.82, 5.11, 7.81, -2.54, 3.09);
    ctx.bezierCurveTo(1.53, 2.99, 2.43, -1.86, 0.15, -4.1); wash(color);
    starPathRounded(ctx, -3.35, -1.49, 3.14, 5, 0.51, 0.54); wash(color, 0.58);
    icingDot(ctx, -6.04, 1.99, 0.81, 0.81, color, 0, 0.58);
  } else {
    ctx.beginPath(); ctx.moveTo(-7.12, -0.71);
    ctx.bezierCurveTo(-7.16, -4.69, 7.02, -4.53, 7.12, -0.71);
    for (let i = 2; i >= -1; i--) {
      const edge = i * 3.56;
      ctx.bezierCurveTo(edge, 4.03, edge - 3.26, 4.69, edge - 3.56, -0.71);
    }
    wash(color);
    for (const n of [-3, -1, 1, 3]) icingDot(ctx, 1.78 * n, 0.49, 0.68, 0.89, light, 0, 0.44);
  }
  ctx.restore();
}

// Match the original smile at 100%, independent of expression and reactions.
export function blushStrength(state) {
  return state.blushStyle === 'none' ? 0 : clamp(.62 * (state.blushScale ?? 1), 0, 1.4);
}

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

    if (SWEET_CHEEKS.has(style)) {
      sweetCheek(ctx, o.blush, style, x, y, side, bs, a);
      continue;
    }
    if (['freckles', 'sakura', 'stitch'].includes(style)) {
      blushKawaii(ctx, o, style, x, y, bs, a);
      continue;
    }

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
      ctx.lineWidth = 1.45 * bs;
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const ang = t * Math.PI * 4.2;
        const r = t * L.blushRY * 1.45 * bs;
        const px = x + Math.cos(ang) * r;
        const py = y + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
      continue;
    }

    // ② 井字格纹：圆形粉色腮红 + 中间一个圆头「#」井字
    if (style === 'grid') {
      ctx.save();
      const gx = L.blushRX * 0.94 * bs;
      const gy = L.blushRY * 1.70 * bs;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, gx);
      gr.addColorStop(0, withAlpha(o.blush, clamp(0.55 + 0.35 * a, 0, 0.9)));
      gr.addColorStop(0.70, withAlpha(o.blush, clamp(0.5 + 0.32 * a, 0, 0.86)));
      gr.addColorStop(1, withAlpha(o.blush, 0));
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.ellipse(x, y, gx, gy, 0, 0, TAU);
      ctx.fill();
      // 井字：两竖两横，圆头粗线，只占圆心附近
      const hc = shade(o.blush, -0.30);
      ctx.strokeStyle = withAlpha(hc, clamp(0.62 + 0.25 * a, 0, 0.92));
      ctx.lineWidth = 1.05 * bs;
      ctx.lineCap = 'round';
      const off = 1.65 * bs;
      const hv = 4.0 * bs;
      const hh = 3.8 * bs;
      ctx.beginPath();
      for (const s of [-1, 1]) {
        ctx.moveTo(x + s * off, y - hv);
        ctx.lineTo(x + s * off, y + hv);
        ctx.moveTo(x - hh, y + s * off);
        ctx.lineTo(x + hh, y + s * off);
      }
      ctx.stroke();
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
  { id: 'freckles', names: names('星屑雀斑', '星屑雀斑', 'Stardust Freckles') },
  { id: 'sakura', names: names('樱花腮红', '櫻花腮紅', 'Blossom Blush') },
  { id: 'stitch', names: names('交叉绣腮红', '交叉繡腮紅', 'Cross Stitch') },
  { id: 'cloudCheek', names: names('棉云腮红', '棉雲腮紅', 'Cotton Clouds') },
  { id: 'pawCheek', names: names('肉垫腮红', '肉墊腮紅', 'Paw Pads') },
  { id: 'rainbowCheek', names: names('彩虹腮红', '彩虹腮紅', 'Pastel Rainbows') },
  { id: 'bowCheek', names: names('丝结腮红', '絲結腮紅', 'Ribbon Bows') },
  { id: 'moonCheek', names: names('星月腮红', '星月腮紅', 'Moon and Stars') },
  { id: 'laceCheek', names: names('蕾丝腮红', '蕾絲腮紅', 'Scalloped Lace') },
  { id: 'cherryCheek', names: names('樱桃腮红', '櫻桃腮紅', 'Twin Cherries') },
  { id: 'waveCheek', names: names('涟漪腮红', '漣漪腮紅', 'Ripples') },
  { id: 'whiskerCheek', names: names('猫须腮红', '貓鬚腮紅', 'Kitten Whiskers') },
  { id: 'quiltCheek', names: names('菱格腮红', '菱格腮紅', 'Harlequin') },
];

/* =========================================================
 * 眼镜款式
 * ========================================================= */
export const GLASSES_STYLES = [
  { id: 'round',  names: names('圆框', '圓框', 'Round') },
  { id: 'square', names: names('方框', '方框', 'Square') },
  { id: 'oval',   names: names('细长框', '細長框', 'Oval') },
  { id: 'mono',   names: names('单片眼镜', '單片眼鏡', 'Monocle') },
  { id: 'catFrame', names: names('猫眼翘框', '貓眼翹框', 'Cat Eye') },
  { id: 'heartFrame', names: names('甜心镜框', '甜心鏡框', 'Sweetheart') },
  { id: 'hexFrame', names: names('六角细框', '六角細框', 'Wire Hexagon') },
  { id: 'aviator', names: names('双梁飞行镜', '雙樑飛行鏡', 'Aviators') },
  { id: 'shades', names: names('复古墨镜', '復古墨鏡', 'Retro Shades') },
  { id: 'flowerFrame', names: names('雏菊花框', '雛菊花框', 'Daisy Frames') },
];

// 镜片以眼心为原点，外侧为正。鼻梁接在内缘，镜腿随外缘形状变化。
function drawFashionFrames(ctx, o, style) {
  const frame = o.glasses;
  const metal = style === 'hexFrame' || style === 'aviator';
  const width = metal ? 0.8 : style === 'shades' ? 1.95 : 1.45;
  const bar = path => iconStroke(ctx, path, frame, width, 1, 0.83);
  ctx.save(); ctx.translate(L.cx, L.eyeY);
  const gap = L.eyeDX - (style === 'flowerFrame' ? 9.35 : 10);
  bar(() => {
    ctx.moveTo(-gap, 0); ctx.quadraticCurveTo(0, -3.8, gap, 0);
    if (style === 'aviator') {
      ctx.moveTo(-L.eyeDX + 6.5, -7.65); ctx.lineTo(L.eyeDX - 6.5, -7.65);
    }
  });
  for (const side of [-1, 1]) {
    ctx.save(); ctx.translate(side * L.eyeDX, 0); ctx.scale(side, 1);
    ctx.beginPath(); ctx.moveTo(-10, 0);
    switch (style) {
      case 'catFrame':
        ctx.bezierCurveTo(-10, -8.5, -1, -7, 13.1, -10.1);
        ctx.bezierCurveTo(11.7, 13.3, -9.2, 12.7, -10, 0);
        break;
      case 'heartFrame':
        ctx.bezierCurveTo(-12.8, -8.7, -4.5, -11.2, 0, -6.7);
        ctx.bezierCurveTo(7, -13.1, 14, -5.3, 9, 2);
        ctx.quadraticCurveTo(6.5, 6, 0, 10.3); ctx.quadraticCurveTo(-8, 5, -10, 0);
        break;
      case 'hexFrame':
        ctx.lineTo(-5.6, -8.8); ctx.lineTo(5.6, -8.8); ctx.lineTo(10, 0);
        ctx.lineTo(5.6, 8.8); ctx.lineTo(-5.6, 8.8);
        break;
      case 'aviator':
        ctx.quadraticCurveTo(-10, -8.2, -5.6, -7.6);
        ctx.bezierCurveTo(4.2, -8, 11, -9.4, 10.5, -1);
        ctx.bezierCurveTo(10.4, 14.9, -8.7, 11.6, -10, 0);
        break;
      case 'shades':
        ctx.quadraticCurveTo(-11.6, -8.2, -8.6, -8.2); ctx.lineTo(10.8, -8.2);
        ctx.quadraticCurveTo(12.9, -8, 10.1, 2.9); ctx.quadraticCurveTo(9.2, 8, 4.5, 8);
        ctx.lineTo(-3.1, 8); ctx.quadraticCurveTo(-9.3, 8, -10, 0);
        break;
      case 'flowerFrame':
        ctx.beginPath(); ctx.moveTo(-9.35, 0);
        for (let i = 0; i < 8; i++) {
          ctx.quadraticCurveTo(-12.6, -5.22, -6.61, -6.61); ctx.rotate(TAU / 8);
        }
        break;
    }
    ctx.closePath();
    const glass = ctx.createLinearGradient(0, -9, 0, 10);
    const dark = style === 'shades', pilot = style === 'aviator';
    glass.addColorStop(0, withAlpha(mixHex(frame, '#232338', 0.7), dark ? 0.94 : pilot ? 0.55 : 0.16));
    glass.addColorStop(1, withAlpha(mixHex(frame, '#BDE8FF', 0.5), dark ? 0.6 : pilot ? 0.22 : 0.06));
    ctx.fillStyle = glass;
    withReliefTag(0.56, false, () => ctx.fill());
    ctx.strokeStyle = frame; ctx.lineWidth = width;
    withReliefTag(0.86, false, () => ctx.stroke());
    ctx.save(); ctx.clip();
    iconStroke(ctx, () => {
      ctx.moveTo(7.9, -7.6); ctx.lineTo(3.3, -2.2);
      ctx.moveTo(9.4, -5.4); ctx.lineTo(7.3, -2.9);
    }, '#FFFFFF', dark ? 1.5 : 0.84, 0.66, 0.57);
    ctx.restore();
    const hingeX = style === 'hexFrame' ? 9 : style === 'catFrame' || dark ? 11 : 10;
    bar(() => { ctx.moveTo(hingeX, -2); ctx.lineTo(15, -3.8); });
    icingDot(ctx, hingeX, -2, 0.75, 0.75, shade(frame, 0.65), 0, 0.97);
    ctx.restore();
  }
  ctx.restore();
}

function drawGlasses(ctx, o, rnd) {
  if (['catFrame', 'heartFrame', 'hexFrame', 'aviator', 'shades', 'flowerFrame'].includes(o.glassesStyle)) {
    return drawFashionFrames(ctx, o, o.glassesStyle);
  }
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
    withReliefTag(0.82, false, () => { for (const side of [-1, 1]) lens(side, r * 0.92, r * 0.80, false); });
  } else if (style === 'oval') {
    withReliefTag(0.82, false, () => { for (const side of [-1, 1]) lens(side, r * 1.02, r * 0.58, true); });
  } else if (style === 'mono') {
    withReliefTag(0.82, false, () => lens(-1, r * 1.02, r * 0.94, true));
    ctx.beginPath();
    ctx.moveTo(L.cx - dx - r * 0.7, y + r * 0.75);
    ctx.quadraticCurveTo(L.cx - dx - r * 1.4, y + r * 1.5, L.cx - dx - r * 0.9, y + r * 2.0);
    withReliefTag(0.82, false, () => ctx.stroke());
  } else {
    withReliefTag(0.82, false, () => { for (const side of [-1, 1]) lens(side, r, r * 0.88, true); });
  }

  if (style !== 'mono') {
    ctx.beginPath();
    ctx.moveTo(L.cx - dx + r * 0.95, y - 0.9);
    ctx.quadraticCurveTo(L.cx, y - 2.2, L.cx + dx - r * 0.95, y - 0.9);
    withReliefTag(0.82, false, () => ctx.stroke());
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
    withReliefTag(0.95, false, () => ctx.stroke());
  }
  ctx.restore();
}

/* =========================================================
 * 萌系装饰
 * ========================================================= */

/* ---------------- 配饰 / 特效：每个实例独立 ID ---------------- */

const ITEM_TINT = {
  crownPin: ['blush'], fishPin: ['tear'], mushroomPin: ['mouth'], butterflyPin: ['blush'],
  boltFx: ['mouth'], snowFx: ['tear'], fireFx: ['mouth'], orbitFx: ['blush'],
  bunnyClip: ['blush'], berryPin: ['mouth'], macaronPin: ['tear'],
  wishTrail: ['tear'], wingHeart: ['mouth'], sugarPaws: ['blush'],
  moonPin: ['highlight'], candyPin: ['blush'], leafClip: ['tear'],
  bubbles: ['tear'], petals: ['blush'], confetti: ['mouth', 'highlight', 'tear'],
  bow: ['blush'], flower: ['blush', 'mouth'], star: ['eye', 'highlight'],
  drop: ['tear'], sprout: ['blush'], cherry: ['blush'], ribbon: ['blush'],
  cloud: [],
  eyepatch: ['eye'], gauze: ['blush'], medpatch: ['blush'], bandaid: ['blush'],
  bell: [],
  anger: ['anger'], sweat: ['tear'], tears: ['tear'], sparkles: ['highlight'],
  hearts: ['mouth'], zzz: ['ink'], question: ['ink'], flush: ['blush'],
  notes: ['mouth'], dizzy: ['highlight'], exclaim: ['anger'], dots3: ['ink'],
  blushy: ['blush'], steam: ['blush'], shine: ['highlight'],
  gloom: [], gloomPink: ['blush'], snot: ['tear'],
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

/** 一个「带描边的形状」：先画 fill，再描一圈深棕边。
 *  tag 是浮雕高度（0 凹、0.5 平、1 凸）；不给时保持原来的整体凸起。 */
function iconShape(ctx, drawPath, fill, lw, tag) {
  ctx.beginPath();
  drawPath();
  if (fill) {
    // fill 会隐式闭合，stroke 不会；显式闭合让两者共用同一个外轮廓。
    ctx.closePath();
    ctx.fillStyle = fill;
    withReliefTag(tag == null ? 0.9 : tag, false, () => ctx.fill());
  }
  ctx.lineWidth = lw == null ? ICON_LW : lw;
  ctx.strokeStyle = withAlpha(ICON_INK, 0.92);
  withReliefTag(0.25, false, () => ctx.stroke());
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
  const layerKey = (ctx && ctx.canvas) || ctx;
  let layer = iconLayers.get(layerKey);
  if (!layer) {
    layer = document.createElement('canvas');
    iconLayers.set(layerKey, layer);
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
  const meta = ctx.__reliefMeta;
  let paintArg = paint;
  if (meta) {
    let reliefLayer = iconReliefLayers.get(layer);
    if (!reliefLayer) {
      reliefLayer = document.createElement('canvas');
      iconReliefLayers.set(layer, reliefLayer);
    }
    if (reliefLayer.width !== layer.width) reliefLayer.width = layer.width;
    if (reliefLayer.height !== layer.height) reliefLayer.height = layer.height;
    const reliefPaint = reliefLayer.getContext('2d');
    reliefPaint.setTransform(1, 0, 0, 1, 0, 0);
    reliefPaint.globalAlpha = 1;
    reliefPaint.globalCompositeOperation = 'source-over';
    reliefPaint.clearRect(0, 0, reliefLayer.width, reliefLayer.height);
    reliefPaint.save();
    reliefPaint.setTransform(ctx.getTransform());
    reliefPaint.lineCap = 'round';
    reliefPaint.lineJoin = 'round';
    paintArg = makeReliefContextProxy(paint, reliefPaint);
  }
  draw(paintArg);
  if (meta) paintArg.__reliefMeta.rel.restore();
  paint.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/** 圆头描边折线 / 曲线。tag 不给时是凹下去的描边槽。 */
function iconStroke(ctx, drawPath, color, lw, alpha, tag) {
  ctx.beginPath();
  drawPath();
  ctx.lineWidth = lw;
  ctx.strokeStyle = withAlpha(color, alpha == null ? 1 : alpha);
  withReliefTag(tag == null ? 0.25 : tag, false, () => ctx.stroke());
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
    withReliefTag(0.25, false, () => ctx.stroke());
    ctx.beginPath(); path();
    ctx.lineWidth = LW;
    ctx.strokeStyle = o.anger;
    withReliefTag(0.92, false, () => ctx.stroke());
    ctx.restore();
  };
  for (let k = 0; k < 4; k++) arc(k * Math.PI / 2);
  ctx.restore();
}

/** 一颗带描边的大水滴。tag 是水滴表面的凸起程度。 */
function iconDrop(ctx, x, y, r, color, squash, tag) {
  const sy = squash == null ? 1 : squash;
  iconShape(ctx, () => {
    ctx.moveTo(x, y - r * 2.25 * sy);
    ctx.quadraticCurveTo(x + r * 1.05, y - r * 0.55 * sy, x + r * 0.95, y + r * 0.42 * sy);
    ctx.bezierCurveTo(x + r * 0.88, y + r * 1.15 * sy, x - r * 0.88, y + r * 1.15 * sy, x - r * 0.95, y + r * 0.42 * sy);
    ctx.quadraticCurveTo(x - r * 1.05, y - r * 0.55 * sy, x, y - r * 2.25 * sy);
  }, color, undefined, tag == null ? 0.92 : tag);
  // 高光点
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y - r * 0.25 * sy, r * 0.20, r * 0.30 * sy, -0.35, 0, TAU);
  ctx.fillStyle = withAlpha('#FFFFFF', 0.85);
  withReliefTag(0.98, false, () => ctx.fill());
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
  iconShape(ctx, () => roundedStarPath(ctx, 79.6, 24.6, 4.15, 4, 0.34, 0.55), gold, undefined, 0.93);
  iconShape(ctx, () => roundedStarPath(ctx, 85.6, 20.2, 1.45, 4, 0.34, 0.7), gold, 0.42, 0.88);
  iconShape(ctx, () => roundedStarPath(ctx, 86.4, 31.0, 1.15, 4, 0.34, 0.7), gold, 0.42, 0.88);
  ctx.restore();
}

function decoHearts(ctx, o, rnd) {
  // 爱心：一颗大爱心 + 高光（参考图第五格）
  const pink = mixHex(o.mouth, '#F6A8B8', 0.5);
  ctx.save();
  iconShape(ctx, () => heartPath(ctx, 80.6, 25.4, 3.5), pink, undefined, 0.92);
  ctx.beginPath();
  ctx.ellipse(79.4, 23.9, 1.0, 0.62, -0.4, 0, TAU);
  ctx.fillStyle = withAlpha('#FFFFFF', 0.72);
  withReliefTag(0.98, false, () => ctx.fill());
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
    withReliefTag(0.25, false, () => ctx.stroke());
    ctx.beginPath(); path();
    ctx.lineWidth = 1.05;
    ctx.strokeStyle = withAlpha(col, 0.95);
    withReliefTag(0.92, false, () => ctx.stroke());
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
    withReliefTag(0.25, false, () => paint.stroke());
    paint.lineWidth = 2.15;
    paint.strokeStyle = col;
    withReliefTag(0.92, false, () => paint.stroke());
    // 与收笔留出透明空隙，避免圆点和钩的描边相碰。
    iconShape(paint, () => { paint.arc(cx, cy + ry * 2.35, 1.6, 0, TAU); }, col, 0.5, 0.92);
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

function decoGloom(ctx, o, rnd, pink) {
  // 紫色阴影 / 粉色阴影：两眼之间一片半透明椭圆 + 五道竖向阴影线。
  // 中心压在眼睛的中心轴（L.eyeY）上，尺寸收在两眼之间，不再顶到额头。
  // pink=true 时是粉色阴影，颜色跟着腮红调色板走；紫色阴影固定用灰紫色。
  const cx = L.cx, cy = L.eyeY;
  const rx = 12.0, ry = 4.4;
  const base = pink ? mixHex(o.blush, '#F6AEC6', 0.45) : '#8C79C2';
  const line = pink ? mixHex(o.blush, '#B4507A', 0.75) : '#3F3270';
  ctx.save();
  // 半透明椭圆底
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  ctx.fillStyle = withAlpha(base, pink ? 0.50 : 0.54);
  withReliefTag(0.5, false, () => ctx.fill());
  // 五道竖线：中间最长、两侧渐短，整体落在椭圆里
  const hs = [2.0, 3.1, 3.8, 3.1, 2.0];
  const xs = [-7.6, -3.8, 0, 3.8, 7.6];
  ctx.lineCap = 'round';
  ctx.strokeStyle = withAlpha(line, 0.85);
  ctx.lineWidth = 1.3;
  for (let i = 0; i < xs.length; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + xs[i], cy - hs[i]);
    ctx.lineTo(cx + xs[i], cy + hs[i]);
    withReliefTag(0.5, false, () => ctx.stroke());
  }
  ctx.restore();
}

function decoSnot(ctx, o, rnd) {
  // 流鼻涕：从鼻尖（两眼之间、嘴上方）垂下的两条细鼻涕丝，末端各挂一颗小水滴。
  // 细丝从上往下连进水滴顶端，水滴圆头朝下、去掉大高光，避免看起来像两片叶子。
  const col = mixHex(o.tear, '#A9E3C6', 0.55);
  const cx = L.cx;
  const drips = [
    { x: cx - 1.8, y0: 46.0, y1: 48.4, r: 0.95, sway: -0.5 },  // 左鼻孔，短
    { x: cx + 1.8, y0: 45.8, y1: 49.8, r: 1.2, sway: 0.5 },    // 右鼻孔，长
  ];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of drips) {
    const midY = d.y0 + (d.y1 - d.y0) * 0.45;
    const path = () => {
      // 细丝左边缘 + 圆底 + 右边缘（顶部不封口，像从鼻子里流出来）
      ctx.moveTo(d.x - 0.45, d.y0);
      ctx.bezierCurveTo(d.x - 0.55 + d.sway, midY, d.x - d.r * 0.9, d.y1 - d.r * 0.85, d.x - d.r, d.y1);
      ctx.bezierCurveTo(d.x - d.r * 1.08, d.y1 + d.r * 1.05, d.x + d.r * 1.08, d.y1 + d.r * 1.05, d.x + d.r, d.y1);
      ctx.bezierCurveTo(d.x + d.r * 0.9, d.y1 - d.r * 0.85, d.x + 0.55 + d.sway, midY, d.x + 0.45, d.y0);
    };
    ctx.beginPath(); path();
    ctx.fillStyle = withAlpha(col, 0.92);
    withReliefTag(0.78, false, () => ctx.fill());
    ctx.beginPath(); path();
    ctx.lineWidth = 0.42;
    ctx.strokeStyle = withAlpha(ICON_INK, 0.85);
    withReliefTag(0.22, false, () => ctx.stroke());
    // 一点很小的高光，只提亮不抢眼
    ctx.beginPath();
    ctx.ellipse(d.x - d.r * 0.34, d.y1 + d.r * 0.15, d.r * 0.15, d.r * 0.24, -0.3, 0, TAU);
    ctx.fillStyle = withAlpha('#FFFFFF', 0.65);
    withReliefTag(0.95, false, () => ctx.fill());
  }
  ctx.restore();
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
    withReliefTag(0.25, false, () => paint.stroke());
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
  ctx.lineWidth = 1.20; ctx.strokeStyle = withAlpha(ICON_INK, 0.38);
  withReliefTag(0.25, false, () => ctx.stroke());
  spiralPath(ctx, cx, cy, rx, ry, 2.4, makeRng(11), 0.16, 5);
  ctx.lineWidth = 0.72; ctx.strokeStyle = withAlpha(col, 0.95);
  withReliefTag(0.92, false, () => ctx.stroke());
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
  ctx.lineWidth = 2.9; ctx.strokeStyle = withAlpha(ICON_INK, 0.9);
  withReliefTag(0.25, false, () => ctx.stroke());
  ctx.beginPath(); body();
  ctx.lineWidth = 1.9; ctx.strokeStyle = col;
  withReliefTag(0.92, false, () => ctx.stroke());
  iconShape(ctx, () => { ctx.arc(x, 29.6, 1.55, 0, TAU); }, col, 0.5, 0.92);
  ctx.restore();
}

function decoDots3(ctx, o, rnd) {
  // 省略号：三个等大圆点（参考图省略号那格）
  const col = mixHex(o.anger, '#F3A6A6', 0.55);
  for (let i = 0; i < 3; i++) iconShape(ctx, () => { ctx.arc(74.6 + i * 4.0, 25.4, 1.55, 0, TAU); }, col, undefined, 0.92);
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
    withReliefTag(0.25, false, () => ctx.stroke());
    ctx.beginPath(); path();
    ctx.lineWidth = 0.85;
    ctx.strokeStyle = withAlpha(col, 0.95);
    withReliefTag(0.8, false, () => ctx.stroke());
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
    withReliefTag(0.9, false, () => ctx.stroke());
  }
  ctx.restore();
}

/* 糖霜系列：坐标相对图案中心。糖珠、夹心、描线各自写入高度图。 */
function icingDot(ctx, x, y, rx, ry, fill, tilt = 0, height = 0.98) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
  ctx.fillStyle = fill;
  withReliefTag(height, false, () => ctx.fill());
}

function sweetPin(ctx, o, sid, cx, scale) {
  ctx.save();
  ctx.translate(cx, L.eyeY);
  ctx.scale(scale, scale);
  if (sid === 'crownPin') {
    iconShape(ctx, () => {
      ctx.moveTo(-4.7, 3.6); ctx.lineTo(-6, -3.4); ctx.lineTo(-2.46, -0.64);
      ctx.lineTo(0, -5.1); ctx.lineTo(2.46, -0.64); ctx.lineTo(6, -3.4); ctx.lineTo(4.7, 3.6);
    }, '#FFCE66', 0.55, .76);
    iconShape(ctx, () => roundRectPath(ctx, -5, 2.24, 10, 2, 0.9), '#FFE8A7', 0.5);
    for (const n of [-1, 0, 1]) iconShape(ctx, () => ctx.arc(n * 6, n ? -3.4 : -5.1, 0.93, 0, TAU), o.blush, 0.42);
    icingDot(ctx, 0, 0.98, 1.32, 1.65, o.blush);
  } else if (sid === 'fishPin') {
    iconShape(ctx, () => {
      ctx.moveTo(2, 0); ctx.quadraticCurveTo(7.8, -6.57, 6, 0); ctx.quadraticCurveTo(7.8, 6.57, 2, 0);
    }, shade(o.tear, -0.18), 0.54, .72);
    iconShape(ctx, () => ctx.ellipse(-1.49, 0, 5.1, 3.92, 0, 0, TAU), o.tear, 0.55);
    icingDot(ctx, -4.2, -0.44, 0.7, 0.8, ICON_INK);
    iconShape(ctx, () => {
      ctx.moveTo(-0.8, 0); ctx.bezierCurveTo(2.4, -3.6, 2.6, 4, -0.8, 0);
    }, shade(o.tear, 0.62), 0.41, .98);
  } else if (sid === 'mushroomPin') {
    iconShape(ctx, () => roundRectPath(ctx, -3.29, -1.3, 6.58, 6.46, 2.68), '#FFF1D6', 0.57, .72);
    for (const s of [-1, 1]) icingDot(ctx, s * 1.41, 2.55, 0.48, 0.71, ICON_INK);
    iconShape(ctx, () => {
      ctx.moveTo(-5.82, 0.46); ctx.bezierCurveTo(-6.45, -7.65, 5.94, -8.25, 5.82, 0.46);
      ctx.quadraticCurveTo(0, 1.8, -5.82, 0.46);
    }, o.mouth, 0.6);
    for (const n of [-1, 0, 1]) icingDot(ctx, n * 3.44, n ? -1.47 : -3.36, n ? 0.86 : 1.21, 1, '#FFF4E7');
  } else if (sid === 'butterflyPin') {
    for (const s of [-1, 1]) {
      iconShape(ctx, () => ctx.ellipse(s * 3, 2, 2.26, 2.97, -s * 0.57, 0, TAU), shade(o.blush, 0.4), 0.54, .71);
      iconShape(ctx, () => ctx.ellipse(s * 3.36, -2.18, 2.65, 4.16, s * 0.86, 0, TAU), o.blush, 0.54);
      icingDot(ctx, s * 4.2, -2.87, 1, 1.32, shade(o.blush, 0.73), s * 0.81);
      iconStroke(ctx, () => { ctx.moveTo(0, -1.4); ctx.quadraticCurveTo(0, -4.9, s * 1.89, -5.3); }, ICON_INK, 0.55, 1, .73);
    }
    iconShape(ctx, () => ctx.ellipse(0, 0.4, 1.01, 3.25, 0, 0, TAU), '#FFE88F', 0.57);
  } else if (sid === 'bunnyClip') {
    const fur = shade(o.blush, 0.58);
    for (const s of [-1, 1]) {
      const tilt = s * (s < 0 ? 0.42 : 0.2);
      iconShape(ctx, () => ctx.ellipse(s * 2.1, -2.6, 1.52, 3.1, tilt, 0, TAU), fur, 0.5, 0.76);
      icingDot(ctx, s * 2.1, -2.6, 0.69, 1.96, o.blush, tilt, 0.52);
    }
    iconShape(ctx, () => {
      ctx.moveTo(-4.8, 2);
      ctx.bezierCurveTo(-4.8, -3.1, 4.6, -3.4, 4.8, 1.9);
      ctx.bezierCurveTo(5.1, 6.6, -5.2, 6.5, -4.8, 2);
    }, fur, 0.54);
    for (const s of [-1, 1]) {
      icingDot(ctx, s * 1.84, 1.5, 0.41, 0.59, ICON_INK, 0, 0.26);
      icingDot(ctx, s * 3, 2.52, 0.88, 0.48, o.blush);
      iconStroke(ctx, () => {
        ctx.moveTo(0, 2.15); ctx.quadraticCurveTo(s * 0.39, 2.98, s * 0.94, 2.37);
      }, ICON_INK, 0.36);
    }
  } else if (sid === 'berryPin') {
    iconShape(ctx, () => {
      ctx.moveTo(0, 5.65);
      ctx.bezierCurveTo(-2.2, 5.55, -6.5, -0.56, -4.1, -2.8);
      ctx.bezierCurveTo(-2.35, -4.4, 2.81, -4.35, 4.22, -2.52);
      ctx.bezierCurveTo(6.11, -0.1, 2.33, 5.65, 0, 5.65);
    }, o.mouth, 0.54, 0.8);
    for (const [x, y] of [[-2.85, 0], [0, 0.22], [2.75, 0], [-1.42, 2.1], [1.43, 2], [0, 3.89]]) {
      icingDot(ctx, x, y, 0.31, 0.55, '#FFF4BB', -x * 0.12, 0.44);
    }
    iconShape(ctx, () => {
      ctx.moveTo(-0.25, -4.24);
      ctx.quadraticCurveTo(0.2, -6.98, 1.37, -5.61);
      ctx.lineTo(0.88, -4.02);
      ctx.bezierCurveTo(4.55, -4.42, 5.3, -1.27, 1.05, -2.64);
      ctx.quadraticCurveTo(-0.08, 0.42, -1.19, -2.6);
      ctx.bezierCurveTo(-5.71, -1.34, -4.01, -4.73, -0.25, -4.24);
    }, '#ACDBA4', 0.46, 0.98);
    icingDot(ctx, -2, -1.34, 0.74, 0.34, '#FFF9F5', -0.52);
  } else {
    // 马卡龙的两片酥壳夹着一圈波浪奶油。
    iconShape(ctx, () => roundRectPath(ctx, -5.36, -1.38, 10.72, 2.76, 1.38), '#FFF4D9', 0.46, 0.64);
    for (const s of [-1, 1]) {
      ctx.save(); ctx.scale(1, s);
      iconShape(ctx, () => {
        ctx.moveTo(-5.6, -1.55);
        ctx.bezierCurveTo(-5.5, -5.88, 5.25, -6.16, 5.6, -1.55);
        ctx.quadraticCurveTo(5.88, -0.43, 4.4, -0.87);
        for (let i = 4; i > -4; i -= 2) ctx.quadraticCurveTo(i - 0.6, -0.23, i - 1.6, -0.87);
        ctx.quadraticCurveTo(-5.82, -0.25, -5.6, -1.55);
      }, s > 0 ? o.tear : shade(o.tear, -0.12), 0.49);
      ctx.restore();
    }
    iconStroke(ctx, () => {
      ctx.moveTo(-3.25, -2.63); ctx.quadraticCurveTo(-2.67, -3.24, -1.44, -3.39);
    }, '#FFFFFF', 0.61, 0.95, 1);
    icingDot(ctx, -0.31, -3.48, 0.31, 0.31, '#FFFFFF');
  }
  ctx.restore();
}

function sweetFx(ctx, o, sid) {
  ctx.save();
  ctx.translate(L.cx, L.eyeY);
  if (sid === 'boltFx') {
    iconShape(ctx, () => {
      ctx.moveTo(-0.6, -5.4); ctx.lineTo(4.2, -5.4); ctx.lineTo(0.84, -0.9);
      ctx.lineTo(4.3, -0.9); ctx.lineTo(-2.92, 5.88); ctx.lineTo(-1.1, 1.12); ctx.lineTo(-4.35, 1.12);
    }, mixHex(o.mouth, '#FFDA51', 0.56), 0.68);
    for (const s of [-1, 1]) iconStroke(ctx, () => {
      ctx.moveTo(s * 4.7, s * 2.5); ctx.lineTo(s * 6.2, s * 3.9);
    }, o.mouth, 0.95, 1, 0.88);
  } else if (sid === 'snowFx') {
    for (let i = 0; i < 6; i++) {
      iconStroke(ctx, () => {
        ctx.moveTo(0, 0); ctx.lineTo(0, -5.62);
        ctx.moveTo(-1.42, -4.28); ctx.lineTo(0, -2.93); ctx.lineTo(1.42, -4.28);
      }, mixHex(o.tear, '#5288C4', 0.34), 1.03, 1, 0.87);
      ctx.rotate(TAU / 6);
    }
    iconShape(ctx, () => ctx.arc(0, 0, 1.57, 0, TAU), shade(o.tear, 0.61), 0.35);
  } else if (sid === 'fireFx') {
    iconShape(ctx, () => {
      ctx.moveTo(-3.85, -2.53); ctx.quadraticCurveTo(-3, -0.9, -2.17, -0.62);
      ctx.quadraticCurveTo(0.21, -2.2, -0.96, -6.22); ctx.quadraticCurveTo(3, -4.4, 2.58, -0.46);
      ctx.lineTo(4.16, -1.85); ctx.bezierCurveTo(7.53, 7.96, -7.49, 8.37, -3.85, -2.53);
    }, o.mouth, 0.53);
    ctx.beginPath(); ctx.moveTo(0.41, -1.3); ctx.bezierCurveTo(7, 6.7, -6.78, 6.62, 0.41, -1.3);
    ctx.fillStyle = '#FFE486'; withReliefTag(0.98, false, () => ctx.fill());
  } else if (sid === 'orbitFx') {
    ctx.rotate(-0.35);
    const ring = (start, end, height) => iconStroke(ctx, () => ctx.ellipse(0, 0, 7.1, 2.16, 0, start, end),
      shade(o.blush, -0.24), 1.04, 1, height);
    ring(Math.PI, TAU, .69);
    iconShape(ctx, () => ctx.arc(0, 0, 4.29, 0, TAU), o.blush, 0.55);
    icingDot(ctx, -1.57, -1.7, 1.44, 0.7, shade(o.blush, 0.65), -0.32);
    ring(0, Math.PI, .98);
    icingDot(ctx, 5.76, -3.09, 1.03, 1.03, shade(o.blush, -0.18));
  } else if (sid === 'wingHeart') {
    for (const s of [-1, 1]) {
      ctx.save(); ctx.scale(s, 1);
      iconShape(ctx, () => {
        ctx.moveTo(2.4, -1.12);
        ctx.bezierCurveTo(4, -1.04, 7.65, -4.98, 7.42, -2.47);
        ctx.quadraticCurveTo(7.27, -1.04, 5.86, -0.39);
        ctx.quadraticCurveTo(7.08, 1.03, 4.88, 1.36);
        ctx.quadraticCurveTo(5.25, 3.44, 2.02, 2.03);
      }, shade(o.mouth, 0.85), 0.45, 0.74);
      ctx.restore();
    }
    iconShape(ctx, () => {
      ctx.moveTo(0, 3.74);
      ctx.bezierCurveTo(-7.53, -0.56, -2.65, -5.82, 0, -2.02);
      ctx.bezierCurveTo(2.66, -5.95, 7.43, -0.74, 0, 3.74);
    }, o.mouth, 0.53);
    icingDot(ctx, -1.88, -1.64, 0.44, 0.78, '#FFFFFF', 0.58);
  } else if (sid === 'wishTrail') {
    for (const dy of [0, 1.9]) {
      const trail = () => {
        ctx.moveTo(-7 + dy, 2.9 + dy * 0.39);
        ctx.quadraticCurveTo(-4.1, -1.55 + dy, 2.6, -1.55 + dy);
      };
      iconStroke(ctx, trail, ICON_INK, 1.45, 0.9);
      iconStroke(ctx, trail, dy ? shade(o.tear, 0.55) : o.tear, 0.76, 1, 0.78);
    }
    ctx.translate(3.15, -0.57); ctx.rotate(0.25);
    iconShape(ctx, () => {
      ctx.moveTo(0, -3.8);
      for (let i = 0; i < 4; i++) {
        ctx.bezierCurveTo(0.92, -3.8, 0.49, -1.16, 2.65, -0.81);
        ctx.quadraticCurveTo(3.8, -0.59, 3.8, 0);
        ctx.rotate(Math.PI / 2);
      }
    }, '#FFE69B', 0.46);
    icingDot(ctx, -0.72, -0.69, 0.5, 0.5, '#FFFFFF');
    icingDot(ctx, -8.3, 0.85, 0.61, 0.61, o.tear);
  } else {
    for (const [x, y, k, a] of [[-3.16, 1.36, 0.8, -0.36], [2.46, -1.12, 1, 0.34]]) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.scale(k, k);
      iconShape(ctx, () => {
        ctx.moveTo(-2.19, 1.88);
        ctx.bezierCurveTo(-2.68, 0.59, -0.48, -1.61, 0.53, -0.84);
        ctx.bezierCurveTo(1.9, -0.04, 3.31, 2.97, 0.82, 2.36);
        ctx.quadraticCurveTo(0, 2.02, -0.88, 2.39);
        ctx.quadraticCurveTo(-1.86, 2.68, -2.19, 1.88);
      }, o.blush, 0.39);
      for (const n of [-1, 0, 1]) {
        iconShape(ctx, () => ctx.ellipse(2.04 * n, n ? -1.41 : -2.59, 0.71, 0.98, n * 0.39, 0, TAU), o.blush, 0.35);
      }
      icingDot(ctx, -0.8, 0.63, 0.28, 0.48, '#FFFFFF', 0.51);
      ctx.restore();
    }
  }
  ctx.restore();
}

/* ---------------- 装饰层：小配饰 ---------------- */

// Pocket charms use their own enamel colour rather than recolouring the face palette.
const pocketPins = [
  ['kittenPin','奶橘猫','奶橘貓','Tabby','#FFBD76'],
  ['puppyPin','垂耳汪','垂耳汪','Floppy Pup','#C48861'],
  ['teddyPin','蜂蜜熊','蜂蜜熊','Honey Bear','#E2A577'],
  ['pandaPin','糯米熊猫','糯米熊貓','Mochi Panda','#605568'],
  ['hammyPin','瓜子仓鼠','瓜子倉鼠','Hamster','#F6C48D'],
  ['foxPin','枫糖狐','楓糖狐','Maple Fox','#FF945F'],
  ['frogPin','青柠蛙','青檸蛙','Lime Frog','#A6DF95'],
  ['duckPin','蛋黄鸭','蛋黃鴨','Custard Duck','#FFDA72'],
  ['penguinPin','冰沙企鹅','冰沙企鵝','Sorbet Penguin','#7AAFD8'],
  ['sealPin','小海豹','小海豹','Baby Seal','#CBEAF4'],
  ['axolotlPin','樱花六角龙','櫻花六角龍','Axolotl','#FF90AB'],
  ['beePin','蜜糖蜂','蜜糖蜂','Honeybee','#FFD76E'],
  ['pawCharm','棉花糖爪','棉花糖爪','Marshmallow Paw','#FF94AD'],
  ['flanCharm','焦糖布丁','焦糖布丁','Caramel Flan','#FFDF85'],
  ['cakeCharm','莓莓纸杯糕','莓莓紙杯糕','Berry Cupcake','#F39BBE'],
  ['sodaCharm','星冰汽水','星冰汽水','Star Soda','#79DADE'],
  ['popCharm','双层冰棒','雙層冰棒','Ice Pop','#FF94AC'],
  ['strawHatCharm','小草帽','小草帽','Straw Hat','#F18AA0'],
  ['loveCharm','天使爱心','天使愛心','Angel Heart','#FF84A6'],
  ['rainCharm','彩虹软云','彩虹軟雲','Rainbow Puff','#FA92B3'],
].map(([id,cn,tw,en,tint])=>({id,names:names(cn,tw,en),tint}));
const pocketColors = new Map(pocketPins.map(p=>[p.id,p.tint]));

// Isolate one item on its normal rendering layer. Fades should not dominate the crop.
let thumbnailSource;
export function drawItemThumbnail(canvas, kind, sid) {
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  ctx.clearRect(0, 0, size, size);
  if (kind === 'acc' && pocketColors.has(sid)) {
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.setTransform(size/16, 0, 0, size/16, size/2, size/2 - L.eyeY * size/16);
    drawPocketPin(ctx, {sid}, 0, 1);
    ctx.restore();
    return;
  }
  const side = 512;
  if (!thumbnailSource) {
    thumbnailSource = document.createElement('canvas');
    thumbnailSource.width = thumbnailSource.height = side;
    thumbnailSource.getContext('2d', {willReadFrequently:true});
  }
  const fx = kind === 'fx';
  renderFace(thumbnailSource, {extras: fx ? [sid] : [], accessories: fx ? [] : [sid]},
    {layer: fx && isBandFx(sid) ? 'band' : 'deco'});
  const pixels = thumbnailSource.getContext('2d').getImageData(0,0,side,side).data;
  let left=side, top=side, right=-1, bottom=-1;
  for (let i=3; i<pixels.length; i+=4) {
    if (pixels[i] < 8) continue;
    const x=(i>>2)%side, y=Math.floor((i>>2)/side);
    left=Math.min(left,x); top=Math.min(top,y);
    right=Math.max(right,x); bottom=Math.max(bottom,y);
  }
  if (right < left) return;
  const extent = Math.max(right-left+1,bottom-top+1)*1.18;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(thumbnailSource,(left+right+1-extent)/2,(top+bottom+1-extent)/2,extent,extent,0,0,size,size);
}

function drawPocketPin(ctx, it, cx, scale) {
  const id=it.sid, color=it.color || pocketColors.get(id);
  const milk='#FFF9EB', pink='#FF9CB0', gold='#FFBF56', ink=ICON_INK;
  ctx.save(); ctx.translate(cx,L.eyeY); ctx.scale(scale,scale);
  const oval=(x,y,w,h,fill,a=0)=>iconShape(ctx,()=>ctx.ellipse(x,y,w,h,a,0,TAU),fill,.49);
  const dot=(x,y,w,h,fill,a=0)=>icingDot(ctx,x,y,w,h,fill,a);
  const rect=(x,y,w,h,r,fill)=>iconShape(ctx,()=>roundRectPath(ctx,x,y,w,h,r),fill,.48);
  const shape=(fill,fn)=>iconShape(ctx,fn,fill,.49);
  const line=(fn,w=.38,col=ink)=>iconStroke(ctx,fn,col,w,1,.35);
  const sides=[-1,1];
  function face(y,mode='smile',gap=2.1){
    for(const s of sides){
      dot(s*gap,y,.49,.65,ink); dot(s*gap-.11,y-.22,.14,.14,'#FFFFFF');
      dot(s*(gap+.87),y+.9,.7,.36,pink);
    }
    if(mode==='beak') oval(0,y+.82,1.12,.63,gold);
    else if(mode==='nose'){
      dot(0,y+.4,.53,.36,ink);
      line(()=>{ctx.moveTo(-1,y+1);ctx.quadraticCurveTo(-.5,y+1.65,0,y+.7);ctx.quadraticCurveTo(.5,y+1.65,1,y+1);});
    } else line(()=>{ctx.moveTo(-.68,y+.55);ctx.quadraticCurveTo(0,y+1.5,.68,y+.55);});
  }
  switch(id){
    case 'kittenPin': case 'foxPin':
      shape(color,()=>{
        ctx.moveTo(-5.45,-.8);ctx.quadraticCurveTo(-6,-8,-4,-5.4);ctx.lineTo(-1.9,-3.5);
        ctx.quadraticCurveTo(0,-4,1.9,-3.5);ctx.lineTo(4,-5.4);ctx.quadraticCurveTo(6,-8,5.45,-.8);
        ctx.bezierCurveTo(7.8,7,-7.8,7,-5.45,-.8);
      });
      for(const s of sides){
        dot(s*4.3,-3.44,.55,1.08,pink,s*.32);
        if(id==='foxPin')dot(s*2.2,2,2.97,1.57,milk,-s*.38);
        else for(const y of [1,2])line(()=>{ctx.moveTo(s*4,y);ctx.lineTo(s*6.3,y+(y-1.5)*.8);},.31);
      }
      if(id==='kittenPin')for(const s of [-1,0,1])dot(s*1.03,-2.56,.3,s ? .64 : .95,shade(color,-.32));
      face(.25,'nose');break;
    case 'puppyPin':
      // Floppy ears hang outside the cheeks, with a narrow root and a rounded tip.
      oval(0,0,5.18,4.65,milk);
      for(const s of sides){
        shape(color,()=>{
          ctx.moveTo(s*3.16,-3.64);
          ctx.bezierCurveTo(s*5.7,-4.55,s*6.53,-.92,s*6.95,1.31);
          ctx.bezierCurveTo(s*7.52,4.47,s*3.91,4.36,s*4.04,1.7);
          ctx.quadraticCurveTo(s*4.49,-1.51,s*3.16,-3.64);
        });
        dot(s*5.49,1.88,.44,.78,shade(color,.35),s*.24);
        dot(s*1.95,-.11,.51,.69,ink); dot(s*1.95-.12,-.34,.15,.15,milk);
        dot(s*2.82,1,.67,.37,pink);
      }
      dot(0,2.04,.66,.86,'#FF8399');
      dot(0,.6,.74,.52,ink);
      line(()=>{ctx.moveTo(-1.27,1.31);ctx.quadraticCurveTo(-.67,2.08,0,.94);ctx.quadraticCurveTo(.67,2.08,1.27,1.31);});
      break;
    case 'hammyPin': case 'teddyPin': case 'pandaPin': {
      const panda=id==='pandaPin', ham=id==='hammyPin';
      for(const s of sides){oval(s*3.72,-3.16,1.94,1.9,color);if(!panda)dot(s*3.72,-3.16,1,1,pink);}
      oval(0,.52,5.48,4.57,panda?milk:color);
      if(panda)for(const s of sides)dot(s*2.17,.14,1.26,1.6,color,s*.53);
      if(!panda)dot(0,1.84,ham?4.58:1.79,ham?2.88:1.42,milk);
      face(.25,'nose');
      if(ham){oval(0,3.62,1.02,1.93,'#96817D',.36);dot(-.05,3.6,.21,1.5,milk,.36);for(const s of sides)oval(s*1.26,3.44,.8,.68,milk);}
      break;
    }
    case 'frogPin':
      oval(0,.86,5.72,3.97,color);
      for(const s of sides){oval(s*3,-2.45,2.1,2.19,color);dot(s*3,-2.55,1.45,1.51,milk);dot(s*3,-2.6,.71,.88,ink);dot(s*3.67,1.26,.88,.5,pink);}
      line(()=>{ctx.moveTo(-2,.8);ctx.quadraticCurveTo(0,2.6,2,.8);});break;
    case 'duckPin': case 'penguinPin':
      if(id==='duckPin')oval(.32,-4.3,.78,1.68,color,.66);
      oval(0,.1,5.28,5.08,color);
      if(id==='penguinPin')for(const s of sides)dot(s*1.49,.94,2.91,3.6,milk);
      face(.05,'beak'); break;
    case 'sealPin':
      for(const s of sides)oval(s*4.83,2.74,1.79,1.02,color,-s*.63);
      oval(0,-.18,5.42,4.37,color); dot(0,1,2,1.5,milk);face(-.55,'nose');
      for(const s of sides)for(const y of [1,1.9])line(()=>{ctx.moveTo(s*2.44,y);ctx.lineTo(s*5.86,y+.4);},.3);break;
    case 'axolotlPin':
      for(const s of sides)for(const j of [-1,0,1])oval(s*(j?5.1:5.56),j*2.38,2.08,.96,color,s*j*.77);
      oval(0,0,5.1,3.84,shade(color,.68));face(-.15);break;
    case 'beePin':
      for(const s of sides){oval(s*4,-2,2.02,2.91,'#CBF0FF',-s*.77);oval(s*1.29,-3.79,.64,.72,ink);}
      oval(0,.68,4.7,4.29,color);dot(0,3.14,3.42,.6,ink);face(-.35);break;
    case 'pawCharm':
      oval(0,1.47,5.19,3.94,milk);for(const s of sides)for(const j of [0,1]){
        const x=s*(j?4.46:1.66),y=j?-1.65:-3.59;
        oval(x,y,1.7,2.16,milk,s*.36);dot(x,y,.92,1.25,color,s*.36);
      }
      dot(0,1.82,3.18,2.16,color);dot(-.95,1.12,.68,.34,milk,-.34);break;
    case 'flanCharm':
      oval(0,3.65,6.16,1.64,milk);
      shape(color,()=>{ctx.moveTo(-3.64,-2.8);ctx.lineTo(3.64,-2.8);ctx.lineTo(5,3);ctx.quadraticCurveTo(0,5,-5,3);});
      oval(0,-2.8,3.76,1.14,'#BF6848');dot(0,-3.65,2,.8,milk);oval(.38,-4.75,1.14,1.12,'#FF6178');face(.68);break;
    case 'cakeCharm':
      shape(color,()=>{ctx.moveTo(-5,-.45);ctx.lineTo(5,-.45);ctx.lineTo(3.55,4.55);ctx.quadraticCurveTo(0,5.6,-3.55,4.55);});
      for(const j of [-1,1,0])oval(j*3,j?-1.24:-2.43,2.46,2.04,milk);
      oval(0,-4.74,1.51,1.37,'#F46B8B');dot(-.4,-5,.4,.29,milk);face(1.72,'smile',1.64);break;
    case 'sodaCharm':
      line(()=>{ctx.moveTo(1,-2);ctx.lineTo(2,-5.56);ctx.lineTo(4,-6);},1.03);
      rect(-4,-3,8,8.7,1.7,color);rect(-4.67,-3.52,9.34,1.54,.75,milk);
      for(const x of [-2.4,0,2.4])dot(x,x?3.83:4.4,.62,.62,ink);face(.11,'smile',1.64);break;
    case 'popCharm':
      rect(-.9,1,1.8,5.23,.8,'#EABA83');rect(-4,-5.7,8,9.22,2.2,color);
      rect(-4,-5.7,8,3.85,1.8,milk);dot(1,-1.9,.65,1.19,milk);face(.56,'smile',1.73);break;
    case 'strawHatCharm':
      oval(0,1.68,6.75,2.5,'#FFE4A0');rect(-4.37,-4.4,8.74,6.27,2.4,'#FFE4A0');rect(-4.49,-.9,8.98,2.66,.93,color);
      for(let i=0;i<5;i++)dot(3.36+Math.cos(i*TAU/5),.5+Math.sin(i*TAU/5),.78,.78,milk);dot(3.36,.5,.63,.63,gold);break;
    case 'loveCharm':
      for(const s of sides)for(let j=2;j>=0;j--)oval(s*(4.89-j*.72),-1.54+j*1.55,2.56-j*.25,.99,milk,-s*.54);
      shape(color,()=>{ctx.moveTo(0,4.76);ctx.bezierCurveTo(-10,-2,-2,-7,0,-2.88);ctx.bezierCurveTo(2,-7,10,-2,0,4.76);});dot(-2,-2,.8,.45,milk,-.65);break;
    case 'rainCharm':
      [color,gold,'#93DAC6'].forEach((col,i)=>line(()=>ctx.arc(0,1.3,5.55-i*1.51,Math.PI,TAU),1.57,col));
      for(const s of sides){oval(s*4.23,2,3.11,1.95,milk);dot(s*4.24,1,1.65,1.23,milk);dot(s*4.24,2.4,.95,.39,pink);}break;
  }
  ctx.restore();
}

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
      withReliefTag(0.9, false, () => iconGroup(ctx, drawFn));
      ctx.restore();
    });
  };

  for (const it of list) {
    if (pocketColors.has(it.sid)) {
      withItem(it, layer => drawPocketPin(layer, it, cx, accScale));
      continue;
    }
    switch (it.sid) {
      case 'crownPin': case 'fishPin': case 'mushroomPin': case 'butterflyPin':
      case 'bunnyClip': case 'berryPin': case 'macaronPin':
        withItem(it, ctx => sweetPin(ctx, o, it.sid, cx, accScale)); break;
      case 'moonPin': case 'candyPin': case 'leafClip':
        withItem(it, ctx => accessoryKawaii(ctx, o, it.sid, cx, accScale)); break;
      case 'bow': withItem(it, ctx => {
        // 蝴蝶结：两个圆润的环 + 中间方结 + 下摆（参考图蝴蝶结那格）
        const c = mixHex(o.blush, '#F2A0B4', 0.55);
        const K = 1.55 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 左右环（鼓起的绸带）
        iconShape(ctx, () => {
          ctx.moveTo(-0.45, 0);
          ctx.quadraticCurveTo(-4.2, -3.0, -4.0, -0.4);
          ctx.quadraticCurveTo(-3.9, 2.0, -0.45, 0.55);
        }, c, 0.4, 0.84);
        iconShape(ctx, () => {
          ctx.moveTo(0.45, 0);
          ctx.quadraticCurveTo(4.2, -3.0, 4.0, -0.4);
          ctx.quadraticCurveTo(3.9, 2.0, 0.45, 0.55);
        }, c, 0.4, 0.84);
        // 中间结（压在两个环上面，最高）
        iconShape(ctx, () => {
          roundRectPath(ctx, -0.9, -0.85, 1.8, 1.7, 0.45);
        }, shade(c, 0.12), 0.4, 0.97);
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
          iconShape(ctx, () => { ctx.ellipse(px, py, 1.28, 1.28, 0, 0, TAU); }, petal, 0.34, 0.82);
        }
        iconShape(ctx, () => { ctx.arc(0, 0, 1.05, 0, TAU); }, heart, 0.34, 0.97);
        ctx.restore();
      }); break;

      case 'star': withItem(it, ctx => {
        // 星星夹：圆角五角星 + 后面一根细发夹（参考图星星夹那格）
        const gold = '#F5D98A';
        const K = 1.45 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 发夹（后面的细条，贴着表面稍微凸起）
        ctx.beginPath();
        ctx.moveTo(1.2, 0.4);
        ctx.lineTo(3.6, 1.4);
        ctx.lineWidth = 0.44;
        ctx.strokeStyle = withAlpha(shade(gold, -0.30), 0.85);
        withReliefTag(0.55, false, () => ctx.stroke());
        iconShape(ctx, () => roundedStarPath(ctx, 0, 0, 2.35, 5, 0.46, 0.62), gold, 0.4, 0.92);
        ctx.restore();
      }); break;

      case 'drop': withItem(it, ctx => {
        // 小水滴：一颗大蓝水滴（参考图小水滴那格）
        iconDrop(ctx, cx, L.eyeY + 0.6, 2.05 * accScale, '#BEDFF2', 1.05, 0.93);
      }); break;

      case 'sprout': withItem(it, ctx => {
        // 小芽：两根绿芽叶 + 短茎（参考图小芽那格）
        const leaf = mixHex('#9BD08A', o.blush, 0.05);
        const K = 1.5 * accScale;
        ctx.save();
        ctx.translate(cx, L.eyeY);
        ctx.scale(K, K);
        // 茎（细茎贴面微凸，不是凹槽）
        iconStroke(ctx, () => { ctx.moveTo(0, 2.6); ctx.lineTo(0, 0.4); }, '#8FC47E', 0.5, 0.95, 0.6);
        // 左叶
        iconShape(ctx, () => { ctx.ellipse(-1.25, 0.15, 1.35, 0.72, -0.5, 0, TAU); }, leaf, 0.36, 0.88);
        // 右叶
        iconShape(ctx, () => { ctx.ellipse(1.25, -0.5, 1.35, 0.72, 0.5, 0, TAU); }, leaf, 0.36, 0.88);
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
        // 细梗（细梗微微凸起）
        iconStroke(ctx, () => {
          ctx.moveTo(-1.15, 0.45);
          ctx.quadraticCurveTo(-0.5, -1.65, 1.0, -1.85);
        }, shade(berryCol, -0.42), 0.42, 0.8, 0.55);
        iconStroke(ctx, () => {
          ctx.moveTo(1.25, 0.62);
          ctx.quadraticCurveTo(1.1, -1.1, 1.0, -1.85);
        }, shade(berryCol, -0.42), 0.42, 0.8, 0.55);
        // 叶
        iconShape(ctx, () => { ctx.ellipse(1.95, -1.6, 1.0, 0.46, 0.55, 0, TAU); }, '#A8D98C', 0.34, 0.82);
        // 两粒果（圆鼓鼓的果子）
        iconShape(ctx, () => { ctx.ellipse(-1.15, 0.75, 1.28, 1.24, 0, 0, TAU); }, berryCol, 0.4, 0.96);
        iconShape(ctx, () => { ctx.ellipse(1.25, 0.95, 1.02, 1.0, 0, 0, TAU); }, berryCol, 0.4, 0.96);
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
        // 顶环（小提环，细条微凸）
        iconStroke(ctx, () => { ctx.arc(0, -1.7, 0.38, Math.PI * 0.05, Math.PI * 1.95); }, shade(bellCol, -0.25), 0.3, 0.9, 0.55);
        // 铃体
        iconShape(ctx, () => {
          ctx.moveTo(-0.38, -1.45);
          ctx.quadraticCurveTo(-1.5, -0.95, -1.55, 0.4);
          ctx.quadraticCurveTo(-1.2, 1.0, -0.5, 1.02);
          ctx.lineTo(0.5, 1.02);
          ctx.quadraticCurveTo(1.2, 1.0, 1.55, 0.4);
          ctx.quadraticCurveTo(1.5, -0.95, 0.38, -1.45);
        }, bellCol, 0.4, 0.86);
        // 底沿（鼓出来的亮边）
        iconStroke(ctx, () => {
          ctx.moveTo(-1.36, 0.68);
          ctx.quadraticCurveTo(0, 1.02, 1.36, 0.68);
        }, shade(bellCol, 0.35), 0.34, 0.9, 0.95);
        // 锤丸
        iconShape(ctx, () => { ctx.arc(0, 1.42, 0.5, 0, TAU); }, shade(bellCol, -0.3), 0.32, 0.95);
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
        }, c, 0.36, 0.78);
        // 蝴蝶结环
        iconShape(ctx, () => {
          ctx.moveTo(-0.4, -1.1);
          ctx.quadraticCurveTo(-3.4, -3.4, -3.2, -1.4);
          ctx.quadraticCurveTo(-3.0, 0.2, -0.4, -0.6);
        }, c, 0.36, 0.86);
        iconShape(ctx, () => {
          ctx.moveTo(0.4, -1.1);
          ctx.quadraticCurveTo(3.4, -3.4, 3.2, -1.4);
          ctx.quadraticCurveTo(3.0, 0.2, 0.4, -0.6);
        }, c, 0.36, 0.86);
        // 结心
        iconShape(ctx, () => {
          roundRectPath(ctx, -0.72, -1.35, 1.44, 1.3, 0.35);
        }, shade(c, 0.14), 0.36, 0.97);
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
        }, '#EAF4FA', 0.42, 0.86);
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
        iconShape(ctx, () => rr(bw, bh, bh / 2), withAlpha(mixHex('#FFF4EC', o.blush, 0.22), 0.97), 0.28, 0.78);
        iconShape(ctx, () => ctx.rect(-1.15, -bh / 2 + 0.42, 2.3, bh - 0.84), withAlpha('#FFFFFF', 0.94), 0.2, 0.94);
        ctx.fillStyle = withAlpha(shade(o.blush, -0.18), 0.55);
        withReliefTag(0.1, false, () => {
          for (const sx of [-1, 1]) {
            for (const [px, py] of [[1.75, -0.42], [1.75, 0.42]]) {
              ctx.beginPath();
              ctx.arc(sx * px, py, 0.16, 0, TAU);
              ctx.fill();
            }
          }
        });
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
        // 横向系带（细带贴着表面微微凸起，从贴片左右两侧平着伸出去）
        iconStroke(ctx, () => {
          ctx.moveTo(ex - er * 1.05, ey - eh * 0.10);
          ctx.lineTo(ex - er * 1.85, ey - eh * 0.34);
          ctx.moveTo(ex + er * 1.05, ey - eh * 0.10);
          ctx.lineTo(ex + er * 1.85, ey - eh * 0.34);
        }, o.eye, 1.0, 0.85, 0.55);
        // 贴片
        iconShape(ctx, () => { ctx.ellipse(ex, ey, er, eh, 0, 0, TAU); },
          withAlpha(mixHex('#FFFBF6', o.blush, 0.10), 0.97), 0.55, 0.9);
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
          withAlpha(mixHex('#FFFFFF', o.blush, 0.10), 0.97), 1.05, 0.84);
        // 中间方窗：又大又圆，鼓得比外圈更高（参考图那种「大圆角方形」）
        iconShape(ctx, () => rrect(gw * 0.86, gh * 0.72, gw * 0.27),
          withAlpha('#FFFFFF', 0.97), 0.42, 0.96);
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
          }, withAlpha(mixHex('#FFFFFF', o.blush, 0.05), 0.92), 0.3, 0.62);
        }
        // 棉垫
        iconShape(ctx, () => rr2(mw, mh, mw * 0.20),
          withAlpha(mixHex('#FFFDF9', o.blush, 0.08), 0.97), 1.05, 0.86);
        // 中间方窗：又大又圆、最鼓（参考图那种）
        iconShape(ctx, () => rr2(mw * 0.85, mh * 0.71, mw * 0.26), withAlpha('#FFFFFF', 0.96), 0.40, 0.96);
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
  crownPin: [50, 49.3], fishPin: [50, 49.3], mushroomPin: [50, 49.3], butterflyPin: [50, 49.3],
  bunnyClip: [50, 49.3], berryPin: [50, 49.3], macaronPin: [50, 49.3],
  moonPin: [50, 49.3], candyPin: [50, 49.3], leafClip: [50, 49.3],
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
  boltFx: [50, 49.3], snowFx: [50, 49.3], fireFx: [50, 49.3], orbitFx: [50, 49.3],
  wishTrail: [50, 49.3], wingHeart: [50, 49.3], sugarPaws: [50, 49.3],
  bubbles: [80, 25], petals: [80, 25], confetti: [80, 25],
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
  gloom:    [50.0, 49.3],
  gloomPink:[50.0, 49.3],
  snot:     [50.0, 46.6],
};

// 带状特效（红晕 / 小斜线红晕 / 阴影）：它们横跨整张脸，本质是「皮肤的颜色」，
// 不是贴上去的装饰。用户要求它们必须**被五官盖住**（m10712），
// 所以它们单独画在一层、renderOrder 排在五官之前；
// 而眼罩 / 创可贴 / 汗滴这些是贴上去的东西，要盖住五官（落在五官之后）。
const isBandFx = (sid) => sid === 'flush' || sid === 'blushy' || sid === 'gloom' || sid === 'gloomPink';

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
      const band = isBandFx(it.sid);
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
      // 脸颊红晕属于皮肤颜色 → 平；特效图标贴上去 → 凸。
      const wet = ['tears', 'sweat', 'bubbles'].includes(it.sid);
      withFinish(band ? 'skin' : wet ? 'wet' : 'deco', () => withReliefTag(band ? .5 : .9, false, drawFn));
      ctx.restore();
    });
  };
  for (const it of list) {
    switch (it.sid) {
      case 'boltFx': case 'snowFx': case 'fireFx': case 'orbitFx':
      case 'wishTrail': case 'wingHeart': case 'sugarPaws':
        withItem(it, () => sweetFx(ctx, o, it.sid)); break;
      case 'bubbles': case 'petals': case 'confetti':
        withItem(it, () => decoKawaii(ctx, o, it.sid)); break;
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
      case 'gloom':    withItem(it, () => decoGloom(ctx, o, rnd, false)); break;
      case 'gloomPink':withItem(it, () => decoGloom(ctx, o, rnd, true)); break;
      case 'snot':     withItem(it, () => decoSnot(ctx, o, rnd)); break;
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
  { id: 'moonPin', names: names('月牙发夹', '月牙髮夾', 'Moon Pin') },
  { id: 'candyPin', names: names('糖果发夹', '糖果髮夾', 'Candy Pin') },
  { id: 'leafClip', names: names('双叶发夹', '雙葉髮夾', 'Leaf Clip') },
  { id: 'bunnyClip', names: names('奶糖兔夹', '奶糖兔夾', 'Milk Bunny Clip') },
  { id: 'berryPin', names: names('草莓胸针', '草莓胸針', 'Strawberry Pin') },
  { id: 'macaronPin', names: names('奶霜马卡龙', '奶霜馬卡龍', 'Cream Macaron') },
  { id: 'crownPin', names: names('宝石小皇冠', '寶石小皇冠', 'Jewel Crown') },
  { id: 'fishPin', names: names('小鱼发夹', '小魚髮夾', 'Fish Clip') },
  { id: 'mushroomPin', names: names('蘑菇胸针', '蘑菇胸針', 'Mushroom Pin') },
  { id: 'butterflyPin', names: names('彩蝶发夹', '彩蝶髮夾', 'Butterfly Clip') },
  ...pocketPins,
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
  { id: 'gloom',    names: names('紫色阴影', '紫色陰影', 'Gloom') },
  { id: 'gloomPink',names: names('粉色阴影', '粉色陰影', 'Pink Gloom') },
  { id: 'snot',     names: names('流鼻涕', '流鼻涕', 'Runny Nose') },
  { id: 'bubbles', names: names('泡泡漂浮', '泡泡漂浮', 'Floating Bubbles') },
  { id: 'petals', names: names('落花瓣', '落花瓣', 'Drifting Petals') },
  { id: 'confetti', names: names('彩纸庆祝', '彩紙慶祝', 'Confetti') },
  { id: 'wishTrail', names: names('许愿流星', '許願流星', 'Wishing Star') },
  { id: 'wingHeart', names: names('扑扇小爱心', '撲扇小愛心', 'Fluttering Heart') },
  { id: 'sugarPaws', names: names('糖霜爪印', '糖霜爪印', 'Sugar Pawprints') },
  { id: 'boltFx', names: names('霹雳闪电', '霹靂閃電', 'Lightning Bolt') },
  { id: 'snowFx', names: names('冰晶雪花', '冰晶雪花', 'Snow Crystal') },
  { id: 'fireFx', names: names('燃烧火苗', '燃燒火苗', 'Little Flame') },
  { id: 'orbitFx', names: names('环形小行星', '環形小行星', 'Ringed Planet') },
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
  { id: 'meow',        names: names('喵', '喵', 'Meow'),               eyes: 'sparkle',   mouth: 'wOpen',      brows: 'soft',   blush: 0.72, extras: [] , cat: 'basic' },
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

  // 新特效配套预设（阴沉紫影 / 粉影害羞 / 感冒鼻涕 / 波浪张嘴哭闹）
  { id: 'gloom',       names: names('阴沉', '陰沉', 'Gloomy'),           eyes: 'droopy',    mouth: 'wavy',       brows: 'sad',    blush: 0.22, extras: ['gloom'] , cat: 'sad' },
  { id: 'disgust',     names: names('嫌弃', '嫌棄', 'Disgusted'),        eyes: 'side',      mouth: 'frown',      brows: 'angry',  blush: 0.26, extras: ['gloom'] , cat: 'fun' },
  { id: 'shypink',     names: names('粉影害羞', '粉影害羞', 'Pink Shy'),   eyes: 'half',      mouth: 'w',          brows: 'soft',   blush: 1.00, extras: ['gloomPink', 'flush'] , cat: 'love' },
  { id: 'sick',        names: names('感冒', '感冒', 'Sick'),             eyes: 'teary',     mouth: 'wavyOpen',   brows: 'sad',    blush: 0.50, extras: ['snot', 'tears'] , cat: 'sad' },
  { id: 'wail',        names: names('哭闹', '哭鬧', 'Wailing'),          eyes: 'wide',      mouth: 'wavyOpen',   brows: 'sadOne', blush: 0.58, extras: ['gloom', 'snot'] , cat: 'sad' },

  // 更多组合预设（眼型 × 嘴型 × 眉毛 × 特效，含新特效与波浪张嘴的搭配）
  { id: 'pleased',     names: names('满意', '滿意', 'Pleased'),           eyes: 'arc',       mouth: 'smile',      brows: 'soft',    blush: 0.62, extras: ['blushy'] , cat: 'basic' },
  { id: 'excited',     names: names('兴奋', '興奮', 'Excited'),           eyes: 'star',      mouth: 'bigO',       brows: 'raised',  blush: 0.85, extras: ['sparkles', 'shine'] , cat: 'happy' },
  { id: 'delighted',   names: names('惊喜', '驚喜', 'Delighted'),          eyes: 'sparkle',   mouth: 'openTongue', brows: 'raised',  blush: 0.80, extras: ['sparkles', 'hearts'] , cat: 'happy' },
  { id: 'dazzled',     names: names('迷倒', '迷倒', 'Dazzled'),           eyes: 'star',      mouth: 'open',       brows: 'raised',  blush: 0.85, extras: ['sparkles', 'blushy'] , cat: 'love' },
  { id: 'kiss',        names: names('亲亲', '親親', 'Kiss'),              eyes: 'heart',     mouth: 'v',          brows: 'soft',    blush: 0.90, extras: ['hearts', 'flush'] , cat: 'love' },
  { id: 'puppy',       names: names('狗狗眼', '狗狗眼', 'Puppy Eyes'),     eyes: 'teary',     mouth: 'v',          brows: 'sadOne',  blush: 0.70, extras: ['sparkles'] , cat: 'love' },
  { id: 'embarrassed', names: names('不好意思', '不好意思', 'Embarrassed'), eyes: 'side',    mouth: 'wavy',       brows: 'sadOne',  blush: 1.00, extras: ['blushy', 'gloomPink'] , cat: 'love' },
  { id: 'pouty',       names: names('嘟嘴', '嘟嘴', 'Pouty'),              eyes: 'half',      mouth: 'puff',       brows: 'soft',    blush: 0.70, extras: ['blushy'] , cat: 'fun' },
  { id: 'daydream',    names: names('走神', '走神', 'Daydreaming'),        eyes: 'up',        mouth: 'o',          brows: 'soft',    blush: 0.40, extras: ['dots3'] , cat: 'basic' },
  { id: 'spaced',      names: names('放空', '放空', 'Spaced Out'),         eyes: 'dot',       mouth: 'tinyO',      brows: 'none',    blush: 0.20, extras: ['dots3'] , cat: 'basic' },
  { id: 'relieved',    names: names('松口气', '鬆口氣', 'Relieved'),       eyes: 'arc',       mouth: 'o',          brows: 'soft',    blush: 0.50, extras: ['sweat'] , cat: 'basic' },
  { id: 'confused',    names: names('困惑', '困惑', 'Confused'),           eyes: 'side',      mouth: 'flat',       brows: 'oneSide', blush: 0.30, extras: ['question', 'dots3'] , cat: 'basic' },
  { id: 'startled',    names: names('吓一跳', '嚇一跳', 'Startled'),       eyes: 'wideSad',   mouth: 'bigO',       brows: 'raised',  blush: 0.25, extras: ['exclaim', 'sweat'] , cat: 'shock' },
  { id: 'nervous',     names: names('紧张', '緊張', 'Nervous'),            eyes: 'wideSad',   mouth: 'wavy',       brows: 'sadOne',  blush: 0.40, extras: ['sweat', 'gloom'] , cat: 'shock' },
  { id: 'shivering',   names: names('发抖', '發抖', 'Shivering'),          eyes: 'wide',      mouth: 'wavyOpen',   brows: 'sad',     blush: 0.35, extras: ['sweat', 'steam'] , cat: 'shock' },
  { id: 'awed',        names: names('惊叹', '驚嘆', 'Awed'),               eyes: 'wide',      mouth: 'o',          brows: 'raised',  blush: 0.35, extras: ['sparkles', 'exclaim'] , cat: 'shock' },
  { id: 'indignant',   names: names('愤慨', '憤慨', 'Indignant'),          eyes: 'wideAngry', mouth: 'frown',      brows: 'angry',   blush: 0.60, extras: ['anger'] , cat: 'angry' },
  { id: 'grumpy',      names: names('臭脸', '臭臉', 'Grumpy'),             eyes: 'half',      mouth: 'frown',      brows: 'angry',   blush: 0.40, extras: ['steam'] , cat: 'angry' },
  { id: 'grossed',     names: names('恶心', '噁心', 'Grossed Out'),        eyes: 'squeeze',   mouth: 'frown',      brows: 'angry',   blush: 0.30, extras: ['gloom'] , cat: 'fun' },
  { id: 'heartache',   names: names('心疼', '心疼', 'Heartache'),          eyes: 'teary',     mouth: 'wavy',       brows: 'sad',     blush: 0.50, extras: ['tears', 'gloomPink'] , cat: 'sad' },
  { id: 'sullen',      names: names('闷闷不乐', '悶悶不樂', 'Sullen'),     eyes: 'droopy',    mouth: 'frown',      brows: 'sad',     blush: 0.35, extras: ['gloomPink'] , cat: 'sad' },
  { id: 'sneeze',      names: names('打喷嚏', '打噴嚏', 'Sneezing'),       eyes: 'squeeze',   mouth: 'wavyOpen',   brows: 'sad',     blush: 0.55, extras: ['snot'] , cat: 'fun' },
  { id: 'allergy',     names: names('过敏', '過敏', 'Allergy'),            eyes: 'droopy',    mouth: 'wavyOpen',   brows: 'sad',     blush: 0.45, extras: ['snot', 'sweat'] , cat: 'sad' },
  { id: 'cheeky',      names: names('坏心眼', '壞心眼', 'Cheeky'),         eyes: 'wink',      mouth: 'tongue',     brows: 'oneSide', blush: 0.70, extras: ['notes'] , cat: 'fun' },

  // 再扩充一批组合预设（搭配新眉毛：一字眉/坚定眉，新嘴型：撅嘴）
  { id: 'overjoyed',   names: names('狂喜', '狂喜', 'Overjoyed'),         eyes: 'arcStar',   mouth: 'bigO',       brows: 'raised',  blush: 0.90, extras: ['sparkles', 'shine', 'hearts'] , cat: 'happy' },
  { id: 'giggling',    names: names('咯咯笑', '咯咯笑', 'Giggling'),       eyes: 'arc',       mouth: 'wOpen',      brows: 'soft',    blush: 0.75, extras: ['notes', 'sparkles'] , cat: 'happy' },
  { id: 'content',     names: names('惬意', '愜意', 'Content'),           eyes: 'half',      mouth: 'smile',      brows: 'soft',    blush: 0.50, extras: ['blushy', 'notes'] , cat: 'basic' },
  { id: 'peaceful',    names: names('安详', '安詳', 'Peaceful'),          eyes: 'arc',       mouth: 'smile',      brows: 'none',    blush: 0.45, extras: ['blushy', 'sparkles'] , cat: 'basic' },
  { id: 'puzzled',     names: names('纳闷', '納悶', 'Puzzled'),           eyes: 'up',        mouth: 'tinyO',      brows: 'oneSide', blush: 0.30, extras: ['question', 'dots3'] , cat: 'basic' },
  { id: 'determined',  names: names('坚定', '堅定', 'Determined'),         eyes: 'soft',      mouth: 'flat',       brows: 'firm',    blush: 0.40, extras: ['shine'] , cat: 'basic' },
  { id: 'touched',     names: names('感动', '感動', 'Touched'),           eyes: 'teary',     mouth: 'smile',      brows: 'sadOne',  blush: 0.80, extras: ['sparkles', 'tears'] , cat: 'love' },
  { id: 'adore',       names: names('崇拜', '崇拜', 'Adore'),             eyes: 'star',      mouth: 'wOpen',      brows: 'raised',  blush: 0.85, extras: ['hearts', 'sparkles'] , cat: 'love' },
  { id: 'bashful',     names: names('娇羞', '嬌羞', 'Bashful'),           eyes: 'half',      mouth: 'pout',       brows: 'sadOne',  blush: 1.05, extras: ['flush', 'blushy', 'gloomPink'] , cat: 'love' },
  { id: 'flirty',      names: names('撩人', '撩人', 'Flirty'),            eyes: 'wink',      mouth: 'smirk',      brows: 'raised',  blush: 0.80, extras: ['hearts', 'notes'] , cat: 'love' },
  { id: 'lonely',      names: names('寂寞', '寂寞', 'Lonely'),            eyes: 'droopy',    mouth: 'w',          brows: 'sad',     blush: 0.30, extras: ['gloom', 'dots3'] , cat: 'sad' },
  { id: 'grieving',    names: names('悲伤', '悲傷', 'Grieving'),          eyes: 'cryArc',    mouth: 'wavyOpen',   brows: 'sad',     blush: 0.55, extras: ['tears', 'gloom'] , cat: 'sad' },
  { id: 'sniffling',   names: names('吸鼻子', '吸鼻子', 'Sniffling'),     eyes: 'teary',     mouth: 'wavy',       brows: 'sadOne',  blush: 0.50, extras: ['snot', 'sweat'] , cat: 'sad' },
  { id: 'furious',     names: names('狂怒', '狂怒', 'Furious'),           eyes: 'wideAngry', mouth: 'bigO',       brows: 'angry',   blush: 0.95, extras: ['anger', 'steam', 'flush'] , cat: 'angry' },
  { id: 'seething',    names: names('生闷气', '生悶氣', 'Seething'),       eyes: 'chevron',   mouth: 'frown',      brows: 'angry',   blush: 0.60, extras: ['steam', 'anger'] , cat: 'angry' },
  { id: 'jealous',     names: names('吃醋', '吃醋', 'Jealous'),           eyes: 'side',      mouth: 'frown',      brows: 'firm',    blush: 0.45, extras: ['gloom', 'dots3'] , cat: 'angry' },
  { id: 'alarmed',     names: names('警觉', '警覺', 'Alarmed'),           eyes: 'wideSad',   mouth: 'tinyO',      brows: 'raised',  blush: 0.25, extras: ['exclaim', 'sweat'] , cat: 'shock' },
  { id: 'terrified',   names: names('惊恐', '驚恐', 'Terrified'),         eyes: 'wideSad',   mouth: 'wavyOpen',   brows: 'sad',     blush: 0.20, extras: ['sweat', 'tears', 'gloom'] , cat: 'shock' },
  { id: 'flabbergasted', names: names('目瞪口呆', '目瞪口呆', 'Flabbergasted'), eyes: 'wide',  mouth: 'bigO',       brows: 'raised',  blush: 0.20, extras: ['exclaim', 'dots3'] , cat: 'shock' },
  { id: 'speechless',  names: names('无语', '無語', 'Speechless'),         eyes: 'dot',       mouth: 'flat',       brows: 'flat',    blush: 0.20, extras: ['dots3', 'sweat'] , cat: 'fun' },
  { id: 'silly',       names: names('傻乐', '傻樂', 'Silly'),             eyes: 'arcStar',   mouth: 'wOpen',      brows: 'raised',  blush: 0.70, extras: ['notes', 'sparkles'] , cat: 'fun' },
  { id: 'mischievous', names: names('调皮', '調皮', 'Mischievous'),       eyes: 'wink',      mouth: 'tongue',     brows: 'raised',  blush: 0.65, extras: ['notes', 'sparkles'] , cat: 'fun' },
  { id: 'mocking',     names: names('嘲讽', '嘲諷', 'Mocking'),           eyes: 'half',      mouth: 'teeth',      brows: 'oneSide', blush: 0.45, extras: ['notes'] , cat: 'fun' },
  { id: 'sheepish',    names: names('讪笑', '訕笑', 'Sheepish'),          eyes: 'half',      mouth: 'w',          brows: 'sadOne',  blush: 0.80, extras: ['sweat', 'blushy'] , cat: 'fun' },

  // 原创通用萌系：月光 / 晶糖 / 糯团 / 彗星四组，不依赖角色素材。
  { id: 'moonMochiFace', names: names('月光糯糯', '月光糯糯', 'Moonlit Mochi'), eyes: 'peachRound', mouth: 'bean', brows: 'beanBrow', blush: 0.70, extras: ["bubbles"], cat: 'basic' },
  { id: 'crystalWish', names: names('晶晶许愿', '晶晶許願', 'Crystal Wish'), eyes: 'diamond', mouth: 'bunnyTooth', brows: 'sproutBrow', blush: 0.70, extras: ["confetti"], cat: 'happy' },
  { id: 'jellyCheer', names: names('糯团加油', '糯糰加油', 'Mochi Cheer'), eyes: 'jelly', mouth: 'fangSmile', brows: 'splitBrow', blush: 0.70, extras: ["confetti"], cat: 'happy' },
  { id: 'cometHello', names: names('彗星招呼', '彗星招呼', 'Comet Hello'), eyes: 'comet', mouth: 'whistle', brows: 'sproutBrow', blush: 0.70, extras: ["petals"], cat: 'fun' },
  { id: 'moonWhistle', names: names('月下口哨', '月下口哨', 'Moon Whistle'), eyes: 'peachRound', mouth: 'whistle', brows: 'splitBrow', blush: 0.70, extras: ["bubbles"], cat: 'fun' },
  { id: 'crystalBlep', names: names('晶糖吐舌', '晶糖吐舌', 'Crystal Blep'), eyes: 'diamond', mouth: 'blep', brows: 'beanBrow', blush: 0.70, extras: ["bubbles"], cat: 'fun' },
  { id: 'mochiNibble', names: names('糯糯兔牙', '糯糯兔牙', 'Mochi Nibble'), eyes: 'jelly', mouth: 'bunnyTooth', brows: 'beanBrow', blush: 0.70, extras: ["petals"], cat: 'happy' },
  { id: 'cometGrin', names: names('星尾虎牙', '星尾虎牙', 'Comet Grin'), eyes: 'comet', mouth: 'fangSmile', brows: 'splitBrow', blush: 0.70, extras: ["confetti"], cat: 'fun' },
  { id: 'petalDaydream', names: names('花间发呆', '花間發呆', 'Petal Daydream'), eyes: 'jelly', mouth: 'bean', brows: 'sproutBrow', blush: 0.70, extras: ["petals"], cat: 'basic' },
  { id: 'moonBlush', names: names('桃桃心动', '桃桃心動', 'Peach Crush'), eyes: 'peachRound', mouth: 'w', brows: 'beanBrow', blush: 0.70, extras: ["hearts","petals"], cat: 'love' },
  { id: 'crystalWow', names: names('晶光惊喜', '晶光驚喜', 'Crystal Wow'), eyes: 'diamond', mouth: 'bean', brows: 'sproutBrow', blush: 0.70, extras: ["confetti"], cat: 'shock' },
  { id: 'cometWish', names: names('星尾许愿', '星尾許願', 'Comet Wish'), eyes: 'comet', mouth: 'bunnyTooth', brows: 'beanBrow', blush: 0.70, extras: ["bubbles"], cat: 'love' },
  { id: 'mochiSulky', names: names('糯团小气包', '糯糰小氣包', 'Mochi Sulk'), eyes: 'jelly', mouth: 'pout', brows: 'splitBrow', blush: 0.70, extras: ["steam"], cat: 'angry' },
  { id: 'moonComfort', names: names('月光安慰', '月光安慰', 'Moon Comfort'), eyes: 'peachRound', mouth: 'smile', brows: 'sproutBrow', blush: 0.70, extras: ["petals"], cat: 'love' },
  { id: 'crystalParty', names: names('晶糖派对', '晶糖派對', 'Crystal Party'), eyes: 'diamond', mouth: 'fangSmile', brows: 'splitBrow', blush: 0.70, extras: ["confetti","bubbles"], cat: 'happy' },
  { id: 'cometOops', names: names('彗星迷糊', '彗星迷糊', 'Comet Oops'), eyes: 'comet', mouth: 'bean', brows: 'beanBrow', blush: 0.70, extras: ["sweat","bubbles"], cat: 'fun' },

  // 六套独立五官示例；手选的腮红款式优先。
  { id: 'daisyDuckling', names: names('花田小鸭', '花田小鴨', 'Meadow Duckling'), eyes: 'daisyEye', mouth: 'duckBill', brows: 'none', blush: 0.83, blushStyle: 'rainbowCheek', extras: ['petals'], cat: 'fun' },
  { id: 'jamKitty', names: names('果酱小猫', '果醬小貓', 'Jam Kitten'), eyes: 'kittyEye', mouth: 'jamLick', brows: 'none', blush: 0.86, blushStyle: 'pawCheek', extras: ['sugarPaws'], cat: 'happy' },
  { id: 'dewBaby', names: names('泪汪汪宝宝', '淚汪汪寶寶', 'Teary Tot'), eyes: 'dewEye', mouth: 'milkPaci', brows: 'sadOne', blush: 0.75, blushStyle: 'cloudCheek', extras: ['tears'], cat: 'sad' },
  { id: 'butterflyLove', names: names('蝶翼心动', '蝶翼心動', 'Butterfly Crush'), eyes: 'flutterEye', mouth: 'heartGasp', brows: 'soft', blush: 0.92, blushStyle: 'bowCheek', extras: ['wingHeart'], cat: 'love' },
  { id: 'moonFangs', names: names('月夜小尖牙', '月夜小尖牙', 'Moonlit Fangs'), eyes: 'shellEye', mouth: 'batFangs', brows: 'raised', blush: 0.89, blushStyle: 'moonCheek', extras: ['wishTrail'], cat: 'shock' },
  { id: 'puddingPop', names: names('布丁泡泡糖', '布丁泡泡糖', 'Pudding Pop'), eyes: 'custardEye', mouth: 'gumPop', brows: 'beanBrow', blush: 0.82, blushStyle: 'laceCheek', extras: ['bubbles'], cat: 'happy' },

  // 糖霜小铺：沿用原有五官，额心留给流星、爱心和爪印。
  { id: 'mochiCuddle', names: names('糯糯贴贴', '糯糯貼貼', 'Mochi Cuddle'), eyes: 'jelly', mouth: 'lopBunnyMouth', brows: 'beanBrow', blush: 0.91, extras: ['wingHeart', 'blushy'], cat: 'love' },
  { id: 'berrySmooch', names: names('莓莓啾咪', '莓莓啾咪', 'Berry Kiss'), eyes: 'heart', mouth: 'whistle', brows: 'soft', blush: 0.88, extras: ['wingHeart', 'petals'], cat: 'love' },
  { id: 'angelNap', names: names('天使午睡', '天使午睡', 'Angel Nap'), eyes: 'sleepArc', mouth: 'w', brows: 'none', blush: 0.52, extras: ['wingHeart'], cat: 'basic' },
  { id: 'wishGasp', names: names('流星来啦', '流星來啦', 'A Shooting Star!'), eyes: 'wide', mouth: 'tinyO', brows: 'raised', blush: 0.58, extras: ['wishTrail', 'sparkles'], cat: 'shock' },
  { id: 'milkyWish', names: names('银河许愿', '銀河許願', 'Milky Way Wish'), eyes: 'comet', mouth: 'v', brows: 'soft', blush: 0.66, extras: ['wishTrail', 'bubbles'], cat: 'happy' },
  { id: 'pawPeek', names: names('猫爪探头', '貓爪探頭', 'Paw Peek'), eyes: 'up', mouth: 'kittenMew', brows: 'none', blush: 0.61, extras: ['sugarPaws', 'question'], cat: 'fun' },
  { id: 'pawPout', names: names('肉垫气鼓鼓', '肉墊氣鼓鼓', 'Paw Pout'), eyes: 'squeeze', mouth: 'puff', brows: 'none', blush: 0.96, extras: ['sugarPaws', 'steam'], cat: 'angry' },
  { id: 'kittenTreat', names: names('偷吃小奶猫', '偷吃小奶貓', 'Kitten Treat'), eyes: 'half', mouth: 'blep', brows: 'none', blush: 0.76, extras: ['sugarPaws', 'notes'], cat: 'fun' },
  { id: 'dreamGiggle', names: names('梦里偷笑', '夢裡偷笑', 'Dream Giggle'), eyes: 'arcStar', mouth: 'bunnyTooth', brows: 'none', blush: 0.73, extras: ['wishTrail', 'notes'], cat: 'happy' },
  { id: 'sugarHug', names: names('要抱抱', '要抱抱', 'Hug Me'), eyes: 'wideCry', mouth: 'pout', brows: 'sadOne', blush: 0.81, extras: ['wingHeart', 'tears'], cat: 'sad' },

  { id: 'mochiPuff', names: names('呼哧呼哧', '呼哧呼哧', 'Out of Breath'), eyes: 'soft', mouth: 'berryBreath', brows: 'raised', blush: 0.68, extras: ['sweat'], cat: 'basic' },
  { id: 'mochiUneasy', names: names('忐忑糯糯', '忐忑糯糯', 'Nervous Mochi'), eyes: 'peachRound', mouth: 'wavy', brows: 'sad', blush: 0.43, extras: [], cat: 'sad' },
  { id: 'mochiProud', names: names('小小骄傲', '小小驕傲', 'A Little Proud'), eyes: 'arc', mouth: 'smirk', brows: 'soft', blush: 0.93, extras: ['sparkles'], cat: 'happy' },
  { id: 'mochiYay', names: names('甜甜欢呼', '甜甜歡呼', 'Sweet Cheer'), eyes: 'arcStar', mouth: 'fangSmile', brows: 'raised', blush: 0.93, extras: ['confetti'], cat: 'happy' },
  { id: 'mochiGasp', names: names('咦了一声', '咦了一聲', 'Oh My'), eyes: 'jelly', mouth: 'tinyO', brows: 'raised', blush: 0.52, extras: [], cat: 'shock' },
  { id: 'mochiBlue', names: names('耷拉心情', '耷拉心情', 'Low Spirits'), eyes: 'droopy', mouth: 'caret', brows: 'sad', blush: 0.43, extras: [], cat: 'sad' },
  { id: 'mochiFright', names: names('吓得一抖', '嚇得一抖', 'Little Scare'), eyes: 'soft', mouth: 'crookedLip', brows: 'sad', blush: 0.52, extras: ['sweat'], cat: 'shock' },
  { id: 'mochiGrit', names: names('憋足一口气', '憋足一口氣', 'Hold It In'), eyes: 'scrunch', mouth: 'riceClench', brows: 'angry', blush: 0.68, extras: ['flush', 'sweat'], cat: 'angry' },
  { id: 'mochiHowl', names: names('哇地哭开', '哇地哭開', 'Bursting Into Tears'), eyes: 'scrunch', mouth: 'puddingWail', brows: 'sad', blush: 0.43, extras: ['tears', 'flush'], cat: 'sad' },
  { id: 'mochiHurt', names: names('眼泪打转', '眼淚打轉', 'Stung'), eyes: 'mistLid', mouth: 'wavy', brows: 'sad', blush: 0.43, extras: [], cat: 'sad' },
  { id: 'mochiBrave', names: names('笑着忍泪', '笑著忍淚', 'Smiling Through Tears'), eyes: 'braveArc', mouth: 'wobbleSmile', brows: 'sadOne', blush: 0.43, extras: [], cat: 'sad' },
  { id: 'mochiPlea', names: names('再抱一下', '再抱一下', 'One More Hug'), eyes: 'poolEye', mouth: 'berryBreath', brows: 'sad', blush: 0.68, extras: [], cat: 'love' },
  { id: 'mochiWeak', names: names('软趴趴', '軟趴趴', 'Worn Out'), eyes: 'mistLid', mouth: 'frown', brows: 'sadOne', blush: 0.43, extras: [], cat: 'sad' },
  { id: 'mochiSleep', names: names('困到冒泡', '睏到冒泡', 'Nodding Off'), eyes: 'half', mouth: 'bean', brows: 'soft', blush: 0.68, extras: ['bubbles'], cat: 'basic' },
  { id: 'mochiDoom', names: names('完蛋啦', '完蛋啦', 'Oh No'), eyes: 'mistLid', mouth: 'caret', brows: 'sad', blush: 0.43, extras: ['gloom'], cat: 'sad' },
  { id: 'mochiDrained', names: names('电量耗尽', '電量耗盡', 'Out of Juice'), eyes: 'sleepArc', mouth: 'tinyO', brows: 'none', blush: 0.26, extras: ['dots3'], cat: 'fun' },
  { id: 'mochiRest', names: names('安心合眼', '安心合眼', 'At Ease'), eyes: 'sleepArc', mouth: 'smile', brows: 'soft', blush: 0.68, extras: [], cat: 'basic' },
  { id: 'bearHums', names: names('小熊哼歌', '小熊哼歌', 'Humming Bear'), eyes: 'bearEye', mouth: 'songMouth', brows: 'pearlBrow', blush: 0.89, blushStyle: 'cherryCheek', extras: ['orbitFx'], cat: 'happy' },
  { id: 'leafWhisper', names: names('叶间悄悄话', '葉間悄悄話', 'Leaf Whisper'), eyes: 'leafEye', mouth: 'crookedLip', brows: 'wingBrow', blush: 0.73, blushStyle: 'waveCheek', extras: [], cat: 'basic' },
  { id: 'gemShock', names: names('晴天霹雳', '晴天霹靂', 'Thunderstruck'), eyes: 'gemEye', mouth: 'bigO', brows: 'none', blush: 0.64, blushStyle: 'quiltCheek', extras: ['boltFx'], cat: 'shock' },
  { id: 'tulipDate', names: names('郁金香之约', '鬱金香之約', 'Tulip Date'), eyes: 'tulipEye', mouth: 'smile', brows: 'curlBrow', blush: 0.91, blushStyle: 'cherryCheek', extras: ['wingHeart'], cat: 'love' },
  { id: 'sharkHeat', names: names('火爆小鲨鱼', '火爆小鯊魚', 'Fiery Shark'), eyes: 'chevron', mouth: 'sharkGrin', brows: 'none', blush: 0.86, blushStyle: 'waveCheek', extras: ['fireFx'], cat: 'angry' },
  { id: 'frozenLips', names: names('冷到封口', '冷到封口', 'Frozen Lips'), eyes: 'wideCry', mouth: 'zipLip', brows: 'none', blush: 0.55, blushStyle: 'quiltCheek', extras: ['snowFx'], cat: 'sad' },
  { id: 'spaceKitty', names: names('太空猫咪', '太空貓咪', 'Space Kitty'), eyes: 'kittyEye', mouth: 'crookedLip', brows: 'boltBrow', blush: 0.94, blushStyle: 'whiskerCheek', extras: ['orbitFx'], cat: 'fun' },
  { id: 'bearSecret', names: names('小熊守密', '小熊守密', 'Bear Secret'), eyes: 'bearEye', mouth: 'zipLip', brows: 'curlBrow', blush: 0.82, blushStyle: 'whiskerCheek', extras: ['sweat'], cat: 'fun' },
  { id: 'gemEncore', names: names('宝石安可', '寶石安可', 'Gem Encore'), eyes: 'gemEye', mouth: 'songMouth', brows: 'none', blush: 0.77, blushStyle: 'cherryCheek', extras: ['fireFx', 'notes'], cat: 'happy' },
  { id: 'polarSpark', names: names('冰雪放电', '冰雪放電', 'Polar Spark'), eyes: 'squeeze', mouth: 'sharkGrin', brows: 'none', blush: 0.8, blushStyle: 'waveCheek', extras: ['snowFx', 'boltFx'], cat: 'fun' },

  // 惊讶哭泣眼（wideCry）配套预设
  { id: 'cryShock',       names: names('惊哭', '驚哭', 'Crying Shock'),          eyes: 'wideCry', mouth: 'wavyOpen', brows: 'sad',     blush: 0.45, extras: ['tears', 'gloom'] , cat: 'sad' },
  { id: 'cryTremble',     names: names('颤泣', '顫泣', 'Trembling Tears'),      eyes: 'wideCry', mouth: 'wavy',     brows: 'sadOne',  blush: 0.50, extras: ['tears', 'sweat'] , cat: 'sad' },
  { id: 'cryPlea',        names: names('含泪恳求', '含淚懇求', 'Tearful Plea'),  eyes: 'wideCry', mouth: 'tinyO',    brows: 'sad',     blush: 0.65, extras: ['tears', 'sparkles'] , cat: 'sad' },
  { id: 'cryGasp',        names: names('吓哭了', '嚇哭了', 'Scared to Tears'),   eyes: 'wideCry', mouth: 'bigO',     brows: 'raised',  blush: 0.35, extras: ['tears', 'exclaim', 'sweat'] , cat: 'shock' },
  { id: 'cryWronged',     names: names('泪眼委屈', '淚眼委屈', 'Tearful Wronged'), eyes: 'wideCry', mouth: 'caret',  brows: 'sadOne',  blush: 0.70, extras: ['tears', 'gloomPink'] , cat: 'sad' },
  { id: 'cryOverwhelmed', names: names('泪崩', '淚崩', 'Overwhelmed'),           eyes: 'wideCry', mouth: 'wavyOpen', brows: 'sad',     blush: 0.40, extras: ['tears', 'gloom', 'dots3'] , cat: 'sad' },
  { id: 'cryLaugh',       names: names('哭笑不得', '哭笑不得', 'Crying Laugh'),   eyes: 'wideCry', mouth: 'w',        brows: 'oneSide', blush: 0.60, extras: ['tears', 'sweat'] , cat: 'fun' },
  { id: 'cryFrozen',      names: names('吓呆流泪', '嚇呆流淚', 'Frozen Tears'),   eyes: 'wideCry', mouth: 'flat',     brows: 'raised',  blush: 0.20, extras: ['tears', 'sweat'] , cat: 'shock' },
  { id: 'cryQuiver',      names: names('抽噎', '抽噎', 'Quivering'),             eyes: 'wideCry', mouth: 'tinyO',    brows: 'sad',     blush: 0.55, extras: ['tears', 'gloom'] , cat: 'sad' },
  { id: 'cryJoy',         names: names('喜极而泣', '喜極而泣', 'Tears of Joy'),   eyes: 'wideCry', mouth: 'smile',    brows: 'soft',    blush: 0.85, extras: ['tears', 'sparkles', 'hearts'] , cat: 'love' },
  { id: 'cryAngry',       names: names('哭着生气', '哭著生氣', 'Crying Angry'),   eyes: 'wideCry', mouth: 'caret',    brows: 'angry',   blush: 0.65, extras: ['tears', 'anger'] , cat: 'angry' },
  { id: 'cryHide',        names: names('躲起来哭', '躲起來哭', 'Hiding Tears'),   eyes: 'wideCry', mouth: 'wavy',     brows: 'sad',     blush: 0.30, extras: ['tears', 'gloomPink', 'sweat'] , cat: 'sad' },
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
    boltFx: [26, -19], snowFx: [-24, -19], fireFx: [-25, -19], orbitFx: [0, -17],
    wishTrail: [0, -16], wingHeart: [0, -15], sugarPaws: [-9, -16],
    bubbles: [-26, -18], petals: [24, -15], confetti: [-24, -15],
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
    snot:     [0, -2.7],     // 鼻尖正中
  };
  const FX_EXTRA = { zzz: { scale: 0.72, rot: -16 } };
  const placed = [];
  return extras.map((sid, k) => {
    const band = isBandFx(sid);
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

/* =========================================================
 * 语义浮雕画布（PBR 高度图专用）
 *   renderFace 画颜色稿的同时，通过代理 ctx 并行画一张「哪里凹 / 哪里凸」的编码图：
 *     R 通道 = 高度（0 凹到底，128 平，255 凸到顶）
 *     G 通道 = 旧算法标记（>=128 表示该处沿用旧的「按颜色 alpha + 反亮度」高度）
 *   惊讶眼（wide / wideAngry / wideSad）整片走旧标记，保证外观和以前一模一样。
 * ========================================================= */
const RELIEF_TAG_FLAT = 0.5;
// B stores roughness separately from height: a glossy tongue can sit inside a mouth.
const reliefState = { tag: RELIEF_TAG_FLAT, legacy: false, finish: 'ink' };
function withFinish(finish, paint) {
  const prev = reliefState.finish;
  reliefState.finish = finish;
  try { return paint(); } finally { reliefState.finish = prev; }
}
function roughnessFor(finish, h) {
  switch (finish) {
    case 'eyes': return h < .4 ? .84 : h > .93 ? .12 : .23;
    case 'mouth': return h < .12 ? .93 : h < .30 ? .81 : h < .38 ? .64 : h < .53 ? .55 : h < .7 ? .45 : .24;
    case 'glass': return h < .4 ? .63 : .18;
    case 'wet': return .12;
    case 'skin': return .79;
    case 'deco': return h < .4 ? .84 : h > .95 ? .35 : .63;
    default: return .86;
  }
}
const iconReliefLayers = new WeakMap();

function withReliefTag(tag, legacy, fn) {
  const pTag = reliefState.tag, pLegacy = reliefState.legacy;
  reliefState.tag = tag == null ? RELIEF_TAG_FLAT : tag;
  reliefState.legacy = Boolean(legacy);
  try { return fn(); } finally { reliefState.tag = pTag; reliefState.legacy = pLegacy; }
}

function reliefPaintColor() {
  if (reliefState.legacy) return 'rgb(128,255,0)';
  const v = Math.max(0, Math.min(1, reliefState.tag));
  return `rgb(${Math.round(v * 255)},0,${Math.round(255 * roughnessFor(reliefState.finish, v))})`;
}

function makeReliefContextProxy(real, rel) {
  const pathMethods = new Set([
    'beginPath', 'closePath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo',
    'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'clip', 'setLineDash',
  ]);
  const xformMethods = new Set([
    'save', 'restore', 'scale', 'translate', 'rotate', 'transform',
    'setTransform', 'resetTransform',
  ]);
  const mirrorProps = new Set([
    'globalAlpha', 'globalCompositeOperation', 'lineWidth', 'lineCap', 'lineJoin',
    'miterLimit', 'font', 'textAlign', 'textBaseline', 'imageSmoothingEnabled',
  ]);
  const copyStroke = () => {
    rel.lineWidth = real.lineWidth;
    rel.lineCap = real.lineCap;
    rel.lineJoin = real.lineJoin;
    rel.miterLimit = real.miterLimit;
  };
  return new Proxy(real, {
    get(target, prop) {
      if (prop === '__reliefMeta') return { rel, state: reliefState };
      const val = target[prop];
      if (typeof val !== 'function') return val;
      if (pathMethods.has(prop) || xformMethods.has(prop)) {
        return (...args) => {
          const r = val.apply(target, args);
          try {
            if (typeof rel[prop] === 'function') rel[prop](...args);
          } catch (e) {}
          return r;
        };
      }
      if (prop === 'fill') {
        return (...args) => {
          const r = val.apply(target, args);
          try { rel.fillStyle = reliefPaintColor(); rel.fill(...args); } catch (e) {}
          return r;
        };
      }
      if (prop === 'stroke') {
        return (...args) => {
          const r = val.apply(target, args);
          try { rel.strokeStyle = reliefPaintColor(); copyStroke(); rel.stroke(...args); } catch (e) {}
          return r;
        };
      }
      if (prop === 'fillRect') {
        return (...args) => {
          const r = val.apply(target, args);
          try { rel.fillStyle = reliefPaintColor(); rel.fillRect(...args); } catch (e) {}
          return r;
        };
      }
      if (prop === 'strokeRect') {
        return (...args) => {
          const r = val.apply(target, args);
          try { rel.strokeStyle = reliefPaintColor(); copyStroke(); rel.strokeRect(...args); } catch (e) {}
          return r;
        };
      }
      if (prop === 'fillText') {
        return (...args) => {
          const r = val.apply(target, args);
          try {
            rel.font = target.font; rel.textAlign = target.textAlign; rel.textBaseline = target.textBaseline;
            rel.fillStyle = reliefPaintColor(); rel.fillText(...args);
          } catch (e) {}
          return r;
        };
      }
      if (prop === 'strokeText') {
        return (...args) => {
          const r = val.apply(target, args);
          try {
            rel.font = target.font; rel.textAlign = target.textAlign; rel.textBaseline = target.textBaseline;
            rel.strokeStyle = reliefPaintColor(); copyStroke(); rel.strokeText(...args);
          } catch (e) {}
          return r;
        };
      }
      if (prop === 'drawImage') {
        return (...args) => {
          const r = val.apply(target, args);
          try {
            const img = args[0];
            const relImg = iconReliefLayers.get(img);
            if (relImg) rel.drawImage(relImg, ...args.slice(1));
            else if (args.length >= 5) {
              rel.fillStyle = reliefPaintColor();
              rel.fillRect(args[1], args[2], args[3], args[4]);
            }
          } catch (e) {}
          return r;
        };
      }
      if (prop === 'clearRect') {
        // 主画布的清空由 renderFace 自己做；浮雕画布底色是中性灰，不能被清成透明
        return (...args) => val.apply(target, args);
      }
      if (typeof prop === 'string' && prop.startsWith('create')) {
        return val.bind(target);
      }
      return val.bind(target);
    },
    set(target, prop, value) {
      target[prop] = value;
      if (mirrorProps.has(prop)) {
        try { rel[prop] = value; } catch (e) {}
      }
      return true;
    },
  });
}

/**
 * 把表情绘制到画布上（正方形画布，内容自动清空）。
 * @param {HTMLCanvasElement} canvas
 * @param {object} state 表情参数
 * @param {object} opts { blink: 0~1, reliefCanvas?: HTMLCanvasElement }
 */
export function renderFace(canvas, state = {}, opts = {}) {
  const size = Math.min(canvas.width, canvas.height);
  const rawCtx = canvas.getContext('2d');
  let ctx = rawCtx;
  const reliefCanvas = opts.reliefCanvas;
  if (reliefCanvas) {
    if (reliefCanvas.width !== canvas.width) reliefCanvas.width = canvas.width;
    if (reliefCanvas.height !== canvas.height) reliefCanvas.height = canvas.height;
    const rel = reliefCanvas.getContext('2d');
    rel.setTransform(1, 0, 0, 1, 0, 0);
    rel.globalAlpha = 1;
    rel.globalCompositeOperation = 'source-over';
    rel.fillStyle = 'rgb(128,0,255)';
    rel.fillRect(0, 0, reliefCanvas.width, reliefCanvas.height);
    reliefState.tag = RELIEF_TAG_FLAT;
    reliefState.legacy = false;
    ctx = makeReliefContextProxy(rawCtx, rel);
  }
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
  const blushAmount = blushStrength(state);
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
  const rngBlush = makeRng(hashStr('smile|soft|w|none|blush'));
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
    followEyes: !!state.followEyes,
    pupilScale: Number.isFinite(state.pupilScale) ? clamp(state.pupilScale, .3, 1.15) : 1,
    gazeX: opts.gazeX || 0, gazeY: opts.gazeY || 0,
    hlOn: state.highlightStyle !== 'none' && (state.highlightOn == null ? DEFAULT_FACE_STATE.highlightOn : Boolean(state.highlightOn)),
    hlScale: Number.isFinite(state.highlightScale) ? clamp(state.highlightScale, .4, 1.8) : DEFAULT_FACE_STATE.highlightScale,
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
    wideRing: state.wideRing == null ? DEFAULT_FACE_STATE.wideRing : Boolean(state.wideRing),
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
    withFinish('skin', () => drawBlush(ctx, o, blushAmount, rngBlush));
  }

  if (layer === 'face' || layer === 'all') {
    if (opts.patternInFace !== false) drawJellyPattern(ctx, o, state.patternStyle || 'none');
    withFinish('eyes', () => drawEyes(ctx, o, eyeStyle, blink, rngL, rngR));
    drawBrows(ctx, o, browStyle, rngBrow);
    withFinish('mouth', () => drawMouth(ctx, o, mouthStyle));
    const glassesOn = state.glassesStyle ? true : Boolean(state.glasses);
    if (glassesOn) withFinish('glass', () => drawGlasses(ctx, o, rngDeco));
  }

  if (layer === 'deco' || layer === 'all') {
    if (layer === 'deco' && opts.patternInDeco !== false) drawJellyPattern(ctx, o, state.patternStyle || 'none');
    withFinish('deco', () => drawDecoLayer(ctx, o, extras, state.accessories, rngDeco, 'skip'));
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
