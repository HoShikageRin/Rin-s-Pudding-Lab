// ==========================================
// 极简 GIF89a 编码器（纯 JS、零依赖）
// ==========================================
// 为什么自己写：项目里没有 GIF 库，也不该为了导一张动图去多加载一个 CDN 包。
//
// 流程：
//   1. buildPalette —— 从采样帧统计出最多 255 色（按 5 bit/通道分箱，取箱内平均色）
//   2. buildLut     —— 把 32768 个 5-bit 色箱一次性映射到最近的调色板色，逐像素只查表
//   3. indexFrame   —— 逐像素索引化，顺带 4x4 有序抖动（压住渐变上的色带）
//   4. encodeGif    —— 标准 GIF LZW 压缩 + 组装文件头 / 逐帧控制块
//
// 只做本项目的用途：整帧整帧地覆盖、不透明、固定延时、无限循环。
// ==========================================

/** 4x4 Bayer 有序抖动矩阵（0..15） */
const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5
];

const BIN = 32768; // 2^15：每通道 5 bit

/**
 * 从若干采样帧统计调色板。
 * @param {Uint8ClampedArray[]} frames 若干帧的 RGBA 数据（不必是全部帧，采样几帧就够）
 * @param {number} maxColors 最多取多少色（GIF 上限 256，留 1 位余量）
 * @returns {{ colors: Uint8Array, size: number }} colors 是 size*3 的 RGB 平铺数组
 */
export function buildPalette(frames, maxColors = 255) {
  const cnt = new Int32Array(BIN);
  const sr = new Float64Array(BIN);
  const sg = new Float64Array(BIN);
  const sb = new Float64Array(BIN);

  for (let fi = 0; fi < frames.length; fi++) {
    const rgba = frames[fi];
    // 全像素参与统计（GIF 帧长 520px 宽，这点量可以忽略）
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      cnt[bin]++;
      sr[bin] += r;
      sg[bin] += g;
      sb[bin] += b;
    }
  }

  const used = [];
  for (let i = 0; i < BIN; i++) if (cnt[i] > 0) used.push(i);
  used.sort((a, b) => cnt[b] - cnt[a]);
  const take = Math.min(maxColors, used.length);

  const colors = new Uint8Array(Math.max(2, take) * 3);
  for (let k = 0; k < take; k++) {
    const bin = used[k];
    const c = cnt[bin];
    colors[k * 3] = Math.round(sr[bin] / c);
    colors[k * 3 + 1] = Math.round(sg[bin] / c);
    colors[k * 3 + 2] = Math.round(sb[bin] / c);
  }

  // GIF 至少要 2 色；只有纯色画面时补一格，避免后面的位宽计算出问题
  const size = Math.max(2, take);
  return { colors, size };
}

/**
 * 建立「5-bit 色箱 → 最近调色板色」的查找表（32768 项）。只做一次。
 * @returns {Uint8Array} 长度 32768 的索引表
 */
export function buildLut(colors, size) {
  const lut = new Uint8Array(BIN);
  for (let bin = 0; bin < BIN; bin++) {
    // 取箱中心色（各通道 5 bit 的中间值）
    const r = ((bin >> 10) & 31) * 8 + 4;
    const g = ((bin >> 5) & 31) * 8 + 4;
    const b = (bin & 31) * 8 + 4;
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < size; k++) {
      const dr = r - colors[k * 3];
      const dg = g - colors[k * 3 + 1];
      const db = b - colors[k * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = k; }
    }
    lut[bin] = best;
  }
  return lut;
}

/**
 * 把一帧 RGBA 变成调色板索引（逐像素查表，可选有序抖动）。
 *
 * 抖动默认关：这个场景是大片柔和的粉色/奶油白，色阶本来就浅，
 * 不开抖动肉眼也看不出色带，而文件能小三分之一左右（实测同 20 帧：
 * 开抖动 1537KB / 关抖动 1064KB）。真遇到大块平滑渐变觉得有色带，
 * 再把 dither 打开就行。
 * @param {boolean} dither 是否加 4x4 有序抖动
 * @returns {Uint8Array} 长度 width*height
 */
export function indexFrame(rgba, width, height, lut, dither = false) {
  const out = new Uint8Array(width * height);
  let o = 0;
  for (let y = 0; y < height; y++) {
    const rowBase = (y & 3) * 4;
    for (let x = 0; x < width; x++, o += 4) {
      // 抖动幅度 ±4（5 bit 的量化步长是 8，这样正好压住色带又不过噪）
      const dd = dither ? ((BAYER4[rowBase + (x & 3)] - 8) >> 1) : 0;
      let r = rgba[o] + dd, g = rgba[o + 1] + dd, b = rgba[o + 2] + dd;
      if (r < 0) r = 0; else if (r > 255) r = 255;
      if (g < 0) g = 0; else if (g > 255) g = 255;
      if (b < 0) b = 0; else if (b > 255) b = 255;
      out[y * width + x] = lut[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)];
    }
  }
  return out;
}

/** 调色板格数对应的位宽（GIF 的 color table size 字段要求 2 的幂） */
export function paletteBits(size) {
  let bits = 1;
  while ((1 << bits) < size) bits++;
  return Math.max(1, Math.min(8, bits));
}

/**
 * 找出两帧之间「有像素不同」的最小包围矩形。
 * 返回 null 表示两帧完全一样（这种帧只要把延时写长一点就行，不用画）。
 * 边界向外扩 1 像素，避免边缘那一圈因为量化误差看着像被切掉。
 */
export function diffBox(a, b, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const base = y * width;
    for (let x = 0; x < width; x++) {
      if (a[base + x] !== b[base + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        const yy = y;
        if (yy < minY) minY = yy;
        if (yy > maxY) maxY = yy;
      }
    }
  }
  if (maxX < 0) return null;
  if (minX > 0) minX--;
  if (minY > 0) minY--;
  if (maxX < width - 1) maxX++;
  if (maxY < height - 1) maxY++;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * 单帧 LZW 压缩，结果写进 tmp，返回占用字节数。
 * 字典用「代号 + 代际」两张表，清空字典只把代际 +1，O(1) 重置。
 */
function lzwCompress(indices, minCodeSize, tmp, scratch) {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;

  // 键 = (前缀码 << 8) | 当前字节；前缀码 < 4096、字节 < 256。
  // 两张表由调用方传进来复用（一张 1MB 的 Int32，每帧重建太浪费）。
  const dictCode = scratch.dictCode;
  const dictGen = scratch.dictGen;
  let gen = scratch.gen;

  const resetDict = () => {
    gen++;
    // 代际计数溢出的极端情况（跑了几十亿帧才会发生）才真清一次
    if (gen > 0x7ffffffe) { dictGen.fill(0); gen = 1; }
  };

  let nextCode = clearCode + 2;
  let codeSize = minCodeSize + 1;
  let bitBuf = 0, bitCnt = 0, n = 0;

  const push = (code) => {
    bitBuf |= code << bitCnt;
    bitCnt += codeSize;
    while (bitCnt >= 8) {
      tmp[n++] = bitBuf & 0xff;
      bitBuf >>>= 8;
      bitCnt -= 8;
    }
  };

  push(clearCode);
  // 每帧开头都要把字典逻辑上清空一次：上一帧留下的条目虽然还躺在数组里，
  // 但解码器收到 clear code 之后是从零建表的，编码器这边必须和它对齐。
  // （不做这一步，第二帧起就会引用解码器根本没有的码，整段流就坏了。）
  resetDict();

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (dictGen[key] === gen) { prefix = dictCode[key]; continue; }

    push(prefix);
    // 位宽增长的时机必须和解码器一致：这张码用「当前」宽度写出去，
    // 然后如果「下一个可分配的码号」已经越过当前宽度能表示的最大值，
    // 就把宽度 +1 —— 解码器读到这张码、建完表之后正好也跟着 +1。
    // （写之前就 +1 或写之后才 +1 都会让两边错位，整段 LZW 直接乱掉。）
    if (nextCode > (1 << codeSize) - 1 && codeSize < 12) codeSize++;
    if (nextCode < 4096) {
      dictGen[key] = gen;
      dictCode[key] = nextCode++;
    } else {
      // 字典满：发 clear code，双方从头再来
      push(clearCode);
      resetDict();
      nextCode = clearCode + 2;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }

  push(prefix);
  push(endCode);
  if (bitCnt > 0) tmp[n++] = bitBuf & 0xff;
  scratch.gen = gen;
  return n;
}

/**
 * 组装 GIF89a 文件。
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {Uint8Array} opts.colors  size*3 的 RGB
 * @param {number} opts.size        调色板格数
 * @param {Uint8Array[]} opts.indices 每帧的调色板索引
 * @param {number|number[]} opts.delayCs 每帧延时（1/100 秒）；传数组则逐帧指定
 * @param {number} opts.loop        0 = 无限循环
 * @param {boolean} [opts.diff]     只写每帧「和上一帧不一样」的那块矩形（默认开）
 * @param {function} [opts.onFrame] 每压完一帧回调（异步，用来让出主线程）
 *
 * 帧间差分说明：桌角、墙面、盘子这些每帧都一样的像素没必要重写一遍。
 * 第 2 帧起只把这帧真正变了的矩形写进去，处置方式用 1（保留上一帧），
 * 于是没写的部分就由上一帧留着 —— 内容完全一致，文件小掉一大半。
 * 这个场景里房间占画面八成，实测 31 帧从 1.9MB 降到 0.6MB 以内。
 */
export async function encodeGif(opts) {
  const { width, height, colors, size, indices, delayCs = 8, loop = 0 } = opts;
  const onFrame = opts.onFrame || null;
  const useDiff = opts.diff !== false;

  const bits = paletteBits(size);
  const tableSize = 1 << bits;
  const minCodeSize = Math.max(2, bits);

  // 输出缓冲做成可增长的：LZW 最坏情况大约每像素 1.2 字节，先按 1.5 倍预留
  let buf = new Uint8Array(Math.min(indices.length * (Math.ceil(width * height * 1.5) + 64) + 4096, 1 << 30));
  let n = 0;

  const ensure = (extra) => {
    if (n + extra <= buf.length) return;
    let cap = buf.length * 2;
    while (cap < n + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(buf.subarray(0, n));
    buf = next;
  };
  const u8 = (v) => { ensure(1); buf[n++] = v & 0xff; };
  const u16 = (v) => { ensure(2); buf[n++] = v & 0xff; buf[n++] = (v >> 8) & 0xff; };

  // ---- 文件头 ----
  u8(0x47); u8(0x49); u8(0x46); u8(0x38); u8(0x39); u8(0x61); // "GIF89a"
  u16(width);
  u16(height);
  // 全局色表存在 | 色彩分辨率 8bit | 不做排序 | 色表大小
  u8(0x80 | 0x70 | (bits - 1));
  u8(0); // 背景色索引
  u8(0); // 像素宽高比

  // ---- 全局色表（补齐到 2 的幂）----
  ensure(tableSize * 3);
  for (let k = 0; k < tableSize; k++) {
    buf[n++] = k < size ? colors[k * 3] : 0;
    buf[n++] = k < size ? colors[k * 3 + 1] : 0;
    buf[n++] = k < size ? colors[k * 3 + 2] : 0;
  }

  // ---- NETSCAPE 循环扩展 ----
  u8(0x21); u8(0xff); u8(0x0b);
  const ns = 'NETSCAPE2.0';
  for (let i = 0; i < 11; i++) buf[n++] = ns.charCodeAt(i);
  u8(0x03); u8(0x01); u16(loop); u8(0x00);

  // ---- 逐帧 ----
  const tmp = new Uint8Array(width * height * 2 + 64);
  /** 差分帧临时缓冲区（按需扩容，复用） */
  let crop = new Uint8Array(0);
  // LZW 字典跨帧复用：只靠代际号作废旧条目，省下每帧 2MB 的分配
  const scratch = {
    dictCode: new Int32Array(4096 * 256),
    dictGen: new Int32Array(4096 * 256),
    gen: 1
  };
  for (let f = 0; f < indices.length; f++) {
    // 算出这一帧真正变了的矩形（第一帧永远是整幅）
    const changed = useDiff && f > 0 ? diffBox(indices[f - 1], indices[f], width, height) : null;
    let box = changed;
    if (useDiff && f > 0 && !changed) {
      // 和上一帧一模一样：写一个 1×1 的块保持画面不变，只留这帧的延时在走
      box = { x: 0, y: 0, w: 1, h: 1 };
    }
    const bx = box ? box.x : 0;
    const by = box ? box.y : 0;
    const bw = box ? box.w : width;
    const bh = box ? box.h : height;

    // 图形控制块：处置方式 1（保留上一帧），无透明色
    u8(0x21); u8(0xf9); u8(0x04);
    u8(0x04);
    const frameDelay = Array.isArray(delayCs) ? delayCs[f] : delayCs;
    u16(Math.max(2, Math.min(65535, Math.round(frameDelay || 8))));
    u8(0x00);
    u8(0x00);
    // 图像描述符：无局部色表；差分帧只覆盖变化的那一块
    u8(0x2c);
    u16(bx); u16(by);
    u16(bw); u16(bh);
    u8(0x00);
    // LZW 数据（按 255 字节一节打包）
    u8(minCodeSize);
    let clen;
    if (box) {
      // 把变化矩形里的索引摘出来，按矩形宽度重新压
      if (crop.length !== bw * bh) crop = new Uint8Array(bw * bh);
      for (let yy = 0; yy < bh; yy++) {
        const srcBase = (by + yy) * width + bx;
        const dstBase = yy * bw;
        for (let xx = 0; xx < bw; xx++) crop[dstBase + xx] = indices[f][srcBase + xx];
      }
      clen = lzwCompress(crop, minCodeSize, tmp, scratch);
    } else {
      clen = lzwCompress(indices[f], minCodeSize, tmp, scratch);
    }
    let off = 0;
    ensure(clen + Math.ceil(clen / 255) + 2);
    while (off < clen) {
      const chunk = Math.min(255, clen - off);
      buf[n++] = chunk;
      for (let i = 0; i < chunk; i++) buf[n++] = tmp[off + i];
      off += chunk;
    }
    buf[n++] = 0x00;
    if (onFrame) await onFrame(f + 1, indices.length);
  }

  u8(0x3b); // 结束符
  return buf.subarray(0, n);
}
