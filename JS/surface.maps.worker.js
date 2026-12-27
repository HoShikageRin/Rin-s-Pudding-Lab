// 派生贴图计算 Worker：把五官/装饰贴图的「高度 / 粗糙度 / 法线」三张图
// 的计算从主线程搬到 Worker，避免每次表情/眨眼重画时同步卡顿。
// 输入：{ type:'derive', id, w, h, bitmap, reliefBitmap? }
//   bitmap       源画布的 ImageBitmap
//   reliefBitmap 可选的语义浮雕画布（与 emotion.js 的编码一致）：
//                 G > 128 → 旧算法（alpha + 反亮度）；否则 R/255 为高度
// 输出：{ id, w, h, height, roughness, normal }（三个 RGBA 缓冲，可转移）

function derive(sd, rd, w, h) {
  const n = w * h;
  const hp = new Uint8ClampedArray(n * 4);
  const rp = new Uint8ClampedArray(n * 4);
  const np = new Uint8ClampedArray(n * 4);
  const gray = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = sd[j + 3] / 255;
    const lum = (0.299 * sd[j] + 0.587 * sd[j + 1] + 0.114 * sd[j + 2]) / 255;
    let hv;
    if (rd && rd[j + 1] <= 128) {
      hv = rd[j] / 255;
    } else {
      hv = a * 0.72 + a * (1 - lum) * 0.28;
    }
    if (hv < 0) hv = 0; else if (hv > 1) hv = 1;
    const g = (hv * 255 + 0.5) | 0;
    hp[j] = hp[j + 1] = hp[j + 2] = g; hp[j + 3] = 255;
    const r = (((1 - a) + a * 0.42) * 255 + 0.5) | 0;
    rp[j] = rp[j + 1] = rp[j + 2] = r; rp[j + 3] = 255;
    gray[i] = g / 255;
  }
  for (let y = 0; y < h; y++) {
    const yc = y * w;
    const yp = (y > 0 ? y - 1 : 0) * w;
    const yn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0;
      const xr = x < w - 1 ? x + 1 : w - 1;
      const tl = gray[yp + xl], tc = gray[yp + x], tr = gray[yp + xr];
      const ml = gray[yc + xl], mr = gray[yc + xr];
      const bl = gray[yn + xl], bc = gray[yn + x], br = gray[yn + xr];
      const dx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const dy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const nx = -dx * 2.2, ny = dy * 2.2;
      const il = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const j = (yc + x) * 4;
      np[j] = (nx * il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 1] = (ny * il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 2] = (il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 3] = 255;
    }
  }
  return { height: hp, roughness: rp, normal: np };
}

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
