/**
 * 场景房间：地板 + 墙面 + 后墙的甜点窗户
 *
 * 贴图（Texture/ 目录）：
 *   地板：floor.png（颜色） / floor_normal.jpg（法线） / floor_roughness.png（粗糙度）
 *   墙面：wall.png（颜色）  / wall_normal.jpg（法线）  / wall_roughness.png（粗糙度）
 *
 * 关键点：
 *   · 地板和墙各用各的那一套贴图（不再拿地板图去铺墙）
 *   · 场景里的灯很亮（环境光 1.0 + 三盏方向光），PBR 材质会把浅色贴图直接吹成白色，
 *     所以这里给材质颜色乘一个「压暗系数」，让贴图本来的色块能看见
 *   · 房间尺寸集中在 ROOM 里，道具物理也读它做边界
 *   · 后墙不是一整块平面，而是 ShapeGeometry 抠出一个真窗洞；窗外是一整套
 *     程序化生成的甜点世界（不加载任何图片），全部 unlit + 合并成 1 个 draw call
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM, WINDOW } from './scene.room.config.js';
import { buildWorldBox } from './scene.worldbox.js';
import { buildWindowWeather } from './scene.weather.js';

export { ROOM };

const TEX_BASE = './Texture/';

/** 加载一张贴图（等图片真正解码完再交给渲染器：WebGPU 在贴图未就绪的帧会报错） */
function loadTexture(loader, url, { color = false, repeatX = 1, repeatY = 1, aniso = 8 } = {}) {
  return new Promise((resolve) => {
    const tex = loader.load(
      url,
      () => { tex.needsUpdate = true; resolve(tex); },
      undefined,
      () => resolve(tex),   // 失败也 resolve，避免整个页面卡死
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = aniso;
    tex.repeat.set(repeatX, repeatY);
    if (color) tex.colorSpace = THREE.SRGBColorSpace;
  });
}

// ==========================================
// 窗外甜点世界 · 配色
//
// 窗外是「光」，不是被房间灯照亮的家具：颜色全部走高明度的奶白 / 甜点色，
// 这样 unlit 材质画出来天然比被压暗到 0.44 的墙面亮一档，像光从窗外透进来。
// ==========================================
const SWEET = {
  // 【为什么要「偏脏」的深色】整个项目开着 ACESFilmicToneMapping + 曝光 1.3，
  // 会让高明度色一起往白色挤：直接写 0xFFF6EA，画到屏幕上出不来奶油色，
  // 只会是一片和墙差不多的白。所以窗外这组颜色都刻意压低一档，
  // 过完色调映射才刚好浮出奶白 / 草莓粉 / 薄荷绿 / 焦糖。
  cream: 0xEBD2AC,
  creamDeep: 0xDCC094,
  strawberry: 0xE88698,
  strawberryDeep: 0xD97086,
  mint: 0x86C79A,
  mintDeep: 0x6FB484,
  caramel: 0xC1854A,
  caramelDeep: 0xA0652F,
  lavender: 0xA98BD1,
  lavenderDeep: 0x8F73BA,
  chocolate: 0x4C2A19,
  chocolateLight: 0x70401F,
  cherry: 0xC03A50,
};

/** 把一段几何体「先摆位、再涂色」后攒进数组；最后一次性 merge，窗外景物只剩 1 个 draw call */
function collectPart(parts, geo, matrix, color) {
  // 【必须先克隆】下面会把矩阵写进几何体本身；如果调用方把同一个 geo 传两次
  // （例如左右两根同样的窗框条），第二次就会叠加上一次的变换 → 位置直接翻倍跑飞。
  // 统一在这里克隆，调用方可以放心复用同一个原型几何体。
  const g = geo.clone();
  // 顺序很重要：先把矩阵烘进顶点，法线也一起转过去，后面按法线算明暗才是对的方向
  if (matrix) g.applyMatrix4(matrix);
  // color 传 null 表示「这个几何体已经自带逐顶点颜色」（螺旋糖圈 / 糖浆渐变）：
  // 再涂一遍会把它刷成单色，粉白相间的糖圈和渐变都会被抹平，这里只叠加明暗
  if (color != null) paintGeometry(g, color);
  else if (!g.attributes.color) paintGeometry(g, 0xFFFFFF);
  else applyShade(g);
  parts.push(g);
}

/**
 * 窗外景物用的「固定方向光」
 *
 * 【为什么要自己算明暗】窗外用的是 unlit 材质（不受房间灯光影响），如果顶点色是单一颜色，
 * 一个球就会被画成一个完全平的色块 —— 远看像剪纸，完全看不出是立体的马卡龙/冰淇淋。
 * 所以这里按每个顶点的法线和这个「假太阳方向」做一次简单的 lambert 明暗，
 * 烘进顶点色里。代价只有构建时一次循环，运行时仍然是 1 个 draw call、0 个灯。
 */
const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.44).normalize();

/** 单个顶点的明暗系数：朝太阳的一面亮，背光面暗，底光保证暗面不会死黑 */
function shadeOf(nx, ny, nz) {
  const d = nx * SUN_DIR.x + ny * SUN_DIR.y + nz * SUN_DIR.z;
  // 0.56 的底光 + 0.44 的直射项：暗面仍然看得清形状，亮面比室内亮一档
  return 0.56 + 0.44 * Math.max(0, d);
}

/**
 * 给几何体写入顶点色（烘焙明暗）
 *
 * 【为什么不用「每个零件一个材质」】十几种颜色的甜点如果各自一个材质，
 * 窗外要多出十几个 draw call；顶点色塞进同一个几何体之后，全部景物共用
 * 一份 MeshBasicNodeMaterial，draw call 只有 1 次。
 * color 可以是十六进制，也可以是一个 (x,y,z,nx,ny,nz) => THREE.Color 的函数（用来画渐变）。
 */
function paintGeometry(geo, color) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  if (typeof color === 'function') {
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const sh = nor ? shadeOf(nor.getX(i), nor.getY(i), nor.getZ(i)) : 1;
      color(pos.getX(i), pos.getY(i), pos.getZ(i), c);
      arr[i * 3] = c.r * sh; arr[i * 3 + 1] = c.g * sh; arr[i * 3 + 2] = c.b * sh;
    }
  } else {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const sh = nor ? shadeOf(nor.getX(i), nor.getY(i), nor.getZ(i)) : 1;
      arr[i * 3] = c.r * sh; arr[i * 3 + 1] = c.g * sh; arr[i * 3 + 2] = c.b * sh;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

/** 已经在建几何时写好顶点色的零件（螺旋糖圈 / 糖浆带）：只把明暗叠加上去 */
function applyShade(geo) {
  const nor = geo.attributes.normal;
  const col = geo.attributes.color;
  if (!nor) return;
  for (let i = 0; i < col.count; i++) {
    const sh = shadeOf(nor.getX(i), nor.getY(i), nor.getZ(i));
    col.setXYZ(i, col.getX(i) * sh, col.getY(i) * sh, col.getZ(i) * sh);
  }
  col.needsUpdate = true;
}

/**
 * 组装「定位 + 缩放 + 绕 Y 轴转角」矩阵
 *
 * 【为什么需要 yaw】窗外有些东西（焦糖河、马卡龙小山）斜着摆才自然；
 * 但它们又必须能被并进同一个几何体，所以只能把旋转烘进顶点，不能靠 object.rotation。
 */
function placeMatrix(x, y, z, sx = 1, sy = 1, sz = 1, yaw = 0) {
  const q = new THREE.Quaternion();
  if (yaw) q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    q,
    new THREE.Vector3(sx, sy, sz),
  );
}

/**
 * 拐杖糖：一根红白斜条纹的糖棍
 *
 * 【为什么单独做一个函数】条纹不能靠贴图（窗外一格贴图都不用），
 * 只能在建几何时按「绕轴的角和高度」写进顶点色 —— 斜纹正好是 sin(角*4 + 高度*7) 的正负号。
 */
function makeCandyCaneGeometry(radius, height) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.02, height, 10, 6);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const red = new THREE.Color(SWEET.cherry);
  const white = new THREE.Color(0xFFF6EE);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // 圆柱轴的角 + 高度一起参与，条纹就会顺着棍子斜着绕上去
    const stripe = Math.sin(Math.atan2(z, x) * 4 + y * 7.0);
    const c = stripe > 0 ? red : white;
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * 棒棒糖上的「螺旋彩色糖圈」
 *
 * 位置：XY 平面上、绕圆心转 turns 圈的一条渐宽带子，法线朝 +Z（正好对着房间）。
 * 每段单独一个四边形 + 单独一种颜色 → 顶点色就能画出粉白相间的糖圈，
 * 不用贴图，也不用为了一圈螺旋再开一个材质。
 */
function makeCandySwirlGeometry(rIn, rOut, turns, segments, bandWidth) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  // 三种颜色轮着上：粉 / 薄荷 / 焦糖
  // 【为什么不用白色当其中一色】糖饼本体已经是近白的奶油色，
  // 再用白色画糖圈就会和饼底融成一片，糖圈看着像断成几截的碎片；
  // 三色都选和奶白有明显反差的，绕圈才连得成一条螺旋。
  const palette = [new THREE.Color(SWEET.strawberry), new THREE.Color(SWEET.mint), new THREE.Color(SWEET.caramel)];
  for (let i = 0; i < segments; i++) {
    const t0 = (i / segments) * turns * Math.PI * 2;
    const t1 = ((i + 1) / segments) * turns * Math.PI * 2;
    const r0 = rIn + (rOut - rIn) * (i / segments);
    const r1 = rIn + (rOut - rIn) * ((i + 1) / segments);
    // 越往外带子越窄一点，看上去更像真实糖果的绕线
    const w0 = bandWidth * (1 - (i / segments) * 0.35);
    const w1 = bandWidth * (1 - ((i + 1) / segments) * 0.35);
    const quad = [
      [Math.cos(t0) * (r0 - w0 * 0.5), Math.sin(t0) * (r0 - w0 * 0.5)],
      [Math.cos(t0) * (r0 + w0 * 0.5), Math.sin(t0) * (r0 + w0 * 0.5)],
      [Math.cos(t1) * (r1 - w1 * 0.5), Math.sin(t1) * (r1 - w1 * 0.5)],
      [Math.cos(t1) * (r1 + w1 * 0.5), Math.sin(t1) * (r1 + w1 * 0.5)],
    ];
    const base = positions.length / 3;
    // 每 4 小段换一次颜色：段数够多时，换色频率正好画出「斜绕的带状」而不是碎点
    const col = palette[Math.floor(i / 4) % palette.length];
    for (let k = 0; k < 4; k++) {
      positions.push(quad[k][0], quad[k][1], 0);
      normals.push(0, 0, 1);
      uvs.push(i / segments, k % 2);
      colors.push(col.r, col.g, col.b);
    }
    // 绕向按逆时针，法线才朝 +Z
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  // 这里先写颜色，collectPart 里再统一覆盖（保持「所有几何体都带 color」这条合并前提）
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * 巧克力瀑布：一条竖直、微微起伏的糖浆带子（法线朝 +Z）
 * 用顶点色从顶部的焦糖渐变到下面的深巧克力，看起来像浓糖浆挂下来。
 */
function makeSyrupRibbonGeometry(width, height, segments, waveAmp, waveTurns) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const top = new THREE.Color(SWEET.caramel);
  const bottom = new THREE.Color(SWEET.chocolate);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const y = -height * 0.5 + t * height;
    const x = Math.sin(t * Math.PI * waveTurns) * waveAmp;
    // 越往下越窄，收成一束
    const w = width * (1 - t * 0.3);
    positions.push(x - w * 0.5, y, 0, x + w * 0.5, y, 0);
    normals.push(0, 0, 1, 0, 0, 1);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

  // 顶点色按行插值的渐变：顶部焦糖 → 底部巧克力
  const colors = [];
  const tmp = new THREE.Color();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    tmp.copy(top).lerp(bottom, Math.min(1, t * 1.15));
    colors.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/** 玻璃上的一道斜向反光（另一块极淡平面用它，不能遮住窗外景物） */
function makeGlassStreakTexture(anisotropy) {
  const W = 256;
  const H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // 斜着的一条软亮带 + 一条更淡的辅助带，其余全透明
  const g = ctx.createLinearGradient(0, H, W, 0);
  g.addColorStop(0.00, 'rgba(255,255,255,0)');
  g.addColorStop(0.36, 'rgba(255,255,255,0)');
  g.addColorStop(0.47, 'rgba(255,255,255,0.90)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.62, 'rgba(255,255,255,0)');
  g.addColorStop(0.73, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.79, 'rgba(255,255,255,0.05)');
  g.addColorStop(1.00, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 窗户整套：窗框 + 窗格 + 玻璃 + 窗台 + 窗外甜点世界
 *
 * 坐标系约定（很重要，窗外每一个元素的 x 都是按这个推出来的）：
 *   · 窗洞中心 = (WINDOW.x, WINDOW.y, ROOM.backZ)
 *   · 房间里的相机在 x≈0 附近、朝后墙看，所以透过洞口看到的景物会被
 *     「视差」整体往左推 —— 越远的景物，看到的中心 x 越偏左。
 *     下面远景元素的 x 都按窗口中心先往左挪一点，保证落在洞口视野里。
 *   · 窗外一切都在 z < ROOM.backZ 的空间里，不会穿进房间。
 *
 * @returns {{ group: THREE.Group, materials: THREE.Material[], textures: THREE.Texture[], triangles: number }}
 */
function buildWindowUnit({ anisotropy }) {
  const group = new THREE.Group();
  group.name = 'window';
  const materials = [];
  const textures = [];

  const cx = WINDOW.x;
  const cy = WINDOW.y;
  const w = WINDOW.width;
  const h = WINDOW.height;
  const left = cx - w / 2;
  const right = cx + w / 2;
  const bottom = cy - h / 2;
  const top = cy + h / 2;

  // ---------- 窗外甜点世界：全部合并成 1 个几何体 + 1 份材质 ----------
  //
  // 【坐标系怎么定的，改坐标前必读】
  // 相机在房间里 x≈0 附近、朝后墙（-Z）看，透过窗口看到的是一个越远越宽的锥形范围。
  // 以窗口中心 x=-3.2 为参照：远景（z≈-14）看到的中心会往左偏到 x≈-4.5 左右，
  // 视野大约覆盖 x∈[-9,-1]。所以：
  //   · 中景 / 近景（z -8..-11）摆 x -5..-1，正好铺满窗口下半段；
  //   · 远景（z -13..-16）摆 x -7..-2，位置往左挪，补偿视差；
  //   · 所有东西的顶都不要超过 y≈4.2（窗口上沿 4.5），否则会顶到窗框后面看不见。
  const parts = [];
  const B = ROOM.floorY + 0.6;   // 窗外地面：比房间地板高 0.6，避免和房间地板面深度打架

  // ① 糖霜平原：窗外的地面（朝上，正好接住照进窗户的那片光）
  // 纵深只铺到 z=-7.1：再往后就会有一截伸进房间里（屋内的地板高度是 -1.72，
  // 这块地在 -1.12，伸进来会变成贴着后墙浮空的板子）
  const groundGeo = new THREE.PlaneGeometry(34, 20.5, 8, 4);
  groundGeo.rotateX(-Math.PI / 2);
  collectPart(parts, groundGeo, placeMatrix(cx - 1.0, B, -17.35), SWEET.creamDeep);

  // ② 焦糖河：一条从地平线扭过来的浅焦糖色带子，横穿窗外中景
  {
    const riverGeo = new THREE.PlaneGeometry(20, 1.35, 24, 1);
    riverGeo.rotateX(-Math.PI / 2);
    // 顶点上下抖动，河身就不会是一条死板的直尺
    const pos = riverGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setZ(i, pos.getZ(i) + Math.sin(x * 0.42) * 0.55 + Math.sin(x * 1.1) * 0.16);
    }
    pos.needsUpdate = true;
    riverGeo.computeVertexNormals();
    collectPart(parts, riverGeo, placeMatrix(cx - 1.4, B + 0.035, -12.2, 1, 1, 1), SWEET.caramel);
  }

  // ③ 糖霜丘陵：压扁的球，下半截沉进地面，就成了软乎乎的奶油山丘
  // 【为什么高度只有 1 上下】再高一点，从房间中央看过去就会连成一条线把天空全挡了，
  // 窗户上半截会变成一整片色块 —— 留出天空，窗外才有「远处」的感觉。
  //
  // 【分段为什么这么少】窗外整块景物必须压进 3000 个三角形以内。
  // 这些球在 6~10 单位开外、只透过一个小窗看，8×4 的分段轮廓已经看不出棱角，
  // 但比 10×6 省下三分之一的面数 —— 面数全留给近处的棒棒糖和窗框。
  const hillGeo = new THREE.SphereGeometry(1, 8, 4);
  const hills = [
    // x, z, 横向缩放, 高度, 纵深缩放, 颜色
    [-6.4, -11.2, 2.7, 0.86, 2.0, SWEET.cream],
    [-6.9, -13.6, 3.1, 0.95, 2.3, SWEET.strawberry],
    [-2.6, -14.4, 2.6, 0.80, 2.1, SWEET.mint],
    [-1.4, -16.2, 3.2, 0.92, 2.4, SWEET.lavender],
    [-7.6, -19.0, 6.5, 1.15, 3.6, SWEET.creamDeep],
    [1.6, -20.0, 6.0, 1.05, 3.4, SWEET.mint],
  ];
  for (const [hx, hz, sx, sy, sz, col] of hills) {
    collectPart(parts, hillGeo, placeMatrix(hx, B, hz, sx, sy, sz), col);
  }
  // 只给最近的几座丘压「挤奶油」的顶，不是每座都加：远处的丘加了也看不见，白费面数
  const hillCaps = [[-6.4, -11.2, 2.7, 0.86, 2.0], [-6.9, -13.6, 3.1, 0.95, 2.3], [-2.6, -14.4, 2.6, 0.80, 2.1]];
  for (const [hx, hz, sx, sy, sz] of hillCaps) {
    collectPart(parts, hillGeo, placeMatrix(hx, B + sy * 0.6, hz, sx * 0.38, sy * 0.32, sz * 0.38), SWEET.cream);
  }

  // ④ 马卡龙小山：两片圆饼夹一层奶油，就是一颗放大的马卡龙
  // 【分段 8】圆饼在窗外 2~9 单位处，8 边形的轮廓在这个距离已经完全看不出直边；
  // 12 边只是白白多花面数（窗外整块景物要压进 3000 三角面）。
  const macaron = (mx, mz, r, shell, cream, yaw) => {
    const shellGeo = new THREE.CylinderGeometry(r, r * 0.97, r * 0.40, 8, 1);
    const fillGeo = new THREE.CylinderGeometry(r * 0.95, r * 0.95, r * 0.22, 8, 1);
    collectPart(parts, shellGeo, placeMatrix(mx, B + r * 0.20, mz, 1, 1, 1, yaw), shell);
    collectPart(parts, fillGeo, placeMatrix(mx, B + r * 0.50, mz, 1, 1, 1, yaw), cream);
    collectPart(parts, shellGeo, placeMatrix(mx, B + r * 0.80, mz, 1, 1, 1, yaw), shell);
  };
  macaron(-4.9, -9.4, 1.05, SWEET.strawberry, SWEET.cream, 0.10);
  macaron(-1.9, -10.1, 0.80, SWEET.mint, 0xFFF8EE, -0.14);
  macaron(-6.3, -12.6, 1.40, SWEET.lavender, SWEET.cream, 0.06);
  macaron(-0.6, -13.4, 1.05, SWEET.caramel, 0xFFF6EA, 0.2);

  // ⑤ 棒棒糖树：圆柱杆 + 一大片螺旋糖圈
  const lollipop = (lx, lz, poleH, headR, yaw) => {
    const poleGeo = new THREE.CylinderGeometry(0.07, 0.09, poleH, 5, 1);
    collectPart(parts, poleGeo, placeMatrix(lx, B + poleH / 2, lz), 0xFFF7EF);
    // 糖饼本体（一片厚圆饼，法线朝 +Z 才朝着房间）
    const discGeo = new THREE.CylinderGeometry(headR, headR, 0.10, 12, 1);
    discGeo.rotateX(Math.PI / 2);
    collectPart(parts, discGeo, placeMatrix(lx, B + poleH + headR * 0.92, lz, 1, 1, 1, yaw), 0xFFF8F1);
    // 螺旋糖圈：贴在糖饼朝房间的那一面（null = 保留它自带的粉白糖圈顶点色）
    // 段数 20：正好让每 4 段一种颜色、绕出 5 段彩色带子，再多就只是碎点
    const swirl = makeCandySwirlGeometry(0.10, headR * 0.80, 2.25, 20, headR * 0.22);
    collectPart(parts, swirl, placeMatrix(lx, B + poleH + headR * 0.92, lz + 0.06, 1, 1, 1, yaw), null);
  };
  lollipop(-2.4, -8.2, 1.70, 0.50, 0.05);
  lollipop(-5.6, -8.9, 2.05, 0.56, -0.06);
  lollipop(-4.2, -11.4, 1.45, 0.44, 0.10);

  // ⑥ 拐杖糖桩：几根红白糖棍斜插在地上，点缀前景
  {
    const caneGeo = makeCandyCaneGeometry(0.13, 1.35);
    const canes = [[-1.1, -7.6, 0.16], [-3.6, -8.0, -0.12], [-6.0, -9.6, 0.22], [-0.8, -11.0, -0.2]];
    for (const [x, z, tilt] of canes) {
      const m = new THREE.Matrix4()
        .makeRotationZ(tilt)
        .premultiply(new THREE.Matrix4().makeTranslation(x, B + 0.66, z));
      collectPart(parts, caneGeo, m, null);
    }
  }

  // ⑦ 薄荷糖针树：一圈尖尖的圆锥，点缀在丘陵上
  const mintTree = (mx, my, mz, baseR, height) => {
    const coneGeo = new THREE.ConeGeometry(baseR, height, 6, 1);
    collectPart(parts, coneGeo, placeMatrix(mx, my + height / 2, mz), SWEET.mint);
    // 每一层再叠一个更小的锥，做出「糖针树层层叠」的甜点感
    const coneGeo2 = new THREE.ConeGeometry(baseR * 0.66, height * 0.55, 6, 1);
    collectPart(parts, coneGeo2, placeMatrix(mx, my + height * 0.78, mz), SWEET.mintDeep);
  };
  mintTree(-1.3, B, -9.0, 0.30, 1.05);
  mintTree(-4.9, B, -10.9, 0.38, 1.30);
  mintTree(-7.9, B, -15.4, 0.44, 1.50);
  mintTree(0.9, B, -12.6, 0.34, 1.20);

  // ⑧ 冰淇淋球堆：甜筒 + 三个球，草莓 / 奶油 / 薄荷各一颗
  {
    const coneGeo = new THREE.ConeGeometry(0.60, 0.98, 8, 1);
    coneGeo.rotateX(Math.PI);   // 尖头朝下
    collectPart(parts, coneGeo, placeMatrix(-7.6, B + 0.49, -13.6), SWEET.caramelDeep);
    const scoopGeo = new THREE.SphereGeometry(1, 8, 5);
    collectPart(parts, scoopGeo, placeMatrix(-7.6, B + 1.10, -13.6, 0.64, 0.60, 0.64), SWEET.strawberryDeep);
    collectPart(parts, scoopGeo, placeMatrix(-7.62, B + 1.74, -13.58, 0.56, 0.52, 0.56), SWEET.cream);
    collectPart(parts, scoopGeo, placeMatrix(-7.58, B + 2.30, -13.6, 0.46, 0.43, 0.46), SWEET.mint);
  }

  // ⑨ 巧克力瀑布：巧克力崖 + 挂下来的糖浆带 + 底下的巧克力池
  {
    const cliffGeo = new THREE.SphereGeometry(1, 8, 4);
    collectPart(parts, cliffGeo, placeMatrix(-4.6, B, -16.4, 2.6, 1.55, 1.7), SWEET.chocolate);
    // 崖顶再叠一层浅一点的巧克力，像融化的表层
    collectPart(parts, cliffGeo, placeMatrix(-4.6, B + 0.94, -16.4, 1.6, 0.50, 1.15), SWEET.chocolateLight);
    const ribbonGeo = makeSyrupRibbonGeometry(0.80, 1.05, 10, 0.10, 2);
    collectPart(parts, ribbonGeo, placeMatrix(-4.35, B + 0.92, -15.86), null);
    const poolGeo = new THREE.SphereGeometry(1, 8, 4);
    collectPart(parts, poolGeo, placeMatrix(-4.5, B + 0.02, -15.3, 1.30, 0.22, 1.00), SWEET.chocolateLight);
  }

  const animatedParts = [];
  const fallingSugar = [];
  // Sugar falls outside the window; it never participates in indoor physics.
  {
    const speckGeo = new THREE.BoxGeometry(1, 1, 1);
    const speckCols = [SWEET.strawberry, SWEET.mint, SWEET.lavender, SWEET.caramel, 0xFFF6EE];
    let seed = 7;
    const rnd = () => {
      // 固定种子的伪随机：每次刷新窗外撒的糖粒位置都一样（静态场景不能每次变）
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 34; i++) {
      const x = -7.2 + rnd() * 9.0;
      const y = 0.6 + rnd() * 3.4;
      const z = -9.0 - rnd() * 8.0;
      const s = 0.045 + rnd() * 0.075;
      const m = new THREE.Matrix4()
        .makeRotationY(rnd() * 3.0)
        .premultiply(new THREE.Matrix4().makeScale(s, s * 0.7, s))
        .premultiply(new THREE.Matrix4().makeTranslation(x, y, z));
      fallingSugar.push({x,y,z,s,phase:rnd()*Math.PI*2,speed:0.10+rnd()*0.12});
      collectPart(animatedParts, speckGeo, m, speckCols[i % speckCols.length]);
    }
  }

  // 合并：把几十个零件压成 1 个几何体
  const outsideMat = new THREE.MeshBasicNodeMaterial({ vertexColors: true, color: 0xE9E2D8 });
  // 【为什么 unlit + 顶点色】窗外是「光」：不参与房间灯光、也不会被压暗，
  // 自然比室内亮一档；顶点色让一份材质就能画出十几种甜点颜色。
  // 【color 为什么不是纯白】纯白会给糖果再来一档高光溢出；0xE9E2D8 让它们
  // 的粉 / 绿 / 红保留原色，又比房间墙面略亮一点点，窗外才像"被太阳照着"。
  const outsideGeo = mergeGeometries(parts, false);
  // 近景甜点小镇的顶点色原样留一份：换预设时按 scenery 参数整体重染
  // （雪天要把糖霜丘、马卡龙、棒棒糖整个往白里推，只改 outsideMat.color 是乘不过来的）
  const sceneryBase = outsideGeo.attributes.color ? outsideGeo.attributes.color.array.slice() : null;
  const outside = new THREE.Mesh(outsideGeo, outsideMat);
  outside.name = 'windowOutside';
  outside.frustumCulled = false;
  group.add(outside);
  materials.push(outsideMat);

  const sugarGeo=mergeGeometries(animatedParts,false);
  const sugar=new THREE.Mesh(sugarGeo,outsideMat);
  sugar.name='windowFloatingSugar';group.add(sugar);
  const sugarRest=sugarGeo.attributes.position.array.slice();
  const sugarRanges=[];
  let cursor=0;
  for(const part of animatedParts){sugarRanges.push([cursor,cursor+part.attributes.position.count]);cursor+=part.attributes.position.count;part.dispose();}
  // 低云层：贴着地平线一条薄薄的云带，不再悬在窗格正中间
  // 【为什么压低】原来的云团在窗格中线高度（cy+0.35），又是接近纯白的不透明材质：
  //   果冻是半透的，云正好在它身后 → 隔着果冻能看见一片片死白的块，像果冻里塞了棉花；
  //   云本身也像挂在窗前的一块白板。现在压到窗台下沿附近、变小变薄、带一点透，
  //   从窗里看是「远处地平线上的一排薄云」，不再挡在果冻身后。
  const clouds=new THREE.Group();clouds.name='windowDriftingClouds';
  const cloudMat=new THREE.MeshBasicNodeMaterial({
    color:0xfff4f7, transparent:true, opacity:0.88, depthWrite:true,
  });materials.push(cloudMat);
  for(let i=0;i<4;i++) {
    const cloud=new THREE.Group();
    for(let j=0;j<3;j++) {
      const puff=new THREE.Mesh(new THREE.SphereGeometry(.30,12,8),cloudMat);
      puff.scale.set(1.5,j===1?.42:.32,.42);puff.position.set((j-1)*.50,j===1?.05:0,0);cloud.add(puff);
    }
    cloud.position.set(cx-3.6+i*2.4,cy-0.72+i*.05,-9.8-i*0.85);
    cloud.userData.base=cloud.position.clone();clouds.add(cloud);
  }
  group.add(clouds);

  // ---------- 气候动画（雨 / 雪 / 花瓣 / 萤火 + 雾 + 闪电） ----------
  // 挂进窗洞这套几何里，跟着房间一起显隐；只有窗外预设切换时才会变
  const weather = buildWindowWeather({ anisotropy });
  textures.push(...weather.textures);
  materials.push(...weather.materials);
  group.add(weather.group);

  /** 换窗外场景时，把近景甜点世界的染色和天气一起换掉 */
  const applyScene = (preset, opts = {}) => {
    if (!preset) return;
    outsideMat.color.set(preset.outsideTint == null ? 0xffffff : preset.outsideTint);
    cloudMat.color.set(preset.cloudTint == null ? 0xffffff : preset.cloudTint);
    // 近景小镇：按 scenery 把顶点色往目标色推（雪天推白、夜晚压暗、日落推暖）
    if (sceneryBase) {
      const attr = outsideGeo.attributes.color;
      const arr = attr.array;
      const s = preset.scenery;
      if (s && s.toward != null) {
        const gain = s.gain ?? 1;
        const tr = ((s.toward >> 16) & 255) / 255;
        const tg = ((s.toward >> 8) & 255) / 255;
        const tb = (s.toward & 255) / 255;
        const mix = s.mix ?? 0;
        for (let i = 0; i < sceneryBase.length; i += 3) {
          arr[i] = Math.min(1, sceneryBase[i] * gain * (1 - mix) + tr * mix);
          arr[i + 1] = Math.min(1, sceneryBase[i + 1] * gain * (1 - mix) + tg * mix);
          arr[i + 2] = Math.min(1, sceneryBase[i + 2] * gain * (1 - mix) + tb * mix);
        }
      } else {
        arr.set(sceneryBase);
      }
      attr.needsUpdate = true;
    }
    weather.setPreset(preset, opts);
  };

  const motionPreference=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
  let animationTime=0;
  const update=(dt)=>{
    if(!group.visible||motionPreference?.matches||!(dt>0))return;
    animationTime+=Math.min(dt,.05);
    weather.update(dt);
    const positions=sugarGeo.attributes.position.array;
    for(let i=0;i<fallingSugar.length;i++) {
      const item=fallingSugar[i];
      const dy=.6+((item.y-.6-animationTime*item.speed)%3.4+3.4)%3.4-item.y;
      const dx=.10*Math.sin(animationTime*.45+item.phase);
      const [start,end]=sugarRanges[i];
      for(let v=start;v<end;v++){const k=v*3;positions[k]=sugarRest[k]+dx;positions[k+1]=sugarRest[k+1]+dy;}
    }
    sugarGeo.attributes.position.needsUpdate=true;
    sugar.frustumCulled=false;
    for(let i=0;i<clouds.children.length;i++) {
      const cloud=clouds.children[i],base=cloud.userData.base;
      cloud.position.x=base.x+.65*Math.sin(animationTime*.07+i*1.8);
      cloud.position.y=base.y+.06*Math.sin(animationTime*.20+i);
    }
  };

  // ---------- 窗框 / 窗格 ----------
  // 全部用薄盒体（不是贴一个平面）：从斜角度看过去也有厚度，才像真的窗框。
  const trimParts = [];
  const trimColor = 0xF3E2CE;         // 奶油白带一点浅木色
  const sillColor = 0xFBF0E2;         // 窗台再亮一点
  const zFrame = ROOM.backZ + 0.10;   // 窗框跨在墙面两侧，向房间内凸出 0.1+
  const frameDepth = 0.26;
  const ringW = 0.20;                 // 外框条的截面宽（一半压进洞口，一半压住墙面）

  // 外框一圈（上下左右四根，首尾相接）
  // 【环是怎么闭合的】每根条都以「洞口边」为中心线：横条占洞口外 ringW/2、洞口内 ringW/2，
  // 竖条同理。于是整圈的外沿是 (w+ringW)×(h+ringW)，内沿是 (w-ringW)×(h-ringW)。
  //   横条 → 按外沿宽度铺满整圈；竖条 → 只画到上下横条的内侧面（y = ±(h-ringW)/2）。
  // 这样四根是「顶头相接」：角上的那块由横条填满，既不会缺一小段，也不会两根条
  // 在同一个 z 上互相插进对方、留下重叠面。早先横条写成 w + ringW*2，两端比竖条
  // 各多出 ringW/2，四个角看着就像冒出去的小耳朵。
  const frameOutW = w + ringW;          // 外沿宽（横条长度）
  const frameOutH = h + ringW;          // 外沿高
  const frameInnerW = w - ringW;        // 内沿宽 = 净开口，窗格要正好填满它
  const frameInnerH = h - ringW;        // 内沿高
  const frameLeft = cx - frameOutW / 2;
  const frameRight = cx + frameOutW / 2;
  const frameTop = cy + frameOutH / 2;
  const frameBottom = cy - frameOutH / 2;

  const barH = new THREE.BoxGeometry(frameOutW, ringW, frameDepth);
  collectPart(trimParts, barH, placeMatrix(cx, top, zFrame), trimColor);
  collectPart(trimParts, barH, placeMatrix(cx, bottom, zFrame), trimColor);
  const barV = new THREE.BoxGeometry(ringW, frameInnerH, frameDepth);
  collectPart(trimParts, barV, placeMatrix(left, cy, zFrame), trimColor);
  collectPart(trimParts, barV, placeMatrix(right, cy, zFrame), trimColor);

  // 窗格：一条通高的竖梃 + 左右各两截短横梃 → 2×3 共 6 块玻璃
  // 【尺寸用净开口 frameInnerW / frameInnerH】梃子两端正好顶到外框内侧面：
  // 早先按 w - ringW*2 和 h - ringW*2 来算，比真正的净开口窄了 ringW，四边各留一条细缝。
  // 【横梃为什么断开成两截】横梃若是整条、和竖梃都中心对齐，两根盒子前后两个面
  // 正好同在一个 z 平面上，重叠那一小段会闪（z-fighting）。断成两截后每根都只
  // 顶到竖梃的侧面，接缝是一块面贴一块面，看不到闪烁，也不会穿孔。
  const muntinW = 0.10;
  const muntinDepth = 0.20;
  const muntinZ = ROOM.backZ + 0.11;
  const muntinV = new THREE.BoxGeometry(muntinW, frameInnerH, muntinDepth);
  collectPart(trimParts, muntinV, placeMatrix(cx, cy, muntinZ), trimColor);
  // 横梃长度 = 净开口去掉竖梃那一半；三条横梃把洞口等分成三格
  const muntinHalfW = (frameInnerW - muntinW) / 2;
  const muntinHalfX = (frameInnerW + muntinW) / 4;
  const muntinH = new THREE.BoxGeometry(muntinHalfW, muntinW, muntinDepth);
  // 【为什么不是 frameInnerH/6】那是个近似值，只在横梃宽度忽略不计时才刚好三等分。
  // 先扣掉两根横梃占的高度，剩下三格玻璃等分，中间那格才不会比上下两格窄一截。
  const cellH = (frameInnerH - muntinW * 2) / 3;
  // 横梃中心离洞口中心的距离 = 半格玻璃 + 半个梃宽（梃子自己也要占一格的高度）
  const muntinRowY = cellH / 2 + muntinW / 2;
  for (const my of [cy + muntinRowY, cy - muntinRowY]) {
    collectPart(trimParts, muntinH, placeMatrix(cx - muntinHalfX, my, muntinZ), trimColor);
    collectPart(trimParts, muntinH, placeMatrix(cx + muntinHalfX, my, muntinZ), trimColor);
  }

  // 窗套：比外框更宽、更浅的一圈，贴在墙面上做出「窗子有层次」的那道边
  // 【内沿正好落在外框外沿上】窗套整圈都在墙面上，背后一定有墙托着；
  // 四根用同一套「顶头相接」写法：横条铺满 caseOutW，竖条只画到上下横条的内侧面。
  // 早先竖条写成 h + caseW，又短又和横条错开，于是两端各伸出 0.36，像一对装饰耳朵。
  const caseZ = ROOM.backZ + 0.14;
  const caseW = 0.32;
  const caseDepth = 0.08;
  const caseOutW = frameOutW + caseW * 2;
  const caseH = new THREE.BoxGeometry(caseOutW, caseW, caseDepth);
  collectPart(trimParts, caseH, placeMatrix(cx, frameTop + caseW / 2, caseZ), trimColor);
  collectPart(trimParts, caseH, placeMatrix(cx, frameBottom - caseW / 2, caseZ), trimColor);
  const caseV = new THREE.BoxGeometry(caseW, frameOutH, caseDepth);
  collectPart(trimParts, caseV, placeMatrix(frameLeft - caseW / 2, cy, caseZ), trimColor);
  collectPart(trimParts, caseV, placeMatrix(frameRight + caseW / 2, cy, caseZ), trimColor);

  // 窗台：从洞口下沿往房间内伸出的一块薄板
  const sillDepth = 0.62;
  const sillGeo = new THREE.BoxGeometry(w + 1.0, 0.16, sillDepth);
  const sillZ = ROOM.backZ + sillDepth / 2 - 0.02;
  collectPart(trimParts, sillGeo, placeMatrix(cx, bottom - 0.08, sillZ), sillColor);

  const trimMat = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.0,
  });
  materials.push(trimMat);
  const trimGeo = mergeGeometries(trimParts, false);
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.name = 'windowFrame';
  trim.castShadow = false;
  trim.receiveShadow = true;
  group.add(trim);

  // ---------- 玻璃 ----------
  // 极淡的一层，depthWrite:false → 绝对不会挡住窗外景物，只留一点点「有玻璃」的感觉
  const glassTex = makeGlassStreakTexture(anisotropy);
  textures.push(glassTex);
  const glassMat = new THREE.MeshBasicNodeMaterial({
    color: 0xFFFFFF,
    transparent: true,
    opacity: 0.07,
    depthWrite: false,
  });
  materials.push(glassMat);
  // 玻璃尺寸＝净开口：再大就会从窗檩条底下露到墙面上，看起来像一层糊在框外的塑料膜
  const glassGeo = new THREE.PlaneGeometry(frameInnerW, frameInnerH, 1, 1);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.name = 'windowGlass';
  glass.position.set(cx, cy, ROOM.backZ + 0.035);
  group.add(glass);

  // 斜向反光条：另一块极淡平面，只为了玻璃上那一道亮
  const streakMat = new THREE.MeshBasicNodeMaterial({
    map: glassTex,
    transparent: true,
    opacity: 0.09,
    depthWrite: false,
  });
  materials.push(streakMat);
  const streakGeo = new THREE.PlaneGeometry(w - 0.30, h - 0.30, 1, 1);
  const streak = new THREE.Mesh(streakGeo, streakMat);
  streak.name = 'windowStreak';
  streak.position.set(cx, cy, ROOM.backZ + 0.05);
  group.add(streak);

  // ---------- 窗台上的小甜点（房间里的小装饰，用受光材质）----------
  const treatParts = [];
  const treatR = 0.26;
  // 一颗马卡龙：两片饼 + 中间奶油
  {
    const shell = new THREE.CylinderGeometry(treatR, treatR * 0.99, 0.11, 10, 1);
    const fill = new THREE.CylinderGeometry(treatR * 0.92, treatR * 0.92, 0.06, 10, 1);
    const mx = cx - 1.05;
    const mz = sillZ - 0.10;
    const my = bottom - 0.01;
    collectPart(treatParts, shell, placeMatrix(mx, my + 0.055, mz), SWEET.strawberry);
    collectPart(treatParts, fill, placeMatrix(mx, my + 0.14, mz), 0xFFF6E8);
    collectPart(treatParts, shell.clone(), placeMatrix(mx, my + 0.225, mz), SWEET.strawberry);
  }
  // 一个小奶油蛋糕：两层圆台 + 顶上一颗樱桃
  {
    const tier1 = new THREE.CylinderGeometry(0.30, 0.32, 0.20, 10, 1);
    const tier2 = new THREE.CylinderGeometry(0.21, 0.24, 0.16, 10, 1);
    const cx2 = cx + 0.95;
    const cz2 = sillZ - 0.08;
    collectPart(treatParts, tier1, placeMatrix(cx2, bottom + 0.09, cz2), 0xFBEFDA);
    collectPart(treatParts, tier2, placeMatrix(cx2, bottom + 0.27, cz2), SWEET.strawberry);
    collectPart(treatParts, new THREE.SphereGeometry(0.075, 6, 4), placeMatrix(cx2, bottom + 0.40, cz2), SWEET.cherry);
  }
  const treatMat = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.0,
  });
  materials.push(treatMat);
  const treatGeo = mergeGeometries(treatParts, false);
  const treats = new THREE.Mesh(treatGeo, treatMat);
  treats.name = 'windowSillTreats';
  treats.receiveShadow = true;
  group.add(treats);

  const triangles = (outsideGeo.index ? outsideGeo.index.count : outsideGeo.attributes.position.count) / 3;
  return { group, materials, textures, triangles, update, weather, applyScene };
}

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.WebGPURenderer} o.renderer
 * @param {string} [o.basePath] 贴图目录（默认 './Texture/'）
 * @param {number} [o.lightScale] 贴图压暗系数（灯光很亮，默认 0.62）
 */
export async function buildRoom(o) {
  const base = o.basePath || TEX_BASE;
  const renderer = o.renderer;
  const scene = o.scene;
  const lightScale = o.lightScale == null ? 0.42 : o.lightScale;

  let anisotropy = 8;
  try { anisotropy = Math.min(8, renderer.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 8); } catch (e) { /* 8 */ }

  const loader = new THREE.TextureLoader();

  // ---------- 地板贴图 ----------
  // floor.png 一张是 8×8 块地砖；地面重复 3.5 次 → 约 28 块铺满
  const floorColor = await loadTexture(loader, base + 'floor.png', { color: true, repeatX: 3.5, repeatY: 3.5, aniso: anisotropy });
  const floorRough = await loadTexture(loader, base + 'floor_roughness.png', { repeatX: 3.5, repeatY: 3.5, aniso: anisotropy });
  const floorNormal = await loadTexture(loader, base + 'floor_normal.jpg', { repeatX: 3.5, repeatY: 3.5, aniso: anisotropy });

  // ---------- 墙面贴图 ----------
  const wallColor = await loadTexture(loader, base + 'wall.png', { color: true, repeatX: 4, repeatY: 3, aniso: anisotropy });
  const wallRough = await loadTexture(loader, base + 'wall_roughness.png', { repeatX: 4, repeatY: 3, aniso: anisotropy });
  const wallNormal = await loadTexture(loader, base + 'wall_normal.jpg', { repeatX: 4, repeatY: 3, aniso: anisotropy });

  const floorMat = new THREE.MeshStandardNodeMaterial({
    map: floorColor,
    roughnessMap: floorRough,
    normalMap: floorNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    // 灯很亮 → 压暗保住贴图色块（不然整片地板被吹成白色）
    color: new THREE.Color(lightScale, lightScale, lightScale),
    roughness: 1.0,
    metalness: 0.0,
  });

  const wallMat = new THREE.MeshStandardNodeMaterial({
    map: wallColor,
    roughnessMap: wallRough,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: new THREE.Color(lightScale * 1.04, lightScale * 1.02, lightScale * 0.99),
    roughness: 1.0,
    metalness: 0.0,
  });

  const group = new THREE.Group();
  group.name = 'room';

  // ---------- 地面 ----------
  const floorGeo = new THREE.PlaneGeometry(ROOM.floorHalf * 2, ROOM.floorHalf * 2, 1, 1);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.set(0, ROOM.floorY, (ROOM.backZ + ROOM.frontZ) * 0.5);
  floor.receiveShadow = true;
  group.add(floor);

  // ---------- 墙 ----------
  const wallW = ROOM.halfX * 2 + 2;
  const wallH = ROOM.wallH;
  const wallZ = (ROOM.backZ + ROOM.frontZ) / 2;

  // ---------- 后墙：抠出真窗洞的 ShapeGeometry ----------
  // 【为什么把 PlaneGeometry 换成 Shape + holes】窗外景物要真的从墙里透进来；
  // 一整块平面加一层「画上去的窗」永远会被斜视角看出是假的。
  // 后墙本来法线就朝 +Z（房间内部方向），ShapeGeometry 默认也在 XY 平面、法线 +Z，
  // 所以不用旋转，直接把形状摆到墙的位置就行。
  const wallShape = new THREE.Shape();
  wallShape.moveTo(-wallW / 2, -wallH / 2);
  wallShape.lineTo(wallW / 2, -wallH / 2);
  wallShape.lineTo(wallW / 2, wallH / 2);
  wallShape.lineTo(-wallW / 2, wallH / 2);
  wallShape.closePath();

  // 洞口坐标换到「后墙自己的局部坐标」：墙心在 (0, floorY + wallH/2)
  const holeCx = WINDOW.x;
  const holeCy = WINDOW.y - (ROOM.floorY + wallH / 2);
  const holeW = WINDOW.width;
  const holeH = WINDOW.height;
  const holePath = new THREE.Path();
  holePath.moveTo(holeCx - holeW / 2, holeCy - holeH / 2);
  holePath.lineTo(holeCx + holeW / 2, holeCy - holeH / 2);
  holePath.lineTo(holeCx + holeW / 2, holeCy + holeH / 2);
  holePath.lineTo(holeCx - holeW / 2, holeCy + holeH / 2);
  holePath.closePath();
  wallShape.holes.push(holePath);

  const backGeo = new THREE.ShapeGeometry(wallShape, 1);
  // 【为什么重算 UV】ShapeGeometry 的 uv 默认直接取顶点的 x/y（是几十单位的世界 uv），
  // 而墙面贴图是按「整面墙 = uv 0..1」铺的（repeat 4×3）。这里按整面墙的尺寸
  // 重新归一化，贴图就和原来一模一样、洞口边缘也不会被拉伸。
  {
    const pos = backGeo.attributes.position;
    const uv = backGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + wallW / 2) / wallW, (pos.getY(i) + wallH / 2) / wallH);
    }
    uv.needsUpdate = true;
  }
  const back = new THREE.Mesh(backGeo, wallMat);
  back.position.set(0, ROOM.floorY + wallH / 2, ROOM.backZ);
  back.receiveShadow = true;
  group.add(back);

  const sideLen = ROOM.frontZ - ROOM.backZ + 4;
  const sideGeo = new THREE.PlaneGeometry(sideLen, wallH, 1, 1);

  const sideL = new THREE.Mesh(sideGeo, wallMat);
  sideL.position.set(-ROOM.halfX, ROOM.floorY + wallH / 2, wallZ - 1);
  sideL.rotation.y = Math.PI / 2;
  sideL.receiveShadow = true;
  group.add(sideL);

  const sideR = new THREE.Mesh(sideGeo, wallMat);
  sideR.position.set(ROOM.halfX, ROOM.floorY + wallH / 2, wallZ - 1);
  sideR.rotation.y = -Math.PI / 2;
  sideR.receiveShadow = true;
  group.add(sideR);

  // ---------- 前墙（第 65 轮补上）----------
  // 【为什么必须有】以前四壁里唯独前方是敞开的，相机转到「从前往后看」
  // 那个角度时，视线直接穿出房间，看到的是一片虚空 ——
  // 就是用户说的「从前往后看会穿帮」。
  // 现在把前方也封上，房间才是一个真正闭合的盒子。
  const front = new THREE.Mesh(new THREE.PlaneGeometry(wallW, wallH, 1, 1), wallMat);
  front.position.set(0, ROOM.floorY + wallH / 2, ROOM.frontZ);
  front.rotation.y = Math.PI;
  front.receiveShadow = true;
  group.add(front);

  // ---------- 天花板（第 65 轮补上）----------
  // 【为什么必须有】房间原本没有顶，相机往上仰、或者拉到俯视角度时，
  // 顶上是一整片白 —— 比墙还显眼，最容易被看穿。
  // 天花板用和墙同一套贴图、再压暗一点（顶面照不到灯，不能和墙一样亮，
  // 否则会像一张贴在头顶的白纸）。
  const ceilMat = new THREE.MeshStandardNodeMaterial({
    map: wallColor,
    roughnessMap: wallRough,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: new THREE.Color(lightScale * 0.86, lightScale * 0.83, lightScale * 0.86),
    roughness: 1.0,
    metalness: 0.0,
  });
  const ceilGeo = new THREE.PlaneGeometry(ROOM.floorHalf * 2, ROOM.floorHalf * 2, 1, 1);
  ceilGeo.rotateX(Math.PI / 2);   // 朝下（法线指向房间内部）
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.position.set(0, ROOM.ceilY, (ROOM.backZ + ROOM.frontZ) * 0.5);
  ceiling.receiveShadow = true;
  group.add(ceiling);

  // ---------- 踢脚线：让地面与墙的交界更清楚 ----------
  const skirtMat = new THREE.MeshStandardNodeMaterial({
    color: new THREE.Color(0.55, 0.50, 0.52),
    roughness: 0.6,
    metalness: 0.0,
  });
  const skirtH = 0.28;
  const skirtBack = new THREE.Mesh(new THREE.BoxGeometry(wallW, skirtH, 0.10), skirtMat);
  skirtBack.position.set(0, ROOM.floorY + skirtH / 2, ROOM.backZ + 0.06);
  skirtBack.receiveShadow = true;
  group.add(skirtBack);

  const skirtSideGeo = new THREE.BoxGeometry(sideLen, skirtH, 0.10);
  const skirtL = new THREE.Mesh(skirtSideGeo, skirtMat);
  skirtL.position.set(-ROOM.halfX + 0.06, ROOM.floorY + skirtH / 2, wallZ - 1);
  skirtL.rotation.y = Math.PI / 2;
  skirtL.receiveShadow = true;
  group.add(skirtL);

  const skirtR = new THREE.Mesh(skirtSideGeo, skirtMat);
  skirtR.position.set(ROOM.halfX - 0.06, ROOM.floorY + skirtH / 2, wallZ - 1);
  skirtR.rotation.y = -Math.PI / 2;
  skirtR.receiveShadow = true;
  group.add(skirtR);

  // ---------- 后墙窗户（甜点窗景）----------
  // 窗框 / 玻璃 / 窗台 / 窗外的整个甜点世界都挂在同一个 group 里，
  // 这样「显示房间」开关、以及 dispose 都只需要处理这一个 group。
  const win = buildWindowUnit({ anisotropy });
  group.add(win.group);
  group.userData.windowTriangles = win.triangles;

  // ---------- 世界盒：房间外面的整个世界 ----------
  // 【为什么必须挂在这里】它兜住的是「所有从房间漏出去的视线」：
  // 窗口看出去的远景、相机拉远 / 转出房间时的天空和地面。
  // 挂进 room 组里，跟着「显示房间」开关一起隐藏，销毁时也一起释放。
  const worldBox = buildWorldBox({ anisotropy });
  group.add(worldBox.group);
  group.userData.worldTriangles = worldBox.triangles;

  scene.add(group);

  return {
    group,
    floor,
    ceiling,
    front,
    ROOM,
    floorY: ROOM.floorY,
    bounds: ROOM,
    update(dt) {
      if (!group.visible) return;
      win.update(dt);
      worldBox.update(dt);
    },
    /**
     * 换窗外场景预设：天穹配色 / 天象 + 近景甜点世界染色 + 天气动画
     * @param {import('./scene.presets.js').SCENE_PRESETS[number]} preset
     * @param {{ weatherOn?: boolean, intensity?: number }} [opts]
     */
    setWindowScene(preset, opts = {}) {
      worldBox.setPreset(preset);
      win.applyScene(preset, opts);
    },
    /** 只调天气浓度（滑杆每拖动一格都会走这里，避免重画天穹） */
    setWindowWeatherIntensity(k) {
      win.weather.setIntensity(k);
    },
    /** 房间亮度调节（贴图压暗系数） */
    setLightScale(k) {
      const v = Math.max(0.2, Math.min(1.4, k));
      floorMat.color.setRGB(v, v, v);
      wallMat.color.setRGB(v * 1.04, v * 1.02, v * 0.99);
      floorMat.needsUpdate = true;
      wallMat.needsUpdate = true;
    },
    get lightScale() { return floorMat.color.r; },
    /** 窗外景物三角形数（自检用：性能预算 3000 以内） */
    get windowTriangles() { return win.triangles; },
    /** 世界盒三角形数（自检用：性能预算 8000 以内） */
    get worldTriangles() { return worldBox.triangles; },
    dispose() {
      scene.remove(group);
      // traverse 只负责几何体：材质不是 mesh 的子对象，不会跟着被释放
      group.traverse((c) => { if (c.geometry) c.geometry.dispose(); });
      floorMat.dispose();
      wallMat.dispose();
      skirtMat.dispose();
      // 窗户这一套（窗框 / 玻璃 / 窗外景物 / 窗台甜点）的材质和程序化贴图
      // 都是新建的，必须在这里手动 dispose，否则换房间 / 重建时会一直占显存
      for (const m of win.materials) m.dispose();
      for (const t of win.textures) t.dispose();
      // 世界盒（天穹贴图 / 地面贴图 / 丘陵顶点色材质）同理
      worldBox.dispose();
    },
  };
}
