/**
 * 世界盒（World Box）：把整个场景包进一个封闭的「甜点世界」穹顶里
 *
 * 【为什么需要它】房间本身是封闭的，但后墙上挖了一个真窗洞：
 * 视线穿过窗口之后，以前只靠一块 40×12 的「天空平面」兜底。
 * 相机一低 / 一斜，射线就从平面边缘漏出去，直接打在没有几何的地方 ——
 * 屏幕上就是一块死白，看起来像「窗外什么都没有」，也就是用户说的穿帮。
 *
 * 现在改成三层兜底，任何方向的视线都一定会打到东西：
 *   ① 天穹（大球，内表面贴程序化天空：蓝天 → 淡粉 → 奶油地平线 + 棉花糖云）
 *   ② 大地圆盘（半径 135，边缘颜色和天穹地平线同色，接缝看不出来）
 *   ③ 远景丘陵环（一圈压扁的球，做出地平线的轮廓和纵深）
 *
 * 【为什么是球不是立方体】用户要的是「完整的世界盒」= 任何角度都有景。
 * 立方体在八个角上会拉伸出放射状条纹，球面的经纬渐变不会有接缝；
 * 对外的观感是一样的：四面八方的天空 + 地面，走不出去。
 *
 * 【颜色为什么要提前压暗】整个项目开着 ACESFilmicToneMapping + 曝光 1.3，
 * 画布上写高明度色（比如 #bfe0ff）出屏会被推到纯白 —— 窗外又会糊成一张白纸。
 * 所以下面的色标都是「过完色调映射之后回到浅蓝 / 奶油」反推出来的。
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM } from './scene.room.config.js';

/** 世界盒参数（相机 far = 2000，穹顶 150 保证任何机位都在盒内） */
export const WORLD = {
  radius: 150,
  // 天穹球心高度：让贴图里 0.5 的那条「地平线」正好落在视线高度附近
  centerY: 2.0,
  // 窗外地面高度（和 scene.room.js 里的窗外地面同高，接缝处不会错层）
  groundY: ROOM.floorY + 0.6,
  // 地面圆盘半径：必须 < radius，边缘才能藏在穹顶里
  groundRadius: 135,
  // 地面内径：比房间（±9 × -7..9）对角线的一半大，房间正下方不铺地
  groundInner: 17,
};

/** 把一段几何体「先摆位、再涂色」后攒进数组；最后一次性 merge，整片远景只剩 1 个 draw call */
function pushPart(parts, geo, matrix, color) {
  const g = geo.clone();
  g.applyMatrix4(matrix);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  const col = new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r;
    c[i * 3 + 1] = col.g;
    c[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  // 合并要求所有几何体属性一致：远景只需要 position / normal / uv / color
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
  }
  parts.push(g);
}

/**
 * 天穹贴图（程序化画布，等距圆柱投影）
 *
 * 纵向（v 0→1 = 天顶→天底）：
 *   0.00~0.30  深蓝 → 浅蓝      （高空的天空）
 *   0.30~0.46  蓝灰 → 淡粉      （中空，太阳落下去那一段的过渡）
 *   0.46~0.52  淡粉 → 奶油金    （地平线：整张图最暖的一条带）
 *   0.52~1.00  沙色 → 浅沙色    （地平线以下，大部分被地面圆盘挡住）
 * 横向（u）：几团棉花糖云 + 糖霜星屑；云按左右各画一份，接缝处不会断。
 */
function makeSkyDomeTexture(anisotropy) {
  const W = 2048;
  const H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');

  const sky = ctx.createLinearGradient(0, 0, 0, H);
  // 【为什么蓝色的范围要压到地平线】窗口很小，站在房间里看出去只覆盖 v≈0.45~0.55
  // 这一条。蓝色一早就收进奶油色，整块窗口就是一片灰白 —— 那就是用户说的「暗」。
  // 现在让蓝色一直兜到 0.505，暖色只留一条很窄的地平线亮带。
  // 【色标怎么来的】整套渲染是 ACES + 曝光 1.3，任何"淡蓝"画上去都会被洗成灰白：
  // 实测把材质颜色设成线性 (0.06,0.18,0.45)（即 sRGB #4476B2）出屏才是
  // 一块真正的蓝 (157,182,211)。所以下面这条渐变是按实测反推的，
  // 越往上越暗、越饱和，窗口里才收得住颜色。
  sky.addColorStop(0.00, '#3a69a6');
  sky.addColorStop(0.18, '#4a7cb5');
  sky.addColorStop(0.32, '#5789c3');
  sky.addColorStop(0.40, '#6396cc');
  sky.addColorStop(0.46, '#6b9bd2');
  sky.addColorStop(0.530, '#74a1d6');
  sky.addColorStop(0.548, '#9bbadd');
  sky.addColorStop(0.560, '#efe4ca');
  sky.addColorStop(0.585, '#fbeccd');
  sky.addColorStop(0.665, '#fdf0d6');
  sky.addColorStop(0.820, '#fff4e0');
  sky.addColorStop(1.00, '#fff8ea');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // 地平线暖光：只在地平线那一条细带上加一点暖，不要整片刷雾 ——
  // 刷宽了会把中空的天蓝洗成灰白，窗口看着就"又暗又脏"。
  {
    const haze = ctx.createLinearGradient(0, H * 0.515, 0, H * 0.565);
    haze.addColorStop(0.00, 'rgba(255,206,150,0)');
    haze.addColorStop(0.45, 'rgba(255,210,158,0.15)');
    haze.addColorStop(1.00, 'rgba(255,224,186,0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, H * 0.515, W, H * 0.05);
  }

  // 【为什么铺噪点】ACES 会把一条平滑渐变压成肉眼可见的水平色带（8bit 量化）；
  // 铺一层 ±1 级的透明噪点，量化台阶就被打散，天空看起来是连续的。
  {
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    let s0 = 9901;
    const rnd = () => { s0 = (s0 * 1664525 + 1013904223) % 4294967296; return s0 / 4294967296; };
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() * 2 - 1) * 1.6;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
  }

  // 棉花糖云：一排大小交错的软边圆；中心亮、边缘散
  // 【为什么中心要接近纯白】云的边缘一灰，整片天就被拉成脏灰色；
  // 让核心是白的、只在外圈散开，窗里看到的才是"亮"的云。
  const cloud = (cx, cy, rx, ry) => {
    const g = ctx.createRadialGradient(cx, cy - ry * 0.2, ry * 0.05, cx, cy, Math.max(rx, ry));
    g.addColorStop(0.00, 'rgba(255,253,250,0.98)');
    g.addColorStop(0.45, 'rgba(250,245,242,0.86)');
    g.addColorStop(0.72, 'rgba(232,228,232,0.32)');
    g.addColorStop(1.00, 'rgba(220,218,224,0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // 一朵云 = 中间一大团 + 两边各两小团
  const puff = (cx, cy, r) => {
    cloud(cx, cy, r * 1.05, r * 0.62);
    cloud(cx - r * 0.85, cy + r * 0.08, r * 0.55, r * 0.44);
    cloud(cx + r * 0.88, cy + r * 0.06, r * 0.60, r * 0.46);
    cloud(cx - r * 1.50, cy + r * 0.16, r * 0.38, r * 0.30);
    cloud(cx + r * 1.46, cy + r * 0.18, r * 0.36, r * 0.28);
    cloud(cx - r * 0.28, cy - r * 0.26, r * 0.52, r * 0.40);
    cloud(cx + r * 0.34, cy - r * 0.20, r * 0.46, r * 0.36);
  };

  // 【固定种子】静态场景每次刷新云的位置都一样，否则「窗外的世界」会自己飘
  let seed = 20260112;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  // 云压在 0.14~0.44 这一段（天顶到地平线之间），地平线附近再留几朵远的
  const puffList = [];
  for (let i = 0; i < 16; i++) {
    const cx = rnd() * W;
    const cy = H * (0.14 + rnd() * 0.30);
    const r = 26 + rnd() * 52;
    puffList.push([cx, cy, r]);
  }
  for (const [cx, cy, r] of puffList) {
    puff(cx, cy, r);
    // 左右各补一份：画布左右边是连在一起的，云跨过接缝也要完整
    if (cx < r * 2.2) puff(cx + W, cy, r);
    if (cx > W - r * 2.2) puff(cx - W, cy, r);
  }

  // 一点糖霜星屑：天上的空气也有「甜」的颗粒感
  for (let i = 0; i < 260; i++) {
    const x = rnd() * W;
    const y = H * (0.03 + rnd() * 0.45);
    const a = 0.10 + rnd() * 0.30;
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + rnd() * 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;   // 横向接缝处首尾相接
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** 大地圆盘贴图：中心是奶油色，越远越收成和地平线同色的沙色 */
function makeGroundTexture(anisotropy) {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');

  const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.05, S / 2, S / 2, S * 0.5);
  g.addColorStop(0.00, '#f7e9d1');
  g.addColorStop(0.35, '#f3e2c4');
  g.addColorStop(0.62, '#eed8b8');
  g.addColorStop(0.85, '#e6cfae');
  g.addColorStop(1.00, '#d9c3a6');   // 和天穹地平线同色，接缝消失
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  // 一层很淡的色块，远看是「旷野」而不是一张渐变纸
  let seed = 7717;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 90; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 12 + rnd() * 46;
    const a = 0.03 + rnd() * 0.05;
    ctx.fillStyle = `rgba(${rnd() > 0.5 ? '150,128,104' : '214,196,172'},${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 远景丘陵环：一圈压扁的球，围在地平线附近
 *
 * 【为什么用一圈而不是几座】从窗口看出去只露一小段，但相机是可以 360° 转的；
 * 一圈丘陵不管往哪个方向看，天际线都不会是一条平直的切边。
 * 全部合并成 1 个几何体 + 1 份顶点色材质。
 */
function buildFarHills(parts, hillGeo) {
  // 颜色：越远越淡，最后和天空的粉调化开（空气透视）
  const cols = [0xf0cfd6, 0xe6cfe6, 0xcfe6d8, 0xf7dcc6, 0xd9d0ea, 0xf2d6da];
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const N = 26;
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2 + rnd() * 0.12;
    const dist = 72 + rnd() * 55;            // 72~127：全部在近景甜点世界之外
    const w = 9 + rnd() * 16;                // 横向尺度
    // 【为什么矮了】早先 h 最大到 22，丘陵顶会越过地平线、把窗口上半截的天
    // 糊成一片淡色墙 —— 窗外看着又闷又暗。压到 4~11 之后，山只到视线附近，
    // 窗口上半截留出真正的蓝天。
    const h = 4 + rnd() * 7;                 // 高度
    const m = new THREE.Matrix4()
      .makeScale(w, h, w * (0.7 + rnd() * 0.5))
      .premultiply(new THREE.Matrix4().makeRotationY(rnd() * Math.PI))
      .premultiply(new THREE.Matrix4().makeTranslation(
        Math.sin(ang) * dist,
        WORLD.groundY - h * 0.62,           // 大半截埋进地面，只露一道柔和的山脊
        Math.cos(ang) * dist,
      ));
    pushPart(parts, hillGeo, m, cols[i % cols.length]);
  }
}

/**
 * 造一整套世界盒
 * @param {{ anisotropy?: number }} [o]
 * @returns {{ group: THREE.Group, materials: THREE.Material[], textures: THREE.Texture[], triangles: number }}
 */
export function buildWorldBox(o = {}) {
  const anisotropy = o.anisotropy == null ? 8 : o.anisotropy;
  const group = new THREE.Group();
  group.name = 'worldBox';

  const materials = [];
  const textures = [];

  // ---------- ① 天穹 ----------
  const skyTex = makeSkyDomeTexture(anisotropy);
  textures.push(skyTex);
  const skyMat = new THREE.MeshBasicNodeMaterial({
    map: skyTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,      // 它是最远的一层：不写深度，永远被房间和景物盖住
  });
  // 【整体压一档】天空贴图是按 ACES 反推的，这里再乘一个中性灰做微调
  skyMat.color = new THREE.Color(0xFFFFFF);
  materials.push(skyMat);

  const skyGeo = new THREE.SphereGeometry(WORLD.radius, 48, 32);
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.name = 'worldSky';
  sky.position.set(0, WORLD.centerY, 0);
  sky.renderOrder = -10;    // 最先画，任何实体都盖在它上面
  sky.frustumCulled = false;
  group.add(sky);

  // ---------- ② 大地圆盘 ----------
  const groundTex = makeGroundTexture(anisotropy);
  textures.push(groundTex);
  const groundMat = new THREE.MeshBasicNodeMaterial({
    map: groundTex,
    fog: false,
  });
  groundMat.color = new THREE.Color(0xFFFFFF);
  materials.push(groundMat);

  // 【为什么是圆环而不是整块圆盘】房间地板在 y=-1.72，窗外地面在 y=-1.12：
  // 如果大圆盘铺到房间正下方，它会像一张纸一样插进房间、把瓷砖地板整个盖住。
  // 只在房间外圈（内半径 17 > 房间对角线的一半）铺地，房间里面还是原来的地板。
  const groundGeo = new THREE.RingGeometry(WORLD.groundInner, WORLD.groundRadius, 96, 1);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.name = 'worldGround';
  ground.position.set(0, WORLD.groundY - 0.06, 0);
  ground.frustumCulled = false;
  group.add(ground);

  // ---------- ③ 远景丘陵环 ----------
  const hillGeo = new THREE.SphereGeometry(1, 10, 6);
  const parts = [];
  buildFarHills(parts, hillGeo);
  const hillMat = new THREE.MeshBasicNodeMaterial({ vertexColors: true, fog: false });
  materials.push(hillMat);
  const hills = new THREE.Mesh(mergeGeometries(parts, false), hillMat);
  hills.name = 'worldHills';
  hills.frustumCulled = false;
  group.add(hills);

  const triangles =
    (skyGeo.index ? skyGeo.index.count : skyGeo.attributes.position.count) / 3 +
    (groundGeo.index ? groundGeo.index.count : groundGeo.attributes.position.count) / 3 +
    (hills.geometry.index ? hills.geometry.index.count : hills.geometry.attributes.position.count) / 3;

  return {
    group,
    materials,
    textures,
    triangles,
    dispose() {
      if (group.parent) group.parent.remove(group);
      group.traverse((c) => { if (c.geometry) c.geometry.dispose(); });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
