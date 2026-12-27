// 派生贴图计算 Worker：把五官/装饰贴图的「高度 / 粗糙度 / 法线」三张图
// 的计算从主线程搬到 Worker，避免每次表情/眨眼重画时同步卡顿。
// 输入：{ type:'derive', id, w, h, bitmap, reliefBitmap? }
//   bitmap       源画布的 ImageBitmap
//   reliefBitmap 可选的语义浮雕画布（与 emotion.js 的编码一致）：
//                 G > 128 → 旧算法（alpha + 反亮度）；否则 R/255 为高度
// 输出：{ id, w, h, height, roughness, normal }（三个 RGBA 缓冲，可转移）

import { derive } from './surface.pixels.js';

self.onmessage = (ev) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'derive') return;
  const { id, w, h, bitmap, reliefBitmap } = msg;
  try {
    // 直接把源位图缩画到目标尺寸再读：省掉整张源图（1024²）的读取与二次采样
    const cv = new OffscreenCanvas(w, h);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, w, h);
    if (bitmap.close) bitmap.close();
    const sd = ctx.getImageData(0, 0, w, h).data;
    let rd = null;
    if (reliefBitmap) {
      const rcv = new OffscreenCanvas(w, h);
      const rctx = rcv.getContext('2d', { willReadFrequently: true });
      // 浮雕通道不能被插值糊掉：惊讶眼的旧算法标记要整块保持原样
      rctx.imageSmoothingEnabled = false;
      rctx.drawImage(reliefBitmap, 0, 0, w, h);
      if (reliefBitmap.close) reliefBitmap.close();
      rd = rctx.getImageData(0, 0, w, h).data;
    }
    const out = derive(sd, rd, w, h);
    self.postMessage({ id, w, h, height: out.height, roughness: out.roughness, normal: out.normal },
      [out.height.buffer, out.roughness.buffer, out.normal.buffer]);
  } catch (e) {
    self.postMessage({ id, error: String(e && e.message || e) });
  }
};
