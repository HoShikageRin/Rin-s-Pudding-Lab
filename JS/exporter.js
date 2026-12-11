// ==========================================
// 截图 / 录制导出（JPG · MP4 · GIF）
// ==========================================
// 三个能力都从同一块 WebGPU 画布取像素，区别只在「怎么存」：
//   · JPG  —— 取一帧 → 合成到场景底色上 → toDataURL('image/jpeg') → 下载
//   · MP4  —— canvas.captureStream() + MediaRecorder（Edge / Chrome 原生支持 vp9 / avc1）
//   · GIF  —— 自己按固定帧率抓帧 → 调色板量化 → 自写 LZW 编码（见 gif.encode.js）
//
// 为什么 GIF 不用 MediaRecorder：浏览器一律不支持录 GIF（isTypeSupported('image/gif') === false），
// 只能自己抓帧重编码。
//
// 画布是透明的（底色由 CSS 提供），所以每一条路径都要先把底色垫上去，
// 否则导出的是 PNG 式透明底，JPG 还会变成黑底。
// ==========================================

import { buildPalette, buildLut, indexFrame, encodeGif } from './gif.encode.js';

/** 录制上限：防止用户忘了停，把内存吃光 */
const MAX_SECONDS = 20;
/** GIF 的帧数上限：每帧是一整张 RGB，超过这个数量内存就该扛不住了 */
const MAX_GIF_FRAMES = 130;

/** 把 Date 变成 `20261208-035920` 这种能直接当文件名的串 */
function stamp(d = new Date()) {
  const p = (v, n = 2) => String(v).padStart(n, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 触发浏览器下载（Blob 版：MP4 / GIF 都走这里） */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // 立刻 revoke 会让部分浏览器取消下载，挪到下一轮事件循环
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

/** 从 dataURL 下载（JPG 用，省一次 Blob 转换） */
function downloadDataUrl(dataUrl, filename) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1500);
}

/** 取当前浏览器真正支持的 MP4 编码；都不支持就退回 webm（至少还能出片） */
function pickMime() {
  const cands = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm'
  ];
  for (const t of cands) {
    try { if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t; } catch (e) { /* 忽略 */ }
  }
  return '';
}

export class JellyExporter {
  /**
   * @param {object} opts
   * @param {THREE.WebGPURenderer} opts.renderer
   * @param {string} [opts.bgColor] 场景底色（和 .canvasWrap 保持一致）
   * @param {string} [opts.filePrefix]
   * @param {(msg: string) => void} [opts.onStatus]
   */
  constructor(opts) {
    this.renderer = opts.renderer;
    this.bgColor = opts.bgColor || '#F8F3F5';
    this.filePrefix = opts.filePrefix || 'jelly-lab';
    this.onStatus = opts.onStatus || (() => {});
    /**
     * 抓帧前的「重画一帧」回调 —— 必填，不然抓到的是空白。
     *
     * 为什么：WebGPU 的画布只有在「本帧画完 → 提交 → 浏览器合成」那一小段时间里
     * 内容是可读的；动画循环走完一轮之后再去 drawImage，拿到的是一张已经被清空的画布
     * （实测：循环外抓＝纯底色，手动 render 之后立刻抓＝正常画面）。
     * 所以每条取像素的路径都要先调它把这一帧重新画出来。
     * MP4 例外（浏览器自己的合成器在抓，不用管），但调一次也无害。
     */
    this.beforeFrame = opts.beforeFrame || null;

    /**
     * 网页覆盖层的画笔：把「看得见、但不在这张 3D 画布里」的东西补进来。
     *
     * 为什么需要这一步：台词气泡是 DOM 元素，浮在 3D 画布**上方**；
     * 画布本身只有一个透明底 + 场景，所以直接抓画布永远抓不到气泡 ——
     * 用户看到的那句话，导出的图里一句话都没有（这就是「台词没进截屏」）。
     * 传一个 `(ctx, w, h) => void` 进来，我们在垫完底色、画完 3D 画面之后
     * 再调它一次，覆盖层就会像屏幕上那样出现在成品里。
     * 坐标换算由画笔自己按 `w / canvasWrap.width` 算，这样 JPG / GIF / MP4
     * 三种尺寸都能用同一支笔。
     */
    this.overlay = typeof opts.overlay === 'function' ? opts.overlay : null;

    this.state = 'idle';      // idle | recording | encoding
    this.mode = null;         // 'mp4' | 'gif'
    this.recorder = null;
    this.chunks = [];
    this.stream = null;
    this.stopTimer = 0;
    this.frameTimer = 0;
    this.gifFrames = [];
    this.gifSize = { w: 0, h: 0 };
    this.startedAt = 0;
    this.elapsed = 0;
    this.abort = false;
    this.maxSeconds = MAX_SECONDS;
  }

  /** 让画布重新画出当前这一帧（见 beforeFrame 的注释） */
  _repaint() {
    if (this.beforeFrame) {
      try { this.beforeFrame(); } catch (e) { /* 画不出来就让上层照常抓，后面会判定为空 */ }
    }
  }

  /**
   * 把网页覆盖层（台词气泡等）补画到已经装好 3D 画面的 2D 上下文上。
   *
   * GIF 那条路径也要调它：GIF 是逐帧 drawImage 画布再转索引色，
   * 如果只在结束时补一次，动画里那句台词会「整段都没有、最后一帧突然出现」。
   */
  _drawOverlay(ctx, w, h) {
    if (!this.overlay) return;
    try { this.overlay(ctx, w, h); } catch (e) { /* 覆盖层画不出来不该毁掉整张图 */ }
  }

  /** 画布实际像素尺寸（已含 devicePixelRatio 缩放） */
  _canvasSize() {
    const cv = this.renderer.domElement;
    return { w: cv.width, h: cv.height };
  }

  /**
   * 把当前画布合成到一块新画布：垫上场景底色。
   * @param {{scale?: number}} [opt]
   */
  _composite(opt = {}) {
    // 先让画布把这一帧画出来，否则拿到的是被清空后的空白
    this._repaint();
    const cv = this.renderer.domElement;
    const scale = opt.scale || 1;
    const w = Math.max(1, Math.round(cv.width * scale));
    const h = Math.max(1, Math.round(cv.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { alpha: false });
    g.fillStyle = this.bgColor;
    g.fillRect(0, 0, w, h);
    // imageSmoothingQuality 只在缩放时起作用（原尺寸导出不缩）
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cv, 0, 0, w, h);
    // 3D 画面画完之后叠上网页覆盖层（台词气泡），顺序不能反：
    // 气泡在屏幕上是盖在果冻上面的，先画它就会被 3D 画面糊掉。
    this._drawOverlay(g, w, h);
    return c;
  }

  // ---------------- 截图 ----------------

  /**
   * 存一张 JPG。
   * @param {number} [quality] 0..1
   * @returns {boolean} 是否成功发出下载
   */
  snapshotJpeg(quality = 0.94) {
    if (this.state !== 'idle') return false;
    let dataUrl;
    try {
      dataUrl = this._composite().toDataURL('image/jpeg', quality);
    } catch (e) {
      this.onStatus('error');
      return false;
    }
    if (!dataUrl || dataUrl === 'data:,') {
      this.onStatus('error');
      return false;
    }
    downloadDataUrl(dataUrl, `${this.filePrefix}-${stamp()}.jpg`);
    this.onStatus('shot-saved');
    return true;
  }

  // ---------------- MP4 ----------------

  /**
   * 开始录 MP4。
   * @param {{seconds?: number, fps?: number, bitrate?: number}} [opt]
   * @returns {boolean}
   */
  startMp4(opt = {}) {
    if (this.state !== 'idle') return false;
    const mime = pickMime();
    if (!mime) { this.onStatus('error-mr'); return false; }

    const cv = this.renderer.domElement;
    const fps = opt.fps || 30;
    try {
      if (this.overlay) {
        // ---- 有网页覆盖层（台词气泡）时，不能直接录 3D 画布 ----
        // captureStream 录的是画布自己的像素，DOM 永远进不去。
        // 所以中间加一块 2D 画板：每帧「补画 3D → 叠气泡」，再从这块画板录。
        this._mp4Sink = document.createElement('canvas');
        this._mp4Sink.width = cv.width;
        this._mp4Sink.height = cv.height;
        this._mp4Ctx = this._mp4Sink.getContext('2d', { alpha: false });
        this.stream = this._mp4Sink.captureStream(fps);
      } else {
        this.stream = cv.captureStream(fps);
      }
    } catch (e) {
      this._mp4Sink = null;
      this._mp4Ctx = null;
      this.onStatus('error-stream');
      return false;
    }

    this.chunks = [];
    const opts = { videoBitsPerSecond: opt.bitrate || 12_000_000 };
    if (mime) opts.mimeType = mime;
    try {
      this.recorder = new MediaRecorder(this.stream, opts);
    } catch (e) {
      this.stream.getTracks().forEach(tr => tr.stop());
      this.stream = null;
      this.onStatus('error-mr');
      return false;
    }

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size) this.chunks.push(ev.data);
    };
    this.recorder.onstop = () => {
      const type = (this.recorder && this.recorder.mimeType) || mime;
      const blob = new Blob(this.chunks, { type });
      const ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
      if (blob.size > 0) downloadBlob(blob, `${this.filePrefix}-${stamp()}.${ext}`);
      this.chunks = [];
      if (this.stream) {
        this.stream.getTracks().forEach(tr => tr.stop());
        this.stream = null;
      }
      const isWebm = ext !== 'mp4';
      this._reset();
      this.onStatus(isWebm ? 'saved-webm' : 'saved-mp4');
    };

    this.recorder.start(250);
    this.mode = 'mp4';
    this.state = 'recording';
    this.startedAt = performance.now();
    this.maxSeconds = Math.min(MAX_SECONDS, Math.max(1, opt.seconds || MAX_SECONDS));
    this.stopTimer = setTimeout(() => this.stop(), this.maxSeconds * 1000);

    // 有覆盖层时，用一条自己的定时器把合成帧推给录制流。
    // 用 setTimeout 而不是 rAF：录制要的是稳定帧率，动画循环偶尔掉帧不该连累视频。
    if (this._mp4Ctx) {
      this._mp4FrameMs = Math.max(1, Math.round(1000 / fps));
      const pump = () => {
        if (this.state !== 'recording' || this.mode !== 'mp4' || !this._mp4Ctx) return;
        this._pumpMp4Frame();
        this.frameTimer = setTimeout(pump, this._mp4FrameMs);
      };
      this.frameTimer = setTimeout(pump, this._mp4FrameMs);
    }

    this.onStatus('recording');
    return true;
  }

  /** 合成一帧推给 MP4 录制流（3D 画面 + 台词气泡） */
  _pumpMp4Frame() {
    const cv = this.renderer.domElement;
    const g = this._mp4Ctx;
    if (!g) return;
    const w = this._mp4Sink.width, h = this._mp4Sink.height;
    this._repaint();
    g.fillStyle = this.bgColor;
    g.fillRect(0, 0, w, h);
    g.drawImage(cv, 0, 0, w, h);
    this._drawOverlay(g, w, h);
  }

  // ---------------- GIF ----------------

  /**
   * 开始抓 GIF 帧。
   * @param {{seconds?: number, fps?: number, maxWidth?: number}} [opt]
   * @returns {boolean}
   */
  startGif(opt = {}) {
    if (this.state !== 'idle') return false;
    const src = this._canvasSize();
    const maxWidth = opt.maxWidth || 520;
    const scale = Math.min(1, maxWidth / src.w);
    this.gifSize = { w: Math.max(8, Math.round(src.w * scale)), h: Math.max(8, Math.round(src.h * scale)) };
    this.gifFrames = [];
    this.gifFps = opt.fps || 12;
    this.gifScale = scale;
    this.mode = 'gif';
    this.state = 'recording';
    this.startedAt = performance.now();
    this.maxSeconds = Math.min(MAX_SECONDS, Math.max(1, opt.seconds || 3));
    this.abort = false;

    // 用 2D 画布做中介：每帧只做一次 drawImage + getImageData
    this._gifScratch = document.createElement('canvas');
    this._gifScratch.width = this.gifSize.w;
    this._gifScratch.height = this.gifSize.h;
    this._gifCtx = this._gifScratch.getContext('2d', { alpha: false, willReadFrequently: true });
    this._gifCtx.fillStyle = this.bgColor;

    const interval = 1000 / this.gifFps;
    const maxFrames = MAX_GIF_FRAMES;
    const tick = () => {
      if (this.state !== 'recording' || this.mode !== 'gif') return;
      this._grabGifFrame();
      const now = performance.now();
      this.elapsed = (now - this.startedAt) / 1000;
      // 时长到了、或者帧数到顶（长时长 + 高帧率的组合），都收工
      if (this.elapsed >= this.maxSeconds || this.gifFrames.length >= maxFrames) { this.stop(); return; }
      const next = Math.max(0, interval - (performance.now() - now));
      this.frameTimer = setTimeout(tick, next);
    };
    // 先等一帧，确保画布已经画好
    this.frameTimer = setTimeout(tick, 60);
    this.stopTimer = setTimeout(() => this.stop(), this.maxSeconds * 1000 + 200);
    this.onStatus('recording');
    return true;
  }

  /** 抓一帧进 GIF 缓冲 */
  _grabGifFrame() {
    // 先把这一帧重新画出来，否则抓到的是被清空后的空白（见 beforeFrame 注释）
    this._repaint();
    const cv = this.renderer.domElement;
    const { w, h } = this.gifSize;
    try {
      this._gifCtx.fillStyle = this.bgColor;
      this._gifCtx.fillRect(0, 0, w, h);
      this._gifCtx.drawImage(cv, 0, 0, w, h);
      // 空帧判定要在这里做：一旦先把台词气泡画上去，
      // 「3D 画面其实没渲出来、只剩白底 + 一个气泡」的帧就会被气泡里的字骗过去，
      // 最后导出一段只有气泡在动的废片。
      // 判定整幅只有底色一种颜色，就说明这一帧没画出来，整段作废 ——
      // 导出一个纯色 GIF 比报错更让人困惑。
      {
        const probe = this._gifCtx.getImageData(0, 0, w, h).data;
        const base = probe[0], base1 = probe[1], base2 = probe[2];
        let blank = true;
        for (let i = 4; i < probe.length; i += 4 * 13) {
          if (Math.abs(probe[i] - base) > 6 || Math.abs(probe[i + 1] - base1) > 6 || Math.abs(probe[i + 2] - base2) > 6) {
            blank = false;
            break;
          }
        }
        if (blank) {
          this.abort = true;
          this.stop();
          return;
        }
      }
      // 覆盖层要绘进 GIF，且必须在取像素之前：
      // 这句台词会跟着视频一起动（每句停留几秒，正好对应气泡在屏幕上的样子）
      this._drawOverlay(this._gifCtx, w, h);
      const img = this._gifCtx.getImageData(0, 0, w, h);
      const data = img.data;
      this.gifFrames.push(data);
    } catch (e) {
      this.abort = true;
      this.stop();
    }
  }

  // ---------------- 停止 / 取消 ----------------

  /** 停止当前录制（MP4 会落地成文件，GIF 会转入编码） */
  stop() {
    if (this.state !== 'recording') return;
    clearTimeout(this.stopTimer);
    clearTimeout(this.frameTimer);
    this.stopTimer = 0;
    this.frameTimer = 0;
    this.elapsed = (performance.now() - this.startedAt) / 1000;

    if (this.mode === 'mp4') {
      const rec = this.recorder;
      this.recorder = null;
      this.state = 'encoding';   // onstop 里会复位成 idle
      this.onStatus('stopping');
      try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { this._reset(); }
      return;
    }

    const frames = this.gifFrames;
    if (this.abort || !frames.length) {
      this.gifFrames = [];
      this._reset();
      this.onStatus('error-empty');
      return;
    }
    this.state = 'encoding';
    this.onStatus('encoding');
    this._buildGif(frames).catch(() => {
      this.gifFrames = [];
      this._reset();
      this.onStatus('error-encode');
    });
  }

  /** 取消当前录制，丢弃结果 */
  cancel() {
    if (this.state === 'idle') return;
    clearTimeout(this.stopTimer);
    clearTimeout(this.frameTimer);
    this.stopTimer = 0;
    this.frameTimer = 0;
    const rec = this.recorder;
    this.recorder = null;
    this.chunks = [];
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      try { if (rec.state !== 'inactive') rec.stop(); } catch (e) { /* 忽略 */ }
    }
    if (this.stream) {
      this.stream.getTracks().forEach(tr => tr.stop());
      this.stream = null;
    }
    this.gifFrames = [];
    this._reset();
    this.onStatus('cancelled');
  }

  _reset() {
    this.state = 'idle';
    this.mode = null;
    this._gifScratch = null;
    this._gifCtx = null;
    // MP4 用的那块中转画板也要放掉：留着它等于一直占着一整幅 RGBA
    this._mp4Sink = null;
    this._mp4Ctx = null;
  }

  /** 当前进度（秒），供 UI 显示 */
  progress() {
    if (this.state === 'idle') return 0;
    if (this.state === 'encoding') return this.maxSeconds;
    return (performance.now() - this.startedAt) / 1000;
  }

  // ---------------- GIF 编码 ----------------

  async _buildGif(frames) {
    const { w, h } = this.gifSize;
    const t0 = performance.now();

    // 调色板取 8 帧均匀采样，够代表整段颜色分布，又不用扫全部帧
    const sampleN = Math.min(frames.length, 8);
    const samples = [];
    for (let i = 0; i < sampleN; i++) {
      samples.push(frames[Math.floor(i * (frames.length - 1) / Math.max(1, sampleN - 1))]);
    }
    const { colors, size } = buildPalette(samples, 255);
    const lut = buildLut(colors, size);

    const indices = [];
    const yieldNow = () => new Promise(r => setTimeout(r, 0));
    for (let i = 0; i < frames.length; i++) {
      indices.push(indexFrame(frames[i], w, h, lut, false));
      this.onStatus('encoding', i + 1, frames.length * 2);
      await yieldNow();
    }

    // 12 fps → 每帧 8.33/100 秒，GIF 只认 1/100 秒整数
    const delayCs = Math.max(2, Math.round(100 / (this.gifFps || 12)));
    const total = frames.length;
    const bytes = await encodeGif({
      width: w,
      height: h,
      colors,
      size,
      indices,
      delayCs,
      loop: 0,
      onFrame: async (done) => {
        this.onStatus('encoding', total + done, total * 2);
        await yieldNow();
      }
    });

    const blob = new Blob([bytes], { type: 'image/gif' });
    downloadBlob(blob, `${this.filePrefix}-${stamp()}.gif`);
    const seconds = (performance.now() - t0) / 1000;
    this.gifFrames = [];
    this._reset();
    this.onStatus('saved-gif', Math.round(seconds * 10) / 10);
  }
}
