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
  { id: 'berry', names: { 'zh-CN': '草莓牛奶', 'zh-TW': '草莓牛奶', en: 'Strawberries' } },
  { id: 'bow', names: { 'zh-CN': '奶油蝴蝶结', 'zh-TW': '奶油蝴蝶結', en: 'Bows' } },
  { id: 'bun', names: { 'zh-CN': '软糖兔', 'zh-TW': '軟糖兔', en: 'Bunnies' } },
  { id: 'flan', names: { 'zh-CN': '樱桃布丁', 'zh-TW': '櫻桃布丁', en: 'Puddings' } },
  { id: 'donut', names: { 'zh-CN': '彩糖甜甜圈', 'zh-TW': '彩糖甜甜圈', en: 'Donuts' } },
  { id: 'candy', names: { 'zh-CN': '糖果纸', 'zh-TW': '糖果紙', en: 'Candies' } },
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

  if (style === 'skinGroove') drawSkinGroove(ctx, size, k, alpha);
  else if (style === 'skinRidge') drawSkinRidge(ctx, size, k, alpha);
  else {
    ctx.scale(k,k);
    drawPrint(ctx, style, color, rng);
  }
  ctx.restore();
  if (!o.transparent) {
    ctx.save(); ctx.fillStyle='#fff'; ctx.fillRect(0,0,8,8); ctx.restore();
  }
  return canvas;
}

// 512-unit repeat. Draw wrapped copies of the same motif, never reroll at a seam.
function drawPrint(c, style, ink, rng) {
  const milk='#fff8e6', jam='#dd4869', leaf='#67b69a', honey='#ffc555', cocoa='#774054';
  const sweets=[ink,honey,leaf,'#a98ce5',jam,'#8dcaff'];
  function path(d,col=ink,w=0) {
    const p=new Path2D(d);
    if(w){ c.strokeStyle=col; c.lineWidth=w; c.stroke(p); }
    else { c.fillStyle=col; c.fill(p,'evenodd'); }
  }
  function dot(x,y,r,col=ink,h=r,a=0){
    c.beginPath(); c.ellipse(x,y,r,h,a,0,TAU); c.fillStyle=col; c.fill();
  }
  function at(x,y,a,s,draw){ c.save(); c.translate(x,y); c.rotate(a); c.scale(s,s); draw(); c.restore(); }
  function spark(col){path('M0 -12 Q2 -2 9 0 Q2 2 0 12 Q-2 2 -9 0 Q-2 -2 0 -12',col);}
  function band(y,w,col){c.fillStyle=col; c.fillRect(-1024,y,2560,w);}
  const stripes=['stripe','rainbow','checker','plaid','grid','wave','zigzag','marble'];
  if(stripes.includes(style)){
    if(style==='stripe'||style==='rainbow'){
      c.transform(1,0,-1,1,0,0);
      for(let i=0;i<8;i++){
        c.fillStyle=ink;
        if(style==='rainbow') for(let j=0;j<6;j++){
          c.fillStyle=sweets[j]; c.fillRect(i*128+j*18,0,18.5,512);
        } else { c.fillRect(i*128+14,0,34,512); c.fillRect(i*128+59,0,6,512); }
      }
    } else if(['checker','plaid','grid'].includes(style)){
      for(let axis=0;axis<2;axis++){
        for(let i=0;i<4;i++){
          const y=i*128;
          c.save(); c.globalAlpha*=style==='grid' ? .86 : .46;
          band(y+12,style==='grid'?4:64,ink);
          if(style==='plaid'){band(y+86,8,ink);band(y+101,3,ink);band(y+36,7,milk);}
          c.restore();
        }
        c.translate(512,0);c.rotate(Math.PI/2);
      }
    } else {
      const marble=style==='marble';
      for(let row=-1;row<=4;row++){
        let d='';
        for(let x=-16;x<=528;x+=4){
          const t=x*TAU/512, phase=(row+4)%4;
          const y=row*128+42+(marble?37*Math.sin(t+phase)+12*Math.sin(3*t+phase)+5*Math.sin(7*t):style==='wave'?18*Math.cos(3*t):24*(Math.abs(x/32-4*Math.round(x/128))-1));
          d+=(d?'L':'M')+x+' '+y;
        }
        path(d,ink,marble?14:18);
        at(0,24,0,1,()=>path(d,ink,5));
        if(marble)at(0,35,0,1,()=>path(d,milk,3));
      }
    }
    return;
  }
  function motif(i,j){
    const n=i+j;
    switch(style){
      case 'dots': dot(0,0,n%2?15:23); break;
      case 'star': path('M0 -41 L13 -16 40 -12 20 8 25 36 0 23 -25 36 -20 8 -40 -12 -13 -16Z'); dot(-10,-7,4,milk); break;
      case 'heart': path('M0 37 C-78 -12 -22 -54 0 -22 C22 -54 78 -12 0 37');dot(-20,-15,6,milk,4,-.7);break;
      case 'spiral':path('M0 0 C-1 -12 19 -8 16 6 C10 31 -31 21 -27 -7 C-21 -44 37 -40 39 0',ink,9);break;
      case 'cloud':path('M-28 22 C-55 20 -51 -13 -28 -12 C-21 -43 17 -41 21 -14 C51 -19 56 20 29 22Z');dot(-13,-2,4,cocoa);dot(13,-2,4,cocoa);path('M-5 3 Q0 10 5 3',cocoa,3);break;
      case 'bubble': case 'ring':
        c.beginPath();c.arc(0,0,32,0,TAU);c.strokeStyle=ink;c.lineWidth=style==='ring'?12:6;c.stroke();
        if(style==='bubble'){path('M-21 -6 Q-18 -17 -8 -21',milk,6);dot(14,17,4,milk);}break;
      case 'sprinkle':path('M-14 0H14',sweets[n%6],12);break;
      case 'confetti':path('M-13 -8H13V8H-13Z',sweets[n%6]);break;
      case 'flower':case 'sakura':case 'clover':
        for(let a=0;a<(style==='clover'?4:5);a++)at(0,0,a*TAU/(style==='clover'?4:5),1,()=>{
          if(style==='flower')dot(0,-21,13,ink,20);
          else if(style==='sakura')path('M0 0 Q-26 -22 -9 -42 L0 -34 9 -42 Q26 -22 0 0');
          else path('M0 1 C-38 -23 -13 -48 0 -32 C13 -48 38 -23 0 1');
          path('M0 -7V-16',milk,3);
        });dot(0,0,9,style==='clover'?milk:honey);break;
      case 'lightning':path('M-3 -40H25L6 -9H30L-16 42L-5 7H-28Z');break;
      case 'leopard':path('M-29 6 C-42 -39 -2 -38 14 -28 M30 -12 Q43 34 0 29 L-13 25',ink,13);dot(1,-2,10,ink,7);break;
      case 'tiger':path('M-62 -25 Q-15 -20 64 19 Q-36 5 -62 -25 M-35 8 Q-5 14 24 38 Q-23 25 -35 8');break;
      case 'cow':path('M-54 -9 C-70 -41 -25 -62 -5 -42 C8 -23 42 -52 52 -12 C68 35 18 18 5 42 C-12 63 -62 45 -48 20 Q-39 6 -54 -9');break;
      case 'paw':path('M-31 14 Q-3 -28 28 11 C49 40 19 42 3 34 C-15 35 -43 44 -31 14');
        for(const s of [-1,1]){dot(s*31,-9,9,ink,12,s*.47);dot(s*12,-25,10,ink,14,s*.16);}break;
      case 'moon':path('M14 -38 A40 40 0 1 0 38 18 A36 36 0 0 1 14 -38');at(22,-16,0,1,()=>spark(honey));break;
      case 'cherry':path('M-23 13 Q0 -5 3 -32 Q23 -18 22 12',leaf,5);dot(-13,-30,17,leaf,7,-.3);
        for(const s of [-1,1]){dot(s*22,18,19,ink);dot(s*22-6,12,5,milk);}break;
      case 'lemon':dot(0,0,41,ink);dot(0,0,35,milk);for(let a=0;a<8;a++)at(0,0,a*TAU/8,1,()=>path('M0 -5L-10 -29Q0 -34 10 -29Z'));break;
      case 'diamond':path('M0 -43L29 0L0 43L-29 0Z M0 -18L12 0L0 18L-12 0Z');break;
      case 'triangle':path('M0 -33L36 28H-36Z');break;
      case 'berry':path('M-34 -8 C-40 -39 40 -39 34 -8 Q0 82 -34 -8');path('M0 -20L-26 -32L-8 -32L0 -44L9 -32L27 -32L15 -21L23 -13L1 -20L-15 -11Z',leaf);
        for(let y=0;y<3;y++)for(let x=0;x<3-y;x++)dot((x-1+y/2)*15,y*13-6,3,milk,4);break;
      case 'bow':path('M0 -7 Q-49 -50 -41 0 Q-49 50 0 7 Q49 50 41 0 Q49 -50 0 -7');path('M-21 -5L0 1L21 -5',milk,4);dot(0,0,10,ink);break;
      case 'bun':for(const s of [-1,1]){dot(s*16,-21,12,ink,26,s*.2);dot(s*16,-23,5,milk,16,s*.2);}dot(0,11,36,ink,28);dot(-13,9,4,cocoa);dot(13,9,4,cocoa);path('M-8 17Q-4 24 0 17Q4 24 8 17',cocoa,3);break;
      case 'flan':path('M-25 -16H25L38 27Q0 40 -38 27Z',honey);path('M-30 -5L-25 -18H25L30 -5Q15 5 10 -4Q-1 -12 -10 -3Q-22 6 -30 -5',ink);dot(0,-21,16,milk,9);dot(2,-33,9,jam);dot(-13,11,4,cocoa);dot(13,11,4,cocoa);break;
      case 'donut':for(const [y,col] of [[4,honey],[-2,ink]])at(0,y,0,1,()=>path('M-40 0A40 38 0 1 0 40 0A40 38 0 1 0 -40 0 M-14 0A14 14 0 1 0 14 0A14 14 0 1 0 -14 0',col));for(let a=0;a<9;a++)at(0,-2,a*TAU/9,1,()=>dot(0,-27,6,[milk,leaf,jam][a%3],2.5,a));break;
      case 'candy':path('M-45 -21L0 0L45 -21L45 21L0 0L-45 21Z');dot(0,0,25,ink);path('M-12 -13Q0 -4 -2 17 M0 -17Q12 -7 11 10',milk,5);break;
    }
  }
  const scatter=['sprinkle','confetti','cow','leopard','tiger'].includes(style);
  const count=['sprinkle','confetti'].includes(style)?8:4, step=512/count;
  for(let j=0;j<count;j++)for(let i=0;i<count;i++){
    const x=(i+.5+(j%2)*.5)*step, y=(j+.5)*step;
    const angle=(rng()-.5)*(scatter?3:.52), s=.83+rng()*.17;
    for(const dx of [0,-512,512])for(const dy of [0,-512,512]){
      if(x+dx > 584 || x+dx < -72 || y+dy < -76 || y+dy > 588)continue;
      at(x+dx,y+dy,angle,s,()=>motif(i,j));
      if(!scatter && style!=='dots')at(x+dx-32,y+dy-61,0,.82,()=>{
        if((i+j)%2)spark(ink);else {dot(0,0,6);dot(13,-8,3);}
      });
    }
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
