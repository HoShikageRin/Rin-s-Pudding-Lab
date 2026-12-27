// 从一张「颜色 + 透明」的贴图派生出三张 PBR 贴图：高度图、粗糙度图、法线图。
//
// 这些贴图都是运行时用 Canvas 画的（表情、装饰、小配饰），没有外部美术文件可以
// 直接带 normal/roughness。这里用同一张画稿现场推：
//   · 高度图：有画到的地方微微凸起，墨线再高一点（alpha + 反亮度）
//   · 粗糙度图：有画到的地方更光滑（低粗糙），空白处保持原样
//   · 法线图：对高度图做 Sobel，得到切线空间法线（蓝紫色标准格式）
// 默认按源图的一半分辨率生成，省显存；同一张贴图只算一次，挂在 tex.userData 上。
import * as THREE from 'three';

// 高度图编码（与 emotion.js 的语义浮雕画布一致）：
//   reliefCanvas 的 R 通道 = 语义高度：
//     0   凹到底
//     128 平（与果冻表面齐平）
//     255 凸到顶
//   reliefCanvas 的 G 通道 > 128 时，该像素沿用旧的「alpha + 反亮度」算法
//     （惊讶眼 / 上传图片等，保证外观和以前一样）。
//   没有 reliefCanvas 的普通贴图继续走旧算法。
function makeHeightCanvas(srcCanvas, w, h, reliefCanvas) {
  const s = document.createElement('canvas');
  s.width = srcCanvas.width; s.height = srcCanvas.height;
  const sctx = s.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(srcCanvas, 0, 0);
  const sd = sctx.getImageData(0, 0, s.width, s.height).data;
  let rd = null;
  if (reliefCanvas && reliefCanvas.width && reliefCanvas.height) {
    const r = document.createElement('canvas');
    r.width = reliefCanvas.width; r.height = reliefCanvas.height;
    const rctx = r.getContext('2d', { willReadFrequently: true });
    rctx.drawImage(reliefCanvas, 0, 0);
    rd = rctx.getImageData(0, 0, r.width, r.height).data;
  }
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const od = img.data;
  const sx = s.width / w, sy = s.height / h;
  const rsx = rd ? reliefCanvas.width / w : 0, rsy = rd ? reliefCanvas.height / h : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (Math.floor(y * sy) * s.width + Math.floor(x * sx)) * 4;
      const a = sd[i + 3] / 255;
      const lum = (0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2]) / 255;
      let hv;
      if (rd) {
        const ri = (Math.floor(y * rsy) * reliefCanvas.width + Math.floor(x * rsx)) * 4;
        if (rd[ri + 1] > 128) {
          hv = a * 0.72 + a * (1 - lum) * 0.28;
        } else {
          hv = rd[ri] / 255;
        }
      } else {
        hv = a * 0.72 + a * (1 - lum) * 0.28;
      }
      hv = Math.max(0, Math.min(1, hv));
      const j = (y * w + x) * 4;
      od[j] = od[j + 1] = od[j + 2] = Math.round(hv * 255); od[j + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

function makeRoughCanvas(srcCanvas, w, h) {
  const s = document.createElement('canvas');
  s.width = srcCanvas.width; s.height = srcCanvas.height;
  const sctx = s.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(srcCanvas, 0, 0);
  const sd = sctx.getImageData(0, 0, s.width, s.height).data;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const od = img.data;
  const sx = s.width / w, sy = s.height / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (Math.floor(y * sy) * s.width + Math.floor(x * sx)) * 4;
      const a = sd[i + 3] / 255;
      // 颜料处 0.42（略微反光），没画到的地方 1.0（完全哑光，反正会被 alpha 丢掉）
      const r = (1 - a) + a * 0.42;
      const j = (y * w + x) * 4;
      od[j] = od[j + 1] = od[j + 2] = Math.round(r * 255); od[j + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

function makeNormalCanvas(heightCanvas, w, h) {
  const hctx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const hd = hctx.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const od = img.data;
  const at = (x, y) => {
    const xx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const yy = y < 0 ? 0 : y >= h ? h - 1 : y;
    return hd[(yy * w + xx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * 2.2, ny = dy * 2.2, nz = 1;
      const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
      const j = (y * w + x) * 4;
      od[j] = Math.round((nx * 0.5 + 0.5) * 255);
      od[j + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      od[j + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      od[j + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

function texFromCanvas(canvas, colorSpace) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = colorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * 给一个已有 map 的常规材质补上派生贴图（只补缺失的槽位，不动已经配好的美术资源）。
 * 法线图按几何自带 UV 采样，所以只适合 UV 正常的网格（房间装饰、小道具、饰品）；
 * 贴花那种用静止坐标现场算 UV 的材质由 decowrap 自己处理。
 */
export function applyDerivedMapsToMaterial(mat, opts = {}) {
  if (!mat || mat.userData?.__noDerivedMaps) return false;
  const srcTex = opts.source || mat.map;
  if (!srcTex || !srcTex.image || !srcTex.image.width) return false;
  if (typeof document === 'undefined') return false;
  const maps = deriveSurfaceMaps(srcTex, { key: opts.key || 'propMaps' });
  if (!maps) return false;
  let changed = false;
  if (!mat.bumpMap && !mat.normalMap) {
    mat.bumpMap = maps.height;
    mat.bumpScale = opts.bumpScale == null ? 0.015 : opts.bumpScale;
    changed = true;
  }
  if (!mat.normalMap && opts.normalMap) {
    mat.normalMap = maps.normal;
    mat.normalScale = new THREE.Vector2(opts.normalScale == null ? 0.5 : opts.normalScale, opts.normalScale == null ? 0.5 : opts.normalScale);
    changed = true;
  }
  if (!mat.roughnessMap && mat.isMeshStandardMaterial) {
    mat.roughnessMap = maps.roughness;
    changed = true;
  }
  if (changed) mat.needsUpdate = true;
  return changed;
}

/** 扫一遍场景（或某个子树），给所有带画稿贴图的受光材质补派生贴图 */
export function applyDerivedMapsToScene(root, opts = {}) {
  if (!root || typeof root.traverse !== 'function') return 0;
  let count = 0;
  const seen = new Set();
  root.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (mat.isShaderMaterial || mat.isRawShaderMaterial) continue;
      if (!(mat.isMeshStandardMaterial || mat.isMeshStandardNodeMaterial || mat.isMeshPhysicalMaterial)) continue;
      try {
        if (applyDerivedMapsToMaterial(mat, opts)) count++;
      } catch (e) { /* 单件失败不影响其它 */ }
    }
  });
  return count;
}

// ---- 异步：把三张贴图的逐像素计算放到 Worker，主线程只做最后一次 putImageData ----
let _mapWorker = null;
let _mapWorkerBroken = false;
let _mapJobSeq = 0;
const _mapJobs = new Map();

function ensureMapWorker() {
  if (_mapWorker || _mapWorkerBroken) return _mapWorker;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') {
    _mapWorkerBroken = true;
    return null;
  }
  try {
    _mapWorker = new Worker(new URL('./surface.maps.worker.js', import.meta.url), { type: 'module' });
    _mapWorker.onmessage = (ev) => {
      const msg = ev.data || {};
      const job = _mapJobs.get(msg.id);
      if (!job) return;
      _mapJobs.delete(msg.id);
      const ud = job.sourceTex.userData;
      if (ud) ud.__surfaceBusy = false;
      if (!msg.error && ud && ud.__surfaceMapSeq === msg.id) {
        try {
          for (const k of ['height', 'roughness', 'normal']) {
            const t = job.cached[k];
            const cv = t && t.image;
            if (!cv || cv.width !== msg.w || cv.height !== msg.h) continue;
            const ctx = cv.getContext('2d');
            if (!ctx) continue;
            ctx.putImageData(new ImageData(new Uint8ClampedArray(msg[k]), msg.w, msg.h), 0, 0);
            t.needsUpdate = true;
          }
        } catch (e) { /* 单次刷新失败忽略 */ }
      }
      // 这一趟在算的时候画稿又重画过：用最新一版补算一次，保证最后留下的是最新的表情/装饰
      if (ud && ud.__surfaceMapSeq !== msg.id) postDeriveJob(job.sourceTex, job.cached, ud.__surfaceMapSeq, job.w, job.h);
    };
    _mapWorker.onerror = () => {
      _mapWorkerBroken = true;
      _mapWorker = null;
      for (const j of _mapJobs.values()) {
        const ud = j.sourceTex && j.sourceTex.userData;
        if (ud) ud.__surfaceBusy = false;
      }
      _mapJobs.clear();
    };
  } catch (e) {
    _mapWorkerBroken = true;
    _mapWorker = null;
  }
  return _mapWorker;
}

/**
 * 发一趟派生任务。同一张贴图同一时刻只允许一个在途任务：
 * 期间画稿又被重画（连续拖滑块、连续换表情）时不排队，直接把最新状态记在
 * __surfaceMapSeq 上，等手头这趟回来后再补算一次 —— Worker 队列永远不会堆积。
 */
function postDeriveJob(sourceTex, cached, seq, w, h) {
  const worker = ensureMapWorker();
  if (!worker) return;
  const ud = sourceTex.userData;
  if (!ud || ud.__surfaceBusy) return;
  ud.__surfaceBusy = true;
  _mapJobs.set(seq, { sourceTex, cached, w, h });
  const reliefCanvas = ud.reliefCanvas || null;
  const srcGrab = createImageBitmap(sourceTex.image);
  const relGrab = reliefCanvas ? createImageBitmap(reliefCanvas) : Promise.resolve(null);
  Promise.all([srcGrab, relGrab]).then(([bitmap, reliefBitmap]) => {
    if (ud.__surfaceMapSeq !== seq) {
      // 抓图的这一小段时间里画稿又变了：这张图已经过时，直接丢掉，按最新一版重来
      if (bitmap.close) bitmap.close();
      if (reliefBitmap && reliefBitmap.close) reliefBitmap.close();
      _mapJobs.delete(seq);
      ud.__surfaceBusy = false;
      postDeriveJob(sourceTex, cached, ud.__surfaceMapSeq, w, h);
      return;
    }
    const transfer = [bitmap];
    if (reliefBitmap) transfer.push(reliefBitmap);
    worker.postMessage({ type: 'derive', id: seq, w, h, bitmap, reliefBitmap: reliefBitmap || null }, transfer);
  }).catch(() => {
    _mapJobs.delete(seq);
    ud.__surfaceBusy = false;
  });
}

/**
 * 源画稿重画之后（例如表情切换、眨眼），把已经生成过的三张贴图原地刷新。
 * 不重新创建 Texture，这样材质上的节点引用不会断，只触发一次上传。
 * 有 Worker 时像素计算全部放到 Worker，主线程只做一次 putImageData，避免戳击/眨眼掉帧。
 * @param {THREE.Texture} sourceTex
 * @param {{half?: boolean, key?: string}} opts
 */
export function refreshDerivedMaps(sourceTex, opts = {}) {
  const img = sourceTex && sourceTex.image;
  if (!img || !img.width || !img.height || typeof document === 'undefined') return false;
  const key = opts.key || 'derivedMaps';
  const cached = sourceTex.userData && sourceTex.userData[key];
  if (!cached) return false;
  const scale = opts.half === false ? 1 : 0.5;
  const hCanvas = cached.height && cached.height.image;
  const w = hCanvas ? hCanvas.width : Math.max(2, Math.round(img.width * scale));
  const h = hCanvas ? hCanvas.height : Math.max(2, Math.round(img.height * scale));
  const worker = ensureMapWorker();
  if (worker) {
    const ud = sourceTex.userData;
    ud.__surfaceMapSeq = ++_mapJobSeq;
    // 上一趟还在算就不排队（见 postDeriveJob），它回来后会按最新这一版补算
    postDeriveJob(sourceTex, cached, ud.__surfaceMapSeq, w, h);
    return true;
  }
  try {
    const relief = opts.relief || (sourceTex.userData && sourceTex.userData.reliefCanvas) || null;
    const heightCanvas = makeHeightCanvas(img, w, h, relief);
    const roughCanvas = makeRoughCanvas(img, w, h);
    const normalCanvas = makeNormalCanvas(heightCanvas, w, h);
    const next = { height: heightCanvas, roughness: roughCanvas, normal: normalCanvas };
    for (const k of ['height', 'roughness', 'normal']) {
      const t = cached[k];
      if (!t) continue;
      t.image = next[k];
      t.needsUpdate = true;
    }
    return true;
  } catch (e) {
    console.warn('[surface.maps] refresh failed', e);
    return false;
  }
}

/**
 * @param {THREE.Texture} sourceTex 画稿贴图（image 必须是 canvas）
 * @param {{half?: boolean, key?: string}} opts half 默认 true（半分辨率）
 * @returns {{height: THREE.Texture, roughness: THREE.Texture, normal: THREE.Texture}|null}
 */
export function deriveSurfaceMaps(sourceTex, opts = {}) {
  const img = sourceTex && sourceTex.image;
  if (!img || !img.width || !img.height || typeof document === 'undefined') return null;
  const key = opts.key || 'derivedMaps';
  const cached = sourceTex.userData && sourceTex.userData[key];
  if (cached) return cached;
  const scale = opts.half === false ? 1 : 0.5;
  const w = Math.max(2, Math.round(img.width * scale));
  const h = Math.max(2, Math.round(img.height * scale));
  try {
    const relief = opts.relief || (sourceTex.userData && sourceTex.userData.reliefCanvas) || null;
    const heightCanvas = makeHeightCanvas(img, w, h, relief);
    const roughCanvas = makeRoughCanvas(img, w, h);
    const normalCanvas = makeNormalCanvas(heightCanvas, w, h);
    const maps = {
      height: texFromCanvas(heightCanvas, THREE.NoColorSpace),
      roughness: texFromCanvas(roughCanvas, THREE.NoColorSpace),
      normal: texFromCanvas(normalCanvas, THREE.NoColorSpace),
    };
    if (!sourceTex.userData) sourceTex.userData = {};
    sourceTex.userData[key] = maps;
    return maps;
  } catch (e) {
    console.warn('[surface.maps] derive failed', e);
    return null;
  }
}
