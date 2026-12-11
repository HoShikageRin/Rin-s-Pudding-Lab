// ============================================================
// 果冻皮肤上的贴片（decal）
//
// 为什么需要它：
//   装饰 / 特效原来是「从正面打射线、把一块方形平面压到皮肤上」的贴纸。
//   压得越靠边，贴纸就被摊得越开 —— 看上去像浮在果冻前面的一张纸，
//   果冻一扭就整体错位，边缘特效应还会被拉成长条。
//
// 现在改成：
//   1) 直接拿果冻本体的三角形，只保留「正面朝前」的那一批面片
//      → 贴片和本体是同一层皮肤，形变时一起动，背面 / 耳朵 / 底盘不会沾到；
//   2) UV 用和表情贴片**完全相同**的平面投影
//      → 特效和眼睛在同一个坐标系里，不会因为换了贴法就跑位；
//   3) 每个顶点沿自身法线往外抬一点点，避免和本体抢深度。
//
// 只在启动 / 换模型时算一次，运行时零开销（顶点位置由 softbody 统一复制）。
// ============================================================
import * as THREE from 'three';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();

/**
 * 从果冻本体几何里切出一块「正面贴片」，并给它一套和表情贴片对齐的 UV。
 *
 * @param {THREE.BufferGeometry} bodyGeo 本体几何（和渲染网格同一份坐标）
 * @param {object} opts
 *   · height      本体高度（车削曲线 y 从 0 到 height）
 *   · bodyCenterY 本体中心高度（世界 / 模型坐标），贴片原点
 *   · sheetHalf   贴片半宽（世界单位）：贴图中心到贴图边缘的距离
 *   · cutoff      三角形法线朝前多少以上才保留（cos 阈值，默认 0.30 ≈ 72.5°）
 *   · lift        沿法线外推量
 * @returns {THREE.BufferGeometry|null}
 *
 * 【第 57 轮 · 为什么要改】
 *   以前这张贴片的 UV 直接抄表情贴片那套「脸方框」投影（fw = 2×faceScale），
 *   并且只保留「三个顶点都落在脸方框里」的三角形。后果有两个：
 *     ① 特效（汗滴 / 怒气 / Zzz…）画在脸方框之外，贴片上根本没有对应的三角形
 *        → 3D 里完全看不见；
 *     ② 脸方框只有 6×6 世界单位，而本体是 6.9 宽 × 4.1 高的一块，
 *        贴片只盖住上半身中间一小块。
 *   现在改成「和表情贴片同一个平面投影，但窗口放大到整个本体」：
 *     原点、尺度全部照抄 makeProjectedSheet（fw = 2×faceScale、中心 0.45×高度），
 *     于是画布上同一个坐标在装饰层和表情层落在身体上的位置完全一致，
 *     装饰和眼睛的相对位置不会跑。
 *     唯一的区别是**窗口**：不再按「脸那一小块方框」裁三角形，而是保留整个本体的正面，
 *     否则画在脸方框之外的特效（汗滴、怒气、Zzz…）在贴片上根本没有面片，
 *     3D 里就完全看不见 —— 这是「特效根本不显示」的根因。
 *     超出 [0,1] 的三角形同样丢掉：留着会被 ClampToEdge 沿边缘拖成一条糊边，
 *     也就是「一个敷料贴变成四个」的来源。
 */
export function makeFrontDecal(bodyGeo, opts = {}) {
  const o = Object.assign({
    height: 3.8,
    faceScale: 3.0,
    faceX: 0,
    faceY: 0,
    cutoff: 0.02,
    lift: 0.055,
  }, opts);

  if (!bodyGeo || !bodyGeo.attributes || !bodyGeo.attributes.position) return null;
  const src = bodyGeo.index ? bodyGeo.toNonIndexed() : bodyGeo;
  const pos = src.attributes.position;
  const triCount = Math.floor(pos.count / 3);
  if (!triCount) return null;

  // 和 makeProjectedSheet 完全一致的原点与尺度
  const fw = 2 * o.faceScale;
  const ux0 = o.faceX * 1.5;
  const uy0 = o.height * 0.45 + o.faceY * 1.5;

  const uvOf = (x, y) => [0.5 + (x - ux0) / fw, 0.5 + (y - uy0) / fw];

  const keep = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3, i1 = i0 + 1, i2 = i0 + 2;
    _a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
    _b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
    _c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
    // 用三角形自己的法线判断朝向（车削体的法线在接缝处会不一致，不能直接读）
    _n.subVectors(_b, _a).cross(_c.clone().sub(_a));
    const len = _n.length();
    if (len < 1e-9) continue;
    _n.multiplyScalar(1 / len);
    if (_n.z < o.cutoff) continue;           // 只保留朝前的一批（含顶部圆顶）
    // 落在贴图范围外的三角形直接丢掉，避免被 ClampToEdge 拖成糊边
    let ok = true;
    for (const p of [_a, _b, _c]) {
      const [u, v] = uvOf(p.x, p.y);
      if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) { ok = false; break; }
    }
    if (!ok) continue;
    keep.push(i0, i1, i2);
  }
  if (keep.length < 3) return null;

  const nv = keep.length;
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);

  // 先算每个保留顶点的法线（把所有用到该位置的三角形法线累积起来）
  const accKey = new Map();
  for (let k = 0; k < nv; k += 3) {
    const i0 = keep[k], i1 = keep[k + 1], i2 = keep[k + 2];
    _a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
    _b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
    _c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
    _n.subVectors(_b, _a).cross(_c.clone().sub(_a));
    const len = _n.length();
    if (len < 1e-9) continue;
    _n.multiplyScalar(1 / len);
    for (const i of [i0, i1, i2]) {
      const key = pos.getX(i).toFixed(4) + ',' + pos.getY(i).toFixed(4) + ',' + pos.getZ(i).toFixed(4);
      const rec = accKey.get(key);
      if (rec) { rec.x += _n.x; rec.y += _n.y; rec.z += _n.z; }
      else accKey.set(key, { x: _n.x, y: _n.y, z: _n.z });
    }
  }

  for (let k = 0; k < nv; k++) {
    const i = keep[k];
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = x.toFixed(4) + ',' + y.toFixed(4) + ',' + z.toFixed(4);
    const rec = accKey.get(key);
    let nx = 0, ny = 1, nz = 0;
    if (rec) {
      const l = Math.hypot(rec.x, rec.y, rec.z);
      if (l > 1e-9) { nx = rec.x / l; ny = rec.y / l; nz = rec.z / l; }
    }
    position[k * 3] = x + nx * o.lift;
    position[k * 3 + 1] = y + ny * o.lift;
    position[k * 3 + 2] = z + nz * o.lift;
    normal[k * 3] = nx;
    normal[k * 3 + 1] = ny;
    normal[k * 3 + 2] = nz;
    // 和表情贴片同一套平面投影 → 特效和眼睛永远对得上
    const [uu, vv] = uvOf(x, y);
    uv[k * 2] = uu;
    uv[k * 2 + 1] = vv;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
