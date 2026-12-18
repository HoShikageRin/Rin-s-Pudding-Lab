// Recording controls live outside the captured canvas, so countdown and preview
// never appear in the exported frames.
export class RecordingUI {
  constructor({ exporter, t, getSeconds, prepareAudio, onStatus, onStarted, onChange }) {
    Object.assign(this, { exporter, t, getSeconds, prepareAudio, onStatus, onStarted, onChange });
    this._startId = 0;
    this.pending = false;
    this.timer = 0;
    this.lastMode = 'mp4';
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'record-preview';
    this.dialog.setAttribute('aria-labelledby', 'recordPreviewTitle');
    this.dialog.innerHTML = `<h2 id="recordPreviewTitle"></h2><p class="record-preview-hint"></p>
      <video controls playsinline hidden></video><img hidden alt="">
      <div class="record-preview-actions"><button type="button" class="jelly-btn" data-action="download"></button>
      <button type="button" class="mini-btn" data-action="retry"></button>
      <button type="button" class="mini-btn" data-action="close"></button></div>`;
    document.body.append(this.dialog);
    this.countdown = document.createElement('div');
    this.countdown.className = 'record-countdown';
    this.countdown.hidden = true;
    this.countdown.innerHTML = '<span role="status" aria-live="polite"></span><button type="button" class="mini-btn"></button>';
    document.querySelector('.canvasWrap').append(this.countdown);
    this.countdown.querySelector('button').onclick = () => this.cancelCountdown();
    this.dialog.querySelector('[data-action="download"]').onclick = () => exporter.downloadResult();
    this.dialog.querySelector('[data-action="retry"]').onclick = () => {
      const mode = exporter.result?.mode || this.lastMode;
      this.closePreview();
      this.start(mode);
    };
    this.dialog.querySelector('[data-action="close"]').onclick = () => this.closePreview();
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.closePreview(); });
    window.addEventListener('pagehide', () => { this.cancelCountdown(false); this.clearMedia(); exporter.cancel(); });
    this.sync();
  }

  async start(mode, { audioReady } = {}) {
    if (this.pending || this.exporter.state !== 'idle') return;
    const startId = ++this._startId;
    this.lastMode = mode;
    const seconds = this.getSeconds();
    const audio = mode === 'mp4' && Boolean(document.getElementById('toggleRecAudio')?.checked);
    const delay = Math.max(0, Math.min(10, Number(document.getElementById('sliderRecCountdown').value) || 0));
    this.pending = true;
    this.onChange();
    if (audio) {
      try {
        // Call in the record button's user gesture, before the countdown timer.
        const ready = audioReady === undefined ? this.prepareAudio?.() : audioReady;
        if (!ready || await ready === false) throw new Error('Audio unavailable');
      } catch {
        if (startId !== this._startId) return;
        this.cancelCountdown(false);
        this.onStatus('error-audio'); this.onChange();
        return;
      }
      if (startId !== this._startId) return;
    }
    const begin = () => {
      if (startId !== this._startId) return;
      this.pending = false;
      this.countdown.hidden = true;
      clearTimeout(this.timer);
      const success = mode === 'gif'
        ? this.exporter.startGif({ seconds, fps: 12 })
        : this.exporter.startMp4({ seconds, fps: 30, audio });
      if (success) this.onStarted(seconds);
      this.onChange();
    };
    if (!delay) { begin(); return; }
    this.deadline = performance.now() + delay * 1000;
    this.countdown.hidden = false;
    const tick = () => {
      if (!this.pending) return;
      this.remaining = Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000));
      if (!this.remaining) { begin(); return; }
      this.onStatus('cap_counting', this.remaining);
      this.sync();
      this.timer = setTimeout(tick, 100);
    };
    tick();
    this.onChange();
  }

  cancelCountdown(notify = true) {
    this._startId++;
    clearTimeout(this.timer);
    this.timer = 0;
    this.pending = false;
    this.countdown.hidden = true;
    if (notify) { this.onStatus('cancelled'); this.onChange(); }
  }

  clearMedia() {
    const video = this.dialog.querySelector('video');
    video.pause(); video.removeAttribute('src'); video.load();
    this.dialog.querySelector('img').removeAttribute('src');
    this.previewUrl = null;
  }

  closePreview() {
    this.clearMedia();
    if (this.dialog.open) this.dialog.close();
    this.exporter.discardResult();
    this.onChange();
  }

  sync() {
    const t = this.t;
    document.getElementById('valRecCountdown').textContent = +document.getElementById('sliderRecCountdown').value === 0
      ? t('cap_countdown_off') : document.getElementById('sliderRecCountdown').value + 's';
    this.countdown.querySelector('span').textContent = t('cap_counting') + ' ' + (this.remaining || '');
    this.countdown.querySelector('button').textContent = t('cap_countdown_cancel');
    this.dialog.querySelector('h2').textContent = t('cap_preview_title');
    this.dialog.querySelector('p').textContent = t('cap_preview_hint');
    for (const action of ['download', 'retry', 'close']) this.dialog.querySelector(`[data-action="${action}"]`).textContent = t('cap_preview_' + action);
    this.dialog.querySelector('img').alt = t('cap_preview_title');
    const result = this.exporter.result;
    if (this.exporter.state === 'preview' && result) {
      if (this.previewUrl !== result.url) {
        this.clearMedia();
        this.previewUrl = result.url;
        const video = this.dialog.querySelector('video'), img = this.dialog.querySelector('img');
        const gif = result.mode === 'gif';
        video.hidden = gif; img.hidden = !gif;
        if (gif) img.src = result.url;
        else { video.src = result.url; video.load(); }
      }
      if (!this.dialog.open) this.dialog.showModal();
    } else if (this.dialog.open) {
      this.clearMedia(); this.dialog.close();
    }
  }
}
