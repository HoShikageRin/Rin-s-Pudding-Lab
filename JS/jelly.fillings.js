import { pawOutline, pawPad, pawToes } from './paw.shape.js';
// jelly.fillings.js
// 果冻内馅：被冻在胶体内部的纯视觉配料（白圆球 / 爆爆珠 / 红豆 / 椰果粒 /
// 草莓果碎 / 软萌立体符号）。它们不是独立物理小球的模拟——每个配料都绑定在
// 构造果冻本体的一个四面体上，记录自己的重心坐标与局部基向量，每帧只根据
// 该四面体节点的当前位置重建实例矩阵，因此会跟随果冻一起位移、拉伸、压缩
// 和扭曲，不参与碰撞，也不给物理求解器增加任何节点或约束。
import * as THREE from 'three';

const TAU = Math.PI * 2;

// 各类型的内馅数量比例（用于“综合混搭”这类预设；界面默认用自由多选）
const TYPE_WEIGHTS = {
  mixed: {
    pearl: 0.30, boba: 0.14, redbean: 0.12, nata: 0.12, strawberry: 0.10,
    halfStrawberry: 0.07, halfPeach: 0.06, heart: 0.04, star: 0.03, flower: 0.02,
  },
  pearl: { pearl: 1 },
  boba: { boba: 1 },
  redbean: { redbean: 1 },
  nata: { nata: 1 },
  strawberry: { strawberry: 1 },
  halfStrawberry: { halfStrawberry: 1 },
  halfPeach: { halfPeach: 1 },
  symbols: { heart: 0.42, star: 0.34, flower: 0.24 },
};

const SOLID_COLORS = {
  pearl: [0xffffff],
  boba: [0xffb56b, 0xff9fbd, 0xffe07a, 0xbfe8c8, 0xffc59e],
  redbean: [0x6a1e2a, 0x7a2532, 0x5c1822],
  nata: [0xf3eee2, 0xefe8d8, 0xf8f3e8],
  strawberry: [0xe23b50, 0xd42f46, 0xea4a5c],
  halfStrawberry: [0xffffff],
  halfPeach: [0xffffff],
  heart: [0xff9ebd, 0xffc6d8, 0xffe08c, 0xffffff],
  star: [0xffe07a, 0xfff2b8, 0xffb3c9, 0xfff7d6],
  flower: [0xd9c4ff, 0xb6e3ff, 0xffc9de, 0xc9f2d0],
};

// size：半尺寸范围，单位是果冻本体高度的比例；aspect：非球形配料的三轴拉伸范围
const KINDS = {
  pearl: { size: [0.034, 0.048], round: true, roughness: 0.18, geo: 'sphere' },
  boba: { size: [0.030, 0.042], round: true, roughness: 0.08, geo: 'sphere' },
  redbean: { size: [0.034, 0.046], aspect: { x: [0.92, 1.08], y: [0.58, 0.70], z: [0.68, 0.82] }, roughness: 0.42, geo: 'sweet', vc: true },
  nata: { size: [0.036, 0.050], aspect: { x: [0.82, 1.12], y: [0.78, 1.02], z: [0.82, 1.12] }, roughness: 0.30, geo: 'cube' },
  strawberry: { size: [0.034, 0.048], aspect: { x: [0.80, 1.12], y: [0.72, 1.05], z: [0.80, 1.12] }, roughness: 0.48, geo: 'sweet', vc: true },
  halfStrawberry: { size: [0.048, 0.064], aspect: { x: [0.85, 1.10], y: [0.85, 1.15], z: [0.72, 0.92] }, roughness: 0.35, geo: 'halfStrawberry', vc: true },
  halfPeach: { size: [0.050, 0.066], aspect: { x: [0.95, 1.18], y: [0.90, 1.10], z: [0.72, 0.95] }, roughness: 0.40, geo: 'halfPeach', vc: true },
  heart: { size: [0.044, 0.060], round: false, roughness: 0.28, geo: 'heart' },
  star: { size: [0.044, 0.060], round: false, roughness: 0.28, geo: 'star' },
  flower: { size: [0.044, 0.060], round: false, roughness: 0.28, geo: 'sweet', vc: true },
  bunny: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  bear: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  paw: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  donut: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  macaron: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  matcha: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  pudding: { size: [0.054, 0.072], roughness: 0.23, geo: 'sweet', vc: true },
  cookie: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  candy: { size: [0.054, 0.072], roughness: 0.23, geo: 'sweet', vc: true },
  dango: { size: [0.054, 0.072], roughness: 0.54, geo: 'sweet', vc: true },
  cherry: { size: [0.054, 0.072], roughness: 0.23, geo: 'sweet', vc: true },
  blueberry: { size: [0.054, 0.072], roughness: 0.23, geo: 'sweet', vc: true },
};

// ---------- 确定性随机数（让同一种子在重建后布局一致） ----------
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rng, lo, hi) {
  return lo + (hi - lo) * rng();
}

function normalizeGeometry(geo) {
  geo.computeBoundingBox();
  const b = geo.boundingBox;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  b.getSize(size);
  b.getCenter(center);
  geo.translate(-center.x, -center.y, -center.z);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const k = 2 / maxDim;
  geo.scale(k, k, k);
  return geo;
}

// 圆角方块：把球面投影到超椭球上（max 半边长 = 1），表面圆润不显棱角
function makeRoundedCube() {
  const g = new THREE.SphereGeometry(1, 22, 16);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const dx = x / len, dy = y / len, dz = z / len;
    const d = Math.pow(Math.abs(dx) ** 4 + Math.abs(dy) ** 4 + Math.abs(dz) ** 4, 1 / 4) || 1;
    const k = 1 / d;
    p.setXYZ(i, dx * k, dy * k, dz * k);
  }
  g.computeVertexNormals();
  return g;
}

// 柔和的果肉碎块：在球面上做平滑起伏，避免多面体的生硬棱角
function makeChunkGeometry() {
  const g = new THREE.SphereGeometry(1, 16, 12);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const dx = x / len, dy = y / len, dz = z / len;
    const bump = 1 + 0.15 * Math.sin(dx * 3.1 + 1.2) * Math.cos(dy * 2.7 - 0.4) + 0.10 * Math.sin(dz * 3.4 + dy * 1.3);
    p.setXYZ(i, dx * bump, dy * bump * 0.9, dz * bump);
  }
  g.computeVertexNormals();
  return g;
}

// 焊接共享顶点后平均法线，让挤出符号看起来圆润
function smoothGeometryNormals(geo) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  if (!nor) return;
  const map = new Map();
  const keys = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    keys[i] = k;
    let e = map.get(k);
    if (!e) { e = [0, 0, 0, []]; map.set(k, e); }
    e[0] += nor.getX(i); e[1] += nor.getY(i); e[2] += nor.getZ(i);
    e[3].push(i);
  }
  for (const e of map.values()) {
    const len = Math.hypot(e[0], e[1], e[2]) || 1;
    for (const i of e[3]) nor.setXYZ(i, e[0] / len, e[1] / len, e[2] / len);
  }
  nor.needsUpdate = true;
}

function makeHeartShape() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.32);
  shape.bezierCurveTo(0, 0.62, 0.42, 0.72, 0.62, 0.42);
  shape.bezierCurveTo(0.85, 0.05, 0.42, -0.38, 0, -0.82);
  shape.bezierCurveTo(-0.42, -0.38, -0.85, 0.05, -0.62, 0.42);
  shape.bezierCurveTo(-0.42, 0.72, 0, 0.62, 0, 0.32);
  return shape;
}

function makeStarShape() {
  const shape = new THREE.Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1.0 : 0.46;
    const a = (i / (points * 2)) * TAU - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function paintGeometry(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const count = g.attributes.position.count;
  const c = new THREE.Color(hex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function mergeColoredParts(parts) {
  const geos = parts.map(p => paintGeometry(p.geo, p.color));
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const g of geos) {
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    col.set(g.attributes.color.array, off * 3);
    off += cnt;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// 切半的草莓：红色外皮半球 + 浅粉切面 + 表面小籽
function makeHalfStrawberryGeometry() {
  const outer = new THREE.SphereGeometry(1, 22, 14, 0, Math.PI);
  const cut = new THREE.CircleGeometry(1, 30);
  cut.rotateY(Math.PI);
  const parts = [
    { geo: outer, color: 0xe23a52 },
    { geo: cut, color: 0xffdfe3 },
  ];
  parts.push({ geo: new THREE.CircleGeometry(.86,30).rotateY(Math.PI).translate(0,0,-.008), color: 0xff7588 },
    { geo: new THREE.CircleGeometry(.48,24).scale(.7,1.35,1).rotateY(Math.PI).translate(0,.1,-.016), color: 0xffe8cd });
  const rng = makeRng(0x51a7be77);
  for (let i = 0; i < 24; i++) {
    const theta = 0.18 * Math.PI + rng() * 0.64 * Math.PI;
    const phi = 0.08 * Math.PI + rng() * 0.84 * Math.PI;
    const nx = -Math.cos(phi) * Math.sin(theta);
    const ny = Math.cos(theta);
    const nz = Math.sin(phi) * Math.sin(theta);
    const seed = new THREE.SphereGeometry(0.055, 6, 4);
    seed.translate(nx * 0.985, ny * 0.985, nz * 0.985);
    parts.push({ geo: seed, color: 0xffe59a });
  }
  const fruit = mergeColoredParts(parts);
  const pos = fruit.attributes.position;
  for (let i=0; i<pos.count; i++) {
    const taper = .84 + .24 * pos.getY(i);
    pos.setX(i,pos.getX(i)*taper); pos.setZ(i,pos.getZ(i)*taper);
  }
  return normalizeGeometry(fruit);
}

// 切半的黄桃：桃色外半球 + 奶油色切面 + 中间露出的桃核
function makeHalfPeachGeometry() {
  const outer = new THREE.SphereGeometry(1, 22, 14, 0, Math.PI);
  const cut = new THREE.CircleGeometry(1, 30);
  cut.rotateY(Math.PI);
  const pit = new THREE.SphereGeometry(0.31, 14, 10).scale(1,1.4,.48);
  pit.translate(0, 0, -0.10);
  const geo = mergeColoredParts([
    { geo: outer, color: 0xffb46b },
    { geo: cut, color: 0xfff1c9 },
    { geo: new THREE.CircleGeometry(.82,30).rotateY(Math.PI).translate(0,0,-.008), color: 0xffce60 },
    { geo: pit, color: 0xb96640 },
  ]);
  return normalizeGeometry(geo);
}

// Small parts share a single vertex-coloured instance mesh per recipe.
function makeSweet(kind) {
  const parts = [];
  const cream = 0xfff4df, pink = 0xff84a7, cocoa = 0x663636, gold = 0xffcb62;
  function add(geo, color, x=0, y=0, z=0, tilt=0) {
    parts.push({geo: geo.rotateZ(tilt).translate(x,y,z), color});
  }
  function oval(color, x,y,z, w,h=w,d=w, tilt=0) {
    const n = w < .2 ? 8 : 16;
    add(new THREE.SphereGeometry(1,n,n/2).scale(w,h,d),color,x,y,z,tilt);
  }
  function ring(color, radius, tube, z) {
    add(new THREE.TorusGeometry(radius,tube,8,24),color,0,0,z);
  }
  function face(z,y) {
    for (const side of [-1,1]) {
      oval(cocoa,side*.31,y,z,.075,.10,.055);
      oval(pink,side*.49,y-.13,z-.07,.12,.065,.06);
    }
    oval(cocoa,0,y-.13,z+.055,.07,.05,.035);
  }
  switch (kind) {
    case 'bunny': case 'bear': {
      const rabbit = kind === 'bunny', fur = rabbit ? cream : 0xd99357;
      oval(fur,0,0,0,.88,.73,.57);
      for (const s of [-1,1]) {
        const x=s*(rabbit ? .38 : .58), y=rabbit ? .92 : .54;
        oval(fur,x,y,0,rabbit ? .24 : .32,rabbit ? .62 : .32,.21,-s*.17);
        oval(rabbit?pink:cream,x,y,.16,rabbit ? .12 : .18,rabbit ? .42 : .18,.065,-s*.17);
      }
      face(.52,0); break;
    }
    case 'paw': {
      // One continuous bevel around the marshmallow; pads sink into its front face.
      const k = .15;
      function mould(contour, depth, bevel) {
        const shape = new THREE.Shape();
        contour(shape,k,-k);
        return new THREE.ExtrudeGeometry(shape, {
          depth, curveSegments: 5, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4,
        }).translate(0,0,-depth/2);
      }
      add(mould(pawOutline,.32,.094),cream);
      add(mould(pawPad,.055,.052),pink,0,0,.254);
      pawToes((x,y,w,h,a)=>{
        const toe = new THREE.SphereGeometry(1,16,10).scale(w*k,h*k,.081);
        add(toe,pink,x*k,-y*k,.25,-a);
      });
      break;
    }
    case 'donut':
      ring(0xe89b51,.66,.34,0); ring(pink,.66,.31,.115);
      for(let i=0;i<12;i++) {
        const t=i*TAU/12;
        oval([cream,gold,0x80ede2,cocoa][i%4],.66*Math.cos(t),.66*Math.sin(t),.425,.106,.038,.035,t*3.5);
      }
      break;
    case 'macaron': case 'matcha': {
      const shell=kind==='matcha'?0x9dce76:0xfa86ad;
      oval(cream,0,0,0,.94,.24,.94);
      for(const s of [-1,1]) {
        oval(shell,0,s*.29,0,1,.32,1);
        add(new THREE.TorusGeometry(.91,.075,6,24).rotateX(Math.PI/2),shell,0,s*.205);
      }
      break;
    }
    case 'pudding':
      add(new THREE.CylinderGeometry(.64,.88,1.08,24),0xffdc77);
      add(new THREE.CylinderGeometry(.65,.69,.16,24),0xb65129,0,.51);
      oval(cream,0,.63,0,.39,.2,.39); oval(0xf33355,.06,.87,0,.2);
      face(.71,-.06); break;
    case 'cookie':
      add(new THREE.CylinderGeometry(.95,.95,.32,24).rotateX(Math.PI/2),0xeeb36e);
      for(const side of [-1,1]) {
        ring(0xeeb36e,.84,.113,side*.12);
        for(let i=0;i<9;i++) {
          const a=i*2.4,r=.22+.055*i;
          oval(cocoa,r*Math.cos(a),r*Math.sin(a),side*.164,.112,.088,.061,a);
        }
      }
      break;
    case 'candy':
      oval(0xa49afe,0,0,0,.66,.53,.53);
      for(const s of [-1,1]) {
        add(new THREE.CylinderGeometry(.38,.1,.55,8).rotateZ(-s*Math.PI/2),0xffafce,s*.86);
        oval(cream,s*.19,0,0,.085,.52,.52);
      }
      break;
    case 'dango':
      add(new THREE.CylinderGeometry(.047,.047,2.52,8),0xc67c42,0,-.2);
      [0x9ed97e,cream,pink].forEach((c,i)=>oval(c,0,(i-1)*.69,0,.45,.395,.45));
      break;
    case 'cherry':
      for(const s of [-1,1]) {
        oval(0xe93751,s*.45,-.32,0,.49,.5,.48);
        add(new THREE.CylinderGeometry(.035,.05,1,7),0x66944c,s*.23,.42,0,s*.47);
      }
      oval(0x91d564,.29,.89,0,.39,.15,.1,.24); break;
    case 'blueberry':
      oval(0x6566bd,0,0,0,1,.97,.94); ring(0x44437a,.29,.095,.889);
      oval(0x363766,0,0,.92,.26,.26,.05); break;
    case 'flower':
      for(let i=0;i<5;i++) {
        const a=i*TAU/5;
        oval(0xffa8c9,-.55*Math.sin(a),.55*Math.cos(a),0,.38,.5,.25,a);
      }
      oval(gold,0,0,0,.4,.4,.34); break;
    case 'redbean':
      oval(0x812c40,0,0,0,1,.96,.92); oval(0xffbd99,0,-.27,.85,.46,.17,.09); break;
    case 'strawberry':
      add(makeChunkGeometry(),0xf13954);
      for(const s of [-1,1]) oval(0xffda92,s*.32,.18,.91,.07,.14,.095,s*.2);
      oval(0xffda92,0,-.3,.96,.07,.14,.095); break;
  }
  return normalizeGeometry(mergeColoredParts(parts));
}

function makeGeometry(kind) {
  const def = KINDS[kind];
  if (def.geo === 'sphere') return new THREE.SphereGeometry(1, 18, 14);
  if (def.geo === 'cube') return makeRoundedCube();
  if (def.geo === 'sweet') return makeSweet(kind);
  if (def.geo === 'halfStrawberry') return makeHalfStrawberryGeometry();
  if (def.geo === 'halfPeach') return makeHalfPeachGeometry();
  let shape;
  if (def.geo === 'heart') shape = makeHeartShape();
  else shape = makeStarShape();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.16,
    bevelSegments: 4,
    curveSegments: 16,
    steps: 1,
  });
  geo.computeVertexNormals();
  smoothGeometryNormals(geo);
  return normalizeGeometry(geo);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function createJellyFillings(body, options = {}) {
  let opts = { type: 'mixed', density: 55, scale: 1, ...options };
  let group = null;
  let entries = [];
  let profileRef = null;
  let transparentOn = false;

  // 惯性滞后：记录上一帧本体的世界位姿/速度，用来求本体的世界加速度、角速度和角加速度
  let lastTime = 0;
  let prevWorldPos = null;
  let prevWorldQuat = null;
  let prevVel = null;
  let prevOmega = null;
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpQuatPrev = new THREE.Quaternion();
  const invQuat = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();

  function resetMotion() {
    lastTime = 0;
    prevWorldPos = null;
    prevWorldQuat = null;
    prevVel = null;
    prevOmega = null;
  }

  function disposeContent() {
    if (group) {
      if (group.parent) group.parent.remove(group);
      for (const e of entries) {
        if (e.mesh.dispose) e.mesh.dispose();
        if (e.mesh.geometry) e.mesh.geometry.dispose();
        if (e.mesh.material) e.mesh.material.dispose();
      }
      group = null;
    }
    entries = [];
    transparentOn = false;
  }

  function build() {
    disposeContent();
    resetMotion();
    profileRef = null;
    const type = opts.type || 'mixed';
    const density = Number.isFinite(Number(opts.density)) ? clamp(Number(opts.density), 0, 100) : 55;
    let weights = null;
    if (opts.types && typeof opts.types === 'object') {
      // 自由搭配：传入 { 类型: 权重(布尔/数字) } 的对象
      weights = {};
      for (const k of Object.keys(opts.types)) {
        if (opts.types[k] && KINDS[k]) weights[k] = Number(opts.types[k]) || 1;
      }
    } else {
      weights = KINDS[type] ? { [type]: 1 } : TYPE_WEIGHTS[type] || null;
    }
    if (!weights || !Object.keys(weights).length || density <= 0) return;

    const phys = body && body.phys;
    const profile = body && (body.physProfile || body.profile);
    if (!phys || !phys._pos || !phys.tets || !profile || typeof profile.radiusAt !== 'function') return;
    profileRef = profile;

    const rest = phys._pos;
    const tets = phys.tets;
    const tetCountAll = (phys.tetCount != null) ? phys.tetCount : Math.floor(tets.length / 4);
    const bodyTetCount = Math.min(
      tetCountAll,
      (phys.bodyTetCount != null) ? phys.bodyTetCount : tetCountAll
    );
    if (bodyTetCount <= 0) return;

    // 为果冻本体的每个四面体预计算静止逆矩阵（3x3 行主序）
    const bodyTets = [];
    const invRest = new Float64Array(bodyTetCount * 9);
    for (let t = 0; t < bodyTetCount; t++) {
      const i0 = tets[t * 4] * 3, i1 = tets[t * 4 + 1] * 3, i2 = tets[t * 4 + 2] * 3, i3 = tets[t * 4 + 3] * 3;
      const ax = rest[i1] - rest[i0], ay = rest[i1 + 1] - rest[i0 + 1], az = rest[i1 + 2] - rest[i0 + 2];
      const bx = rest[i2] - rest[i0], by = rest[i2 + 1] - rest[i0 + 1], bz = rest[i2 + 2] - rest[i0 + 2];
      const cx = rest[i3] - rest[i0], cy = rest[i3 + 1] - rest[i0 + 1], cz = rest[i3 + 2] - rest[i0 + 2];
      const det = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      if (!Number.isFinite(det) || Math.abs(det) < 1e-12) continue;
      const inv = [
        (by * cz - bz * cy) / det, (bz * cx - bx * cz) / det, (bx * cy - by * cx) / det,
        (cy * az - cz * ay) / det, (cz * ax - cx * az) / det, (cx * ay - cy * ax) / det,
        (ay * bz - az * by) / det, (az * bx - ax * bz) / det, (ax * by - ay * bx) / det,
      ];
      const slot = bodyTets.length;
      bodyTets.push(t);
      invRest.set(inv, slot * 9);
    }
    if (!bodyTets.length) return;

    const H = profile.height || body.heightRange || 3.8;
    const bottom = (profile.bottom != null) ? profile.bottom : (body.bottomY || 0);
    const scaleMul = clamp(Number.isFinite(Number(opts.scale)) ? Number(opts.scale) : 1, 0.35, 2.0);
    const targetCount = Math.round(density);
    if (targetCount <= 0) return;

    const seed = hashString(`${Object.keys(weights).sort().join(',')}|${targetCount}|${scaleMul.toFixed(2)}`);
    const rng = makeRng(seed);

    const kindNames = Object.keys(weights);
    let totalWeight = 0;
    for (const k of kindNames) totalWeight += weights[k];
    function pickKind() {
      const rv = rng() * totalWeight;
      let acc = 0;
      for (const k of kindNames) {
        acc += weights[k];
        if (rv <= acc) return k;
      }
      return kindNames[kindNames.length - 1];
    }

    const yMin = bottom + H * 0.085;
    const yMax = bottom + H * 0.86;
    const placed = [];

    for (let n = 0; n < targetCount; n++) {
      const kind = pickKind();
      const def = KINDS[kind];
      const s = randRange(rng, def.size[0], def.size[1]) * H * scaleMul;
      let found = null;
      for (let attempt = 0; attempt < 600; attempt++) {
        const slot = Math.floor(rng() * bodyTets.length);
        const t = bodyTets[slot];
        const t4 = t * 4;
        const i0 = tets[t4], i1 = tets[t4 + 1], i2 = tets[t4 + 2], i3 = tets[t4 + 3];
        let u1, u2, u3;
        do {
          u1 = rng();
          u2 = rng();
          u3 = rng();
        } while (u1 + u2 + u3 > 1);
        const w0 = 1 - u1 - u2 - u3;
        const a3 = i0 * 3, b3 = i1 * 3, c3 = i2 * 3, d3 = i3 * 3;
        const px = rest[a3] * w0 + rest[b3] * u1 + rest[c3] * u2 + rest[d3] * u3;
        const py = rest[a3 + 1] * w0 + rest[b3 + 1] * u1 + rest[c3 + 1] * u2 + rest[d3 + 1] * u3;
        const pz = rest[a3 + 2] * w0 + rest[b3 + 2] * u1 + rest[c3 + 2] * u2 + rest[d3 + 2] * u3;
        if (py < yMin || py > yMax) continue;
        const R = profile.radiusAt(py);
        if (!(R > 0)) continue;
        const margin = s * 1.45;
        if (R < margin * 2.2) continue;
        const mr = Math.hypot(px, pz);
        if (mr > Math.min(R * 0.86, R - margin)) continue;
        let ok = true;
        for (let q = 0; q < placed.length; q++) {
          const other = placed[q];
          const dx = px - other.px, dy = py - other.py, dz = pz - other.pz;
          const minD = (s + other.s) * 0.95;
          if (dx * dx + dy * dy + dz * dz < minD * minD) { ok = false; break; }
        }
        if (!ok) continue;
        found = { slot, ids: [i0, i1, i2, i3], w: [w0, u1, u2, u3], px, py, pz, s, loY: yMin, hiY: yMax, margin };
        break;
      }
      if (!found) continue;
      placed.push({ ...found, kind });
    }
    if (!placed.length) return;

    // 组装 instance 变换：B = R * diag(scale)（3x3 行主序）
    const euler = new THREE.Euler();
    const quat = new THREE.Quaternion();
    const mat4 = new THREE.Matrix4();
    for (const item of placed) {
      const def = KINDS[item.kind];
      let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      if (!def.round) {
        if (def.geo === 'sweet' || def.geo === 'heart' || def.geo === 'star') {
          euler.set(randRange(rng,-.44,.25), randRange(rng,-.65,.65), randRange(rng,-.72,.72));
        } else euler.set(rng() * TAU, rng() * TAU, rng() * TAU);
        quat.setFromEuler(euler);
        mat4.makeRotationFromQuaternion(quat);
        const e = mat4.elements;
        // 列主序 e[col*4+row] -> 行主序 R[row*3+col]
        R = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
      }
      let sx = item.s, sy = item.s, sz = item.s;
      if (def.aspect) {
        sx = item.s * randRange(rng, def.aspect.x[0], def.aspect.x[1]);
        sy = item.s * randRange(rng, def.aspect.y[0], def.aspect.y[1]);
        sz = item.s * randRange(rng, def.aspect.z[0], def.aspect.z[1]);
      }
      const B = [
        R[0] * sx, R[1] * sy, R[2] * sz,
        R[3] * sx, R[4] * sy, R[5] * sz,
        R[6] * sx, R[7] * sy, R[8] * sz,
      ];
      item.B = B;
    }

    const byKind = new Map();
    for (const item of placed) {
      let arr = byKind.get(item.kind);
      if (!arr) { arr = []; byKind.set(item.kind, arr); }
      arr.push(item);
    }

    group = new THREE.Group();
    group.name = 'jellyFillings';

    const col = new THREE.Color();
    for (const [kind, items] of byKind) {
      const def = KINDS[kind];
      const colors = SOLID_COLORS[kind] || [0xffffff];
      const geo = makeGeometry(kind);
      const mat = new THREE.MeshStandardMaterial({
        color: (def.vc || colors.length > 1) ? 0xffffff : colors[0],
        vertexColors: !!def.vc,
        roughness: def.roughness,
        metalness: 0.0,
        envMapIntensity: 0.75,
        side: THREE.FrontSide,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.name = `jellyFillings_${kind}`;
      mesh.userData.isFilling = true;
      const records = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!def.vc && colors.length > 1) {
          const c = colors[Math.floor(rng() * colors.length) % colors.length];
          col.setHex(c);
          mesh.setColorAt(i, col);
        }
        records.push({
          ids: item.ids,
          w: item.w,
          slot: item.slot,
          o: i * 16,
          B: item.B,
          off: [0, 0, 0],
          vel: [0, 0, 0],
          loY: item.loY,
          hiY: item.hiY,
          margin: item.margin,
        });
      }
      if (!def.vc && colors.length > 1 && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      group.add(mesh);
      entries.push({ mesh, tets, invRest, records });
    }

    if (body.group) body.group.add(group);
    update(body);
  }

  function update(target = body) {
    if (!entries.length || !target) return;
    const x = target.solver && target.solver.x;
    if (!x) return;

    // ---- 本体世界运动 → 内馅的惯性滞后（弹簧阻尼偏移，带夹紧） ----
    const now = (typeof performance !== 'undefined' && performance && performance.now)
      ? performance.now() : Date.now();
    let dt = lastTime > 0 ? (now - lastTime) / 1000 : 0;
    lastTime = now;
    if (!(dt > 0.0001)) dt = 0;
    if (dt > 0.05) dt = 0.05;

    let accW = null, omegaW = null, alphaW = null;
    const grp = target.group;
    tmpQuat.set(0, 0, 0, 1);
    if (grp) {
      grp.getWorldPosition(tmpPos);
      grp.getWorldQuaternion(tmpQuat);
      if (prevWorldPos && dt > 0) {
        const vx = (tmpPos.x - prevWorldPos.x) / dt;
        const vy = (tmpPos.y - prevWorldPos.y) / dt;
        const vz = (tmpPos.z - prevWorldPos.z) / dt;
        if (prevVel) {
          accW = [
            clamp((vx - prevVel[0]) / dt, -90, 90),
            clamp((vy - prevVel[1]) / dt, -90, 90),
            clamp((vz - prevVel[2]) / dt, -90, 90),
          ];
        }
        prevVel = [vx, vy, vz];
        if (prevWorldQuat) {
          invQuat.copy(prevWorldQuat).invert();
          tmpQuatPrev.copy(invQuat).multiply(tmpQuat);
          const sx = tmpQuatPrev.x, sy = tmpQuatPrev.y, sz = tmpQuatPrev.z;
          const sinHalf = Math.hypot(sx, sy, sz);
          let angle = 2 * Math.atan2(sinHalf, Math.abs(tmpQuatPrev.w));
          if (angle > Math.PI) angle -= TAU;
          if (sinHalf > 1e-6) {
            tmpV.set(sx / sinHalf, sy / sinHalf, sz / sinHalf).applyQuaternion(tmpQuat);
            omegaW = [
              clamp(tmpV.x * angle / dt, -14, 14),
              clamp(tmpV.y * angle / dt, -14, 14),
              clamp(tmpV.z * angle / dt, -14, 14),
            ];
          } else {
            omegaW = [0, 0, 0];
          }
          if (prevOmega) {
            alphaW = [
              clamp((omegaW[0] - prevOmega[0]) / dt, -260, 260),
              clamp((omegaW[1] - prevOmega[1]) / dt, -260, 260),
              clamp((omegaW[2] - prevOmega[2]) / dt, -260, 260),
            ];
          }
          prevOmega = omegaW;
        }
      } else {
        prevVel = null;
        prevOmega = null;
      }
      if (!prevWorldPos) prevWorldPos = new THREE.Vector3();
      prevWorldPos.copy(tmpPos);
      if (!prevWorldQuat) prevWorldQuat = new THREE.Quaternion();
      prevWorldQuat.copy(tmpQuat);
    }
    invQuat.copy(tmpQuat).invert();
    const inertiaOn = opts.inertiaOn !== false;
    const inertiaMul = inertiaOn
      ? clamp(Number.isFinite(Number(opts.inertia)) ? Number(opts.inertia) : 1, 0, 2.5)
      : 0;
    const kGain = 0.16 * inertiaMul;
    const forceActive = dt > 0 && !!(accW || omegaW || alphaW);

    for (const entry of entries) {
      const inv = entry.invRest;
      const arr = entry.mesh.instanceMatrix.array;
      for (const it of entry.records) {
        const ids = it.ids, w = it.w;
        const a3 = ids[0] * 3, b3 = ids[1] * 3, c3 = ids[2] * 3, d3 = ids[3] * 3;
        const w0 = w[0], w1 = w[1], w2 = w[2], w3 = w[3];
        const ax = x[a3], ay = x[a3 + 1], az = x[a3 + 2];
        const bx = x[b3], by = x[b3 + 1], bz = x[b3 + 2];
        const cx = x[c3], cy = x[c3 + 1], cz = x[c3 + 2];
        const dx = x[d3], dy = x[d3 + 1], dz = x[d3 + 2];
        const o = it.o;
        const px = w0 * ax + w1 * bx + w2 * cx + w3 * dx;
        const py = w0 * ay + w1 * by + w2 * cy + w3 * dy;
        const pz = w0 * az + w1 * bz + w2 * cz + w3 * dz;

        // F：当前四面体相对静止形状的变形梯度
        const m9 = it.slot * 9;
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        const wx = dx - ax, wy = dy - ay, wz = dz - az;
        const f00 = ux * inv[m9] + vx * inv[m9 + 3] + wx * inv[m9 + 6];
        const f01 = ux * inv[m9 + 1] + vx * inv[m9 + 4] + wx * inv[m9 + 7];
        const f02 = ux * inv[m9 + 2] + vx * inv[m9 + 5] + wx * inv[m9 + 8];
        const f10 = uy * inv[m9] + vy * inv[m9 + 3] + wy * inv[m9 + 6];
        const f11 = uy * inv[m9 + 1] + vy * inv[m9 + 4] + wy * inv[m9 + 7];
        const f12 = uy * inv[m9 + 2] + vy * inv[m9 + 5] + wy * inv[m9 + 8];
        const f20 = uz * inv[m9] + vz * inv[m9 + 3] + wz * inv[m9 + 6];
        const f21 = uz * inv[m9 + 1] + vz * inv[m9 + 4] + wz * inv[m9 + 7];
        const f22 = uz * inv[m9 + 2] + vz * inv[m9 + 5] + wz * inv[m9 + 8];

        // 惯性伪力：-a(平动) - α×r(欧拉) + ω²r - ω(ω·r)(离心)，再转回本体局部系
        const off = it.off, vel = it.vel;
        if (dt > 0 && (forceActive || off[0] !== 0 || off[1] !== 0 || off[2] !== 0
            || vel[0] !== 0 || vel[1] !== 0 || vel[2] !== 0)) {
          let fx = 0, fy = 0, fz = 0;
          if (forceActive && kGain > 0) {
            tmpV.set(px, py, pz).applyQuaternion(tmpQuat);
            const rxx = tmpV.x, ryy = tmpV.y, rzz = tmpV.z;
            if (accW) {
              fx -= accW[0]; fy -= accW[1]; fz -= accW[2];
            }
            if (omegaW) {
              const owx = omegaW[0], owy = omegaW[1], owz = omegaW[2];
              const w2 = owx * owx + owy * owy + owz * owz;
              const wd = owx * rxx + owy * ryy + owz * rzz;
              fx += rxx * w2 - owx * wd;
              fy += ryy * w2 - owy * wd;
              fz += rzz * w2 - owz * wd;
              if (alphaW) {
                const alx = alphaW[0], aly = alphaW[1], alz = alphaW[2];
                fx -= aly * rzz - alz * ryy;
                fy -= alz * rxx - alx * rzz;
                fz -= alx * ryy - aly * rxx;
              }
            }
            tmpV.set(fx, fy, fz).applyQuaternion(invQuat);
            fx = tmpV.x; fy = tmpV.y; fz = tmpV.z;
          }
          const kSpring = 52, kDamp = 7;
          vel[0] += (fx * kGain - kSpring * off[0] - kDamp * vel[0]) * dt;
          vel[1] += (fy * kGain - kSpring * off[1] - kDamp * vel[1]) * dt;
          vel[2] += (fz * kGain - kSpring * off[2] - kDamp * vel[2]) * dt;
          off[0] += vel[0] * dt;
          off[1] += vel[1] * dt;
          off[2] += vel[2] * dt;
          const offLen = Math.hypot(off[0], off[1], off[2]);
          if (offLen > 0.5) {
            const kk = 0.5 / offLen;
            off[0] *= kk; off[1] *= kk; off[2] *= kk;
            vel[0] *= kk; vel[1] *= kk; vel[2] *= kk;
          }
        }

        // 限位：把内馅夹在果冻本体轮廓内
        let fx2 = px + off[0], fy2 = py + off[1], fz2 = pz + off[2];
        if (profileRef && typeof profileRef.radiusAt === 'function') {
          if (fy2 < it.loY) fy2 = it.loY;
          else if (fy2 > it.hiY) fy2 = it.hiY;
          const R = profileRef.radiusAt(fy2);
          if (R > 0) {
            const lim = Math.max(0, Math.min(R * 0.88 - it.margin, R - it.margin));
            const rr = Math.hypot(fx2, fz2);
            if (rr > lim && rr > 1e-6) {
              const kk = lim / rr;
              fx2 *= kk; fz2 *= kk;
            }
          }
        }
        off[0] = fx2 - px;
        off[1] = fy2 - py;
        off[2] = fz2 - pz;

        arr[o + 12] = fx2;
        arr[o + 13] = fy2;
        arr[o + 14] = fz2;
        arr[o + 15] = 1;

        const B = it.B;
        // 列主序写入：col0 / col1 / col2
        const b00 = B[0], b10 = B[3], b20 = B[6];
        arr[o + 0] = f00 * b00 + f01 * b10 + f02 * b20;
        arr[o + 1] = f10 * b00 + f11 * b10 + f12 * b20;
        arr[o + 2] = f20 * b00 + f21 * b10 + f22 * b20;
        arr[o + 3] = 0;

        const b01 = B[1], b11 = B[4], b21 = B[7];
        arr[o + 4] = f00 * b01 + f01 * b11 + f02 * b21;
        arr[o + 5] = f10 * b01 + f11 * b11 + f12 * b21;
        arr[o + 6] = f20 * b01 + f21 * b11 + f22 * b21;
        arr[o + 7] = 0;

        const b02 = B[2], b12 = B[5], b22 = B[8];
        arr[o + 8] = f00 * b02 + f01 * b12 + f02 * b22;
        arr[o + 9] = f10 * b02 + f11 * b12 + f12 * b22;
        arr[o + 10] = f20 * b02 + f21 * b12 + f22 * b22;
        arr[o + 11] = 0;
      }
      entry.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // 出场过渡用：让内馅整体淡入/淡出（1 为完全不透明）
  function setOpacity(k) {
    const op = clamp(Number(k), 0, 1);
    const wantTransparent = op < 0.999;
    if (wantTransparent !== transparentOn) {
      transparentOn = wantTransparent;
      for (const e of entries) {
        const mat = e.mesh.material;
        if (!mat) continue;
        mat.transparent = wantTransparent;
        mat.depthWrite = !wantTransparent;
        mat.needsUpdate = true;
      }
    }
    for (const e of entries) {
      const mat = e.mesh.material;
      if (mat) mat.opacity = op;
    }
  }

  function rebuild(target = body) {
    build();
    return api;
  }

  function setOptions(patch = {}) {
    opts = { ...opts, ...patch };
    build();
    return api;
  }

  const api = {
    get group() { return group; },
    get count() { let n = 0; for (const e of entries) n += e.records.length; return n; },
    get options() { return { ...opts }; },
    update,
    setOpacity,
    rebuild,
    setOptions,
    dispose() {
      disposeContent();
    },
  };

  build();
  return api;
}
