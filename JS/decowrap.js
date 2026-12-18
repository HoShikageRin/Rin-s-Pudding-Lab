// ============================================================
// 装饰 / 特效的「全身包裹」层
//
// 为什么需要它：
//   装饰 / 特效原来是一块**正面投影贴片**：只覆盖果冻朝向镜头的半边，
//   贴着轮廓边缘的图标会被平面投影摊开、拉长，果冻转过去以后背面什么都没有。
//   花纹早就是「全身包裹」的了（和本体共用同一份几何 + 车削 UV），
//   所以真正的解法是让装饰层也走同一条路。
//
// 但它不能直接照抄花纹：
//   花纹是一张四方连续的小图案，直接平铺就行；
//   装饰是「画在表情坐标系里的一整张设计图」（眼睛旁一滴汗、头顶一团怒气），
//   每一笔的位置都相对脸中心算过。
//
// 所以做法是「重采样」而不是「重画」：
//   ① 装饰仍然按老样子画在表情坐标系的那张画布上（所有绘制代码一行都不用改，
//      2D 预览和 3D 落点因此永远一致）；
//   ② 然后把这整张图，按本体的车削 UV **重新采样**到另一张「包裹贴图」上：
//      包裹贴图的 (u,v) 直接就是本体表面的经纬度，
//      u 绕身体一圈、v 沿剖面从底盘到头顶；
//   ③ 3D 里用一份和本体同拓扑的网格去贴它，物理每帧把顶点从本体复制过来，
//      于是装饰和皮肤严丝合缝地一起形变。
//
//   好处：贴图边界不再被投影摊平（轮廓附近的图标保持原样），
//        果冻转身、扭转、被揪起时装饰都紧紧贴在皮肤上。
// ============================================================
import * as THREE from 'three';
import { makeLitOverlayMaterial } from './overlay.material.js';
import { attribute, texture, uv, vec2, float, step, bumpMap } from 'three/tsl';
import { deriveSurfaceMaps } from './surface.maps.js';

/**
 * 造一层「直接画在皮肤上」的贴花网格 —— 和花纹印花层同一个做法。
 *
 * 【第 70 轮 · 为什么不再用重采样 / 投影贴片】
 *   之前两条路各有毛病：
 *   ① 投影贴片（表情层）：一块独立网格浮在果冻前面，果冻一扭就顺着切平面滑开，
 *      看着像「缩裹悬浮在果冻上的贴纸」；
 *   ② 经纬度重采样（装饰层）：每次改表情都要对两百万像素重采样，
 *      而且设计稿 512 → 包裹图 2048 再被屏幕放大，边缘会糊。
 *
 *   现在改成在**着色器里算贴图坐标**：
 *   网格直接和本体**共用同一份几何**（物理每帧写顶点，天然跟着形变），
 *   每个片元拿自己的局部坐标 (x, y) 反推出「表情画布上的位置」，
 *   再去采那张 1024 的原稿 —— 全程没有重采样，也没有中间图，
 *   分辨率就是原稿的分辨率，改表情时只需要 needsUpdate。
 *
 *   坐标换算（与 100 单位表情空间一致）：
 *     u = 0.5 + (x - ux0) / fw
 *     v = 0.5 + (y - uy0) / fw        （three 的贴图 flipY，v 朝上）
 *   只保留 z > 0 的正面半球：背面不该出现镜像的眼睛。
 */
/**
 * 记下「静止姿态的局部坐标」，作为贴花采样用的锚。
 *
 * 【为什么 UV 不能用当前位置 positionLocal 算】
 *   用户第 73 轮反馈：「表情并没有随着果冻形变」。
 *   原因就在这里：贴图坐标是由**当前顶点位置**反推出来的，
 *   果冻被拉长时，同一片皮肤上的坐标也跟着变长 ——
 *   相当于每帧按新形状重新取一次图案，图案永远「长在镜头前的固定位置」，
 *   而不会跟着皮肤一起被拉走、被压扁、被折弯。
 *
 *   正确做法是把图案「焊死」在皮肤上：
 *   UV 由**静止姿态**（建模时的位置）算一次，形变只改变世界位置、不改变 UV。
 *   于是顶点被拉到哪里，图案就被扯到哪里 —— 眼睛会被拉长、腮红会被摊开，
 *   这才是真正的软体皮肤。
 *
 *   实现上给那份共用几何挂一个 restPos 属性：只在第一次挂贴花时写一次，
 *   之后物理每帧改的是 position，restPos 不动。
 */
function ensureRestPos(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return;
  if (geo.attributes.restPos) return;
  const src = geo.attributes.position.array;
  geo.setAttribute('restPos', new THREE.Float32BufferAttribute(Float32Array.from(src), 3));
}

export function attachSurfaceDecal(bodyEntryMesh, tex, opts = {}) {
  if (!bodyEntryMesh || !bodyEntryMesh.geometry || !tex) return null;
  const bodyGeo = bodyEntryMesh.geometry;
  ensureRestPos(bodyGeo);
  const mat = makeSurfaceDecalMaterial(tex, opts);
  // 【性能】贴花只画正面半球（restPos.z ≥ -0.02）且只画本体（isBody）。以前每次把
  // 本体整份 39,808 个三角形（含整个背面和耳朵）过一遍片元再 alpha 丢弃，四个贴花层
  // 就是 4×39,808 = 159k 个无效三角形。这里按同样的掩码预筛一份索引，顶点属性仍与
  // 本体共享同一份 BufferAttribute，物理每帧写本体顶点时贴花自动同步，零额外上传。
  let geom = bodyGeo;
  try {
    const rest = bodyGeo.attributes.restPos, isBody = bodyGeo.attributes.isBody;
    const srcIndex = bodyGeo.index;
    if (rest && srcIndex) {
      let kept = bodyGeo.userData.__decalIndex;
      if (!kept) {
        const out = [];
        const tc = Math.floor(srcIndex.count / 3);
        for (let t = 0; t < tc; t++) {
          const a = srcIndex.getX(t * 3), b = srcIndex.getX(t * 3 + 1), c = srcIndex.getX(t * 3 + 2);
          const mz = Math.max(rest.getZ(a), rest.getZ(b), rest.getZ(c));
          if (mz < -0.02) continue;
          if (isBody && Math.max(isBody.getX(a), isBody.getX(b), isBody.getX(c)) <= 0.5) continue;
          out.push(a, b, c);
        }
        kept = new Uint32Array(out);
        bodyGeo.userData.__decalIndex = kept;
      }
      if (kept.length < srcIndex.count) {
        const dg = new THREE.BufferGeometry();
        for (const name in bodyGeo.attributes) dg.setAttribute(name, bodyGeo.attributes[name]);
        dg.setIndex(new THREE.BufferAttribute(kept, 1));
        dg.name = 'decal-filtered';
        geom = dg;
      }
    }
  } catch (e) {
    geom = bodyGeo; // 任何意外都退回整份几何，视觉不受影响
  }
  const mesh = new THREE.Mesh(geom, mat);
  mesh.raycast = () => {};
  mesh.frustumCulled = false;
  mesh.renderOrder = opts.renderOrder == null ? 11 : opts.renderOrder;
  bodyEntryMesh.add(mesh);
  return mesh;
}

/** 皮肤贴花材质：在片元里用局部坐标算贴图 UV，只画正面半球、只画本体（不含耳朵） */
export function makeSurfaceDecalMaterial(tex, opts = {}) {
  const mat = makeLitOverlayMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    alphaTest: 0.02,
    // 贴花只显示 restPos.z > -0.02 的正面半球；三角形都是本体外表面朝外绕序，
    // 用 FrontSide 即可，DoubleSide 会把同一片三角形多画一遍背面。
    side: opts.frontOnly === false ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const fw = opts.fw == null ? 6.0 : opts.fw;     // 100 单位表情空间 = fw 个世界单位
  const ux0 = opts.ux0 || 0;
  const uy0 = opts.uy0 || 0;
  const frontOnly = opts.frontOnly !== false;

  try {
    // 【第 73 轮】UV 用**静止姿态**的坐标（restPos），不用当前位置 positionLocal。
    //   用当前位置算，图案会「跟着屏幕走」而不是「跟着皮肤走」：
    //   果冻被拉长时眼睛不变形、被压扁时腮红不摊开，看着就是贴纸浮在上面。
    //   用静止坐标，图案就焊死在皮肤上，顶点去哪图案就去哪，形变自然带着图案一起扭。
    //   侧向判定（只画正面半球）同理要用静止坐标：眼睛长在皮肤正面，
    //   果冻转身时它就转到背面去了，不该凭空出现在后脑勺。
    const rest = attribute('restPos', 'vec3');
    const p = rest;
    const u = p.x.sub(ux0).div(fw).add(0.5);
    const v = p.y.sub(uy0).div(fw).add(0.5);
    const sample = texture(tex, vec2(u, v));
    // 同一张画稿派生出的高度 / 粗糙 / 法线图（半分辨率，按贴图缓存）。
    // 高度图走 bumpMap 让颜料有一点点浮雕感；粗糙度图让画到的地方比空白略亮一点。
    // 法线图也一并生成并挂在 tex.userData 上，供需要的材质直接取用。
    const maps = deriveSurfaceMaps(tex, { key: 'surfaceDecalMaps' });
    if (maps) {
      mat.normalNode = bumpMap(texture(maps.height, vec2(u, v)), 0.55);
      mat.roughnessNode = texture(maps.roughness, vec2(u, v)).r.mul(0.55).add(0.35);
    }
    // 只保留正面：刚好在接缝处做一点点羽化，避免轮廓上出现硬切边
    const side = frontOnly ? step(float(-0.02), p.z) : float(1);
    const isBody = opts.bodyMask === false ? float(1) : attribute('isBody', 'float');
    mat.colorNode = sample.rgb;
    mat.opacityNode = sample.a.mul(side).mul(isBody);
    mat.alphaTest = 0;
  } catch (e) {
    // 万一 TSL 不可用：退回普通 map（整张图平铺到 UV 上，位置会不对但至少看得见）
    console.warn('[decowrap] surface decal node failed, falling back to map', e);
    mat.map = tex;
  }
  return mat;
}

/**
 * 从本体几何统计「车削 UV 的 v → (高度, 半径)」查表。
 *
 * 车削几何的 v 不是高度：LatheGeometry 按剖面积分长度分配 v，
 * 所以腰部那一圈 v 走得慢、头顶收口那一段 v 走得快。
 * 想按 v 反推世界坐标，只能先把它量出来。
 *
 * @param {THREE.BufferGeometry} bodyGeo 只含本体（不含耳朵 / 角）的几何
 * @param {number} bins 分几档
 * @returns {{ys:Float64Array, rs:Float64Array, bins:number, vMin:number, vMax:number}|null}
 */
export function buildLatheProfile(bodyGeo, bins = 256) {
  if (!bodyGeo || !bodyGeo.attributes) return null;
  const pos = bodyGeo.attributes.position;
  const uv = bodyGeo.attributes.uv;
  if (!pos || !uv) return null;
  const n = pos.count;
  if (!n) return null;

  const ys = new Float64Array(bins);
  const rs = new Float64Array(bins);
  const cs = new Uint32Array(bins);
  let vMin = Infinity, vMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = uv.getY(i);
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
    let b = Math.floor(v * (bins - 1) + 0.5);
    if (b < 0) b = 0;
    if (b >= bins) b = bins - 1;
    ys[b] += pos.getY(i);
    rs[b] += Math.hypot(pos.getX(i), pos.getZ(i));
    cs[b]++;
  }
  for (let b = 0; b < bins; b++) {
    if (cs[b] > 0) { ys[b] /= cs[b]; rs[b] /= cs[b]; }
  }
  // 空档用前后最近的已知档线性补上（剖面上总会有几档没落到顶点）
  let last = -1;
  for (let b = 0; b < bins; b++) {
    if (cs[b] > 0) { last = b; continue; }
    let nx = -1;
    for (let q = b + 1; q < bins; q++) if (cs[q] > 0) { nx = q; break; }
    if (last >= 0 && nx >= 0) {
      const t = (b - last) / (nx - last);
      ys[b] = ys[last] + (ys[nx] - ys[last]) * t;
      rs[b] = rs[last] + (rs[nx] - rs[last]) * t;
    } else if (last >= 0) {
      ys[b] = ys[last]; rs[b] = rs[last];
    } else if (nx >= 0) {
      ys[b] = ys[nx]; rs[b] = rs[nx];
    }
  }
  // 半径必须一路单调增到腰、再单调减到顶，否则包裹图上会出现褶皱环
  return { ys, rs, bs: cs, bins, vMin, vMax };
}

/** 按 v 取剖面高度 / 半径（线性插值） */
export function sampleProfile(prof, v) {
  if (!prof) return { y: 0, r: 0 };
  const { ys, rs, bins } = prof;
  let vv = v;
  if (vv < 0) vv = 0;
  if (vv > 1) vv = 1;
  const f = vv * (bins - 1);
  const i0 = Math.max(0, Math.min(bins - 1, Math.floor(f)));
  const i1 = Math.min(bins - 1, i0 + 1);
  const t = f - i0;
  return { y: ys[i0] + (ys[i1] - ys[i0]) * t, r: rs[i0] + (rs[i1] - rs[i0]) * t };
}

/**
 * 把表情坐标系的装饰画布，重采样到本体的车削 UV 包裹图上。
 *
 * @param {HTMLCanvasElement} src  装饰画布（100 单位表情空间，透明底）
 * @param {HTMLCanvasElement} dst  包裹画布（宽=绕一圈，高=沿剖面）
 * @param {object} prof            buildLatheProfile() 的结果
 * @param {object} opts
 *   · faceScale  表情贴片的半宽（和 makeProjectedSheet 同一个值）
 *   · faceX / faceY / height  与贴片一致的原点
 *   · uFront     u=? 对应「正前方」（实测本体接缝在 u=0，正前 = 0 或 1）
 *   · uFlip      u 增大的方向是否朝左（本体是 +x 在 u=0.25，即朝右）
 * @returns {boolean} 成功与否
 */
export function resampleDecalToWrap(src, dst, prof, opts = {}) {
  if (!src || !dst || !prof) return false;
  const sw = src.width, sh = src.height;
  const dw = dst.width, dh = dst.height;
  if (!sw || !sh || !dw || !dh) return false;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  const dctx = dst.getContext('2d');
  if (!sctx || !dctx) return false;
  const sd = sctx.getImageData(0, 0, sw, sh).data;
  const out = dctx.createImageData(dw, dh);
  const od = out.data;

  const faceScale = opts.faceScale == null ? 3.0 : opts.faceScale;
  const faceX = opts.faceX || 0;
  const faceY = opts.faceY || 0;
  const height = opts.height == null ? 3.8 : opts.height;
  const uFront = opts.uFront == null ? 0 : opts.uFront;
  const uSign = opts.uFlip ? -1 : 1;

  // 表情空间 → 世界：100 单位 = 2×faceScale
  const s = (2 * faceScale) / 100;
  const ux0 = faceX * 1.5;
  const uy0 = height * 0.45 + faceY * 1.5;

  const TAU = Math.PI * 2;
  for (let py = 0; py < dh; py++) {
    // three 的贴图默认 flipY：画布顶行对应 v=1
    const v = 1 - (py + 0.5) / dh;
    const { y: Y, r: R } = sampleProfile(prof, v);
    if (!(R > 1e-5)) continue;
    for (let px = 0; px < dw; px++) {
      const u = (px + 0.5) / dw;
      // 经度：**贴图的接缝要放在后脑勺，不能放在脸上**。
      //   车削 UV 的 u=0 正好落在正前方，而装饰恰恰画在正前方 ——
      //   如果直接把 u 当经度用，脸的中间会被贴图接缝切成两半，
      //   3D 里就是一道从头顶贯到下巴的竖线。
      //   所以这里把经度整体转半圈：贴图 u=0.5 对应正前方，
      //   u=0 / 1 对应正后方（接缝藏在果冻背后）。
      //   采样时靠 decoWrapTexture.offset.x = 0.5 把两边对上。
      const th = (u - 0.5) * TAU;
      const X = R * Math.sin(th);
      const Z = R * Math.cos(th);
      // 装饰只画在「正面朝向镜头」的那半边：
      //   采到背面时直接留空，而不是把正面镜像过去 ——
      //   镜像会让眼罩同时出现在后脑勺上，看着像长了两只眼罩。
      if (Z <= 0) continue;
      // 世界 X/Y → 表情画布的像素坐标
      //   注意 cy 的符号：表情画布的 y 轴朝**下**（canvas 传统），
      //   而世界 Y 朝上。原来写成 `50 + (Y - uy0)/s` 少了这一个翻转，
      //   结果整张装饰对折了过去 —— 眼罩跑到头顶、汗滴掉到下巴。
      //   现在按「画布上沿 = 更高」来算：Y 越高，cy 越小。
      const cx = 50 + (X - ux0) / s;
      const cy = 50 - (Y - uy0) / s;
      if (cx < 0 || cx > 100 || cy < 0 || cy > 100) continue;
      // 【第 70 轮】双线性取样，不再用 Math.round 取最近像素。
      //
      //   原来用最近邻：设计稿 512 像素对应 6 个世界单位，包裹图 2048 像素绕一圈，
      //   两者密度接近但不相等 —— 一旦包裹图比设计稿密，最近邻就会把边缘像素
      //   一格一格复制开，汗滴的轮廓变成台阶状，看着就是「装饰变模糊了」。
      //   这里改成按浮点坐标取四个相邻像素加权平均，边缘平滑过渡，
      //   再配合下面把设计画布提到 1024、包裹图提到 4096，才算真正清晰。
      const fx = cx * 0.01 * (sw - 1);
      const fy = cy * 0.01 * (sh - 1);
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const tx = fx - x0, ty = fy - y0;
      const oo = (py * dw + px) * 4;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty, w11 = tx * ty;
      const a = sd[i00 + 3] * w00 + sd[i10 + 3] * w10 + sd[i01 + 3] * w01 + sd[i11 + 3] * w11;
      if (a < 0.5) continue;
      // 颜色按 alpha 加权：透明像素的 RGB 是 0，直接平均会把边缘压暗、出现黑边
      const ar = sd[i00 + 3] * w00, ag = sd[i10 + 3] * w10;
      const ab = sd[i01 + 3] * w01, al = sd[i11 + 3] * w11;
      const inv = a > 0.001 ? 1 / a : 0;
      od[oo] = Math.min(255, Math.round((sd[i00] * ar + sd[i10] * ag + sd[i01] * ab + sd[i11] * al) * inv));
      od[oo + 1] = Math.min(255, Math.round((sd[i00 + 1] * ar + sd[i10 + 1] * ag + sd[i01 + 1] * ab + sd[i11 + 1] * al) * inv));
      od[oo + 2] = Math.min(255, Math.round((sd[i00 + 2] * ar + sd[i10 + 2] * ag + sd[i01 + 2] * ab + sd[i11 + 2] * al) * inv));
      od[oo + 3] = a > 255 ? 255 : a;
    }
  }
  dctx.putImageData(out, 0, 0);
  return true;
}

/**
 * 造一层「和本体共用同一份几何」的装饰网格 —— 和花纹印花层完全同一个做法。
 *
 * 为什么必须共用几何而不是另切一份：物理每帧只往本体那一份 BufferGeometry
 * 里写顶点，共用同一份就天然跟着形变，不用额外同步、也不会错位。
 */
export function attachDecoWrap(bodyEntryMesh, tex) {
  if (!bodyEntryMesh || !bodyEntryMesh.geometry) return null;
  const mat = makeWrapMaterial(tex);
  const mesh = new THREE.Mesh(bodyEntryMesh.geometry, mat);
  mesh.raycast = () => {};
  mesh.frustumCulled = false;
  // 排在表情层（renderOrder 10）之上：戴上的眼罩 / 创可贴本来就该压住五官。
  mesh.renderOrder = 12;
  bodyEntryMesh.add(mesh);
  return mesh;
}

/** 包裹层用的材质：透明、盖在表情层之上、不写深度 */
export function makeWrapMaterial(tex) {
  const mat = makeLitOverlayMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.02,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  // 【第 65 轮】耳朵 / 角不许挂装饰。
  //
  //   以前装饰是「正面投影贴片」，耳朵在几何上根本不在那一片里，所以天然干净。
  //   改成全身包裹之后，装饰层和本体**共用同一份几何**（连耳朵一起），
  //   贴图按车削 UV 采样 —— 而 ears.js 造耳朵时压根没有 UV，
  //   normalizedGeos 会给它补一组「查表用」的 UV，落在整张贴图的各处，
  //   于是耳朵上就随机沾到了脸上的图标和特效（用户截图里耳尖那几笔）。
  //
  //   这里用 isBody 掩码（合并几何时写好的 0/1 顶点属性）把耳朵整片挖掉：
  //   不是「采样到白色」，而是直接把不透明度乘 0，耳朵上永远不会有装饰。
  //   用 TSL 节点做，是因为 r187 的 WebGPU 材质里没有 attribute 级别的
  //   per-vertex 开关可以走普通参数。
  try {
    const uvAttr = uv();
    const mapNode = texture(tex, uvAttr);
    const isBody = attribute('isBody', 'float');
    mat.colorNode = mapNode.rgb;
    mat.opacityNode = mapNode.a.mul(isBody);
    mat.alphaTest = 0;
  } catch (e) {
    // 万一 TSL 节点不可用（换版本 / 非 WebGPU 后端），退回到「不加掩码」的老样子：
    // 宁可耳朵上多一点装饰，也不能整层装饰消失。
    console.warn('[decowrap] isBody mask unavailable, falling back', e);
  }
  return mat;
}
