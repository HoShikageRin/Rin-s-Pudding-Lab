/**
 * 果冻音效引擎（纯 WebAudio 合成，不需要任何音频文件）
 *
 * 三个独立声道，各自可开关 + 各自音量：
 *   · slap   —— 果冻拍击声（噪声气流 + 低频「肉感」体腔 + 轻微滴答）
 *   · voice  —— 角色声线（中性 / 无性别，双振荡器 + 共振峰 + 颤音 + 气声）
 *   · idle   —— 待机音（无操作一段时间后偶尔一声轻哼 / 吐气）
 *
 * 角色声的情绪参数来自 `voice.profiles.js`（音调 / 语速 / 颤音 / 气声 / 音量
 * + 吸气、抽泣、笑尾、哈欠、叹气、渐弱、沙哑、卡顿、飘忽、低语等副语言效果）。
 */

import { VOICE_PROFILES, VOICE_DEFAULTS, HUMMED_TUNES } from './voice.profiles.js';

// Speech-like gestures only: continuous, irregular glides, never notes or tunes.
// Each mood has five different articulations (duration, mouth shape, air and pulses).
const IDLE_EMOTIONS = {
  basic: [
    { id: 'sleepy-mumble', dur: 0.65, fm: 530, air: 0.5, voiced: 0.62, bend: -0.19, attack: 0.22, pulses: 2, gain: .78 },
    { id: 'soft-question', dur: 0.34, fm: 950, air: 0.25, voiced: 0.75, bend: 0.25, attack: 0.12, pulses: 1, gain: .78 },
    { id: 'soft-hum', dur: 0.48, fm: 470, air: 0.22, voiced: 0.8, bend: -0.10, attack: 0.19, pulses: 1, hum: true },
    { id: 'quiet-exhale', dur: 0.64, fm: 750, air: 1, voiced: 0.08, bend: -0.18, attack: 0.24, pulses: 1 },
    { id: 'curious-murmur', dur: 0.32, fm: 840, air: 0.3, voiced: 0.85, bend: 0.19, attack: 0.12, pulses: 1 },
  ],
  happy: [
    { id: 'joyful-squeal', dur: 0.36, fm: 1500, air: 0.32, voiced: 0.82, bend: 0.42, attack: 0.12, pulses: 1, gain: .78 },
    { id: 'bubbly-chuckle', dur: 0.56, fm: 1150, air: 0.55, voiced: 0.7, bend: -0.12, attack: 0.12, pulses: 4, gain: .78 },
    { id: 'bright-chuckle', dur: 0.43, fm: 1120, air: 0.48, voiced: 0.9, bend: -0.13, attack: 0.08, pulses: 3 },
    { id: 'pleased-squeak', dur: 0.25, fm: 1380, air: 0.2, voiced: 1, bend: 0.31, attack: 0.08, pulses: 1 },
    { id: 'smiling-exhale', dur: 0.52, fm: 970, air: 0.9, voiced: 0.32, bend: -0.14, attack: 0.16, pulses: 1 },
  ],
  fun: [
    { id: 'cheeky-squeal', dur: 0.3, fm: 1380, air: 0.45, voiced: 0.75, bend: 0.34, attack: 0.1, pulses: 2, gain: .78 },
    { id: 'wobbly-mutter', dur: 0.48, fm: 680, air: 0.6, voiced: 0.65, bend: -0.18, attack: 0.13, pulses: 3, gain: .78 },
    { id: 'playful-snicker', dur: 0.38, fm: 1240, air: 0.55, voiced: 0.72, bend: 0.15, attack: 0.07, pulses: 3 },
    { id: 'raspberry-puff', dur: 0.29, fm: 620, air: 0.85, voiced: 0.5, bend: -0.23, attack: 0.05, pulses: 5 },
    { id: 'impish-yelp', dur: 0.23, fm: 1510, air: 0.22, voiced: 1, bend: -0.3, attack: 0.06, pulses: 1 },
  ],
  love: [
    { id: 'tiny-coo', dur: 0.45, fm: 650, air: 0.4, voiced: 0.65, bend: 0.16, attack: 0.2, pulses: 1, gain: .78 },
    { id: 'shy-squeak', dur: 0.28, fm: 1240, air: 0.35, voiced: 0.72, bend: 0.27, attack: 0.12, pulses: 1, gain: .78 },
    { id: 'bashful-murmur', dur: 0.53, fm: 540, air: 0.5, voiced: 0.7, bend: 0.08, attack: 0.23, pulses: 1, hum: true },
    { id: 'tender-sigh', dur: 0.73, fm: 810, air: 1, voiced: 0.24, bend: -0.22, attack: 0.26, pulses: 1 },
    { id: 'shy-giggle', dur: 0.36, fm: 1090, air: 0.65, voiced: 0.63, bend: -0.09, attack: 0.10, pulses: 2 },
  ],
  sad: [
    { id: 'trembling-cry', dur: 0.72, fm: 770, air: 0.7, voiced: 0.67, bend: -0.24, attack: 0.2, pulses: 3, gain: .78 },
    { id: 'small-whine', dur: 0.56, fm: 620, air: 0.5, voiced: 0.73, bend: -0.3, attack: 0.2, pulses: 1, gain: .78 },
    { id: 'weary-sigh', dur: 0.79, fm: 690, air: 1, voiced: 0.28, bend: -0.27, attack: 0.22, pulses: 1 },
    { id: 'small-sob', dur: 0.57, fm: 870, air: 0.65, voiced: 0.7, bend: -0.16, attack: 0.13, pulses: 3 },
    { id: 'wavering-whimper', dur: 0.61, fm: 570, air: 0.35, voiced: 0.9, bend: -0.12, attack: 0.24, pulses: 1 },
  ],
  angry: [
    { id: 'protesting-yelp', dur: 0.3, fm: 1130, air: 0.65, voiced: 0.78, bend: -0.28, attack: 0.1, pulses: 2, gain: .78 },
    { id: 'pouty-grunt', dur: 0.41, fm: 510, air: 0.5, voiced: 0.85, bend: -0.2, attack: 0.12, pulses: 2, gain: .78 },
    { id: 'sharp-huff', dur: 0.22, fm: 1050, air: 1, voiced: 0.32, bend: -0.24, attack: 0.05, pulses: 1 },
    { id: 'low-grumble', dur: 0.55, fm: 430, air: 0.4, voiced: 1, bend: -0.15, attack: 0.10, pulses: 1 },
    { id: 'impatient-snort', dur: 0.34, fm: 790, air: 0.85, voiced: 0.53, bend: 0.12, attack: 0.05, pulses: 2 },
  ],
  shock: [
    { id: 'tiny-scream', dur: 0.42, fm: 1650, air: 0.55, voiced: 0.85, bend: 0.45, attack: 0.12, pulses: 1, gain: .78 },
    { id: 'quivering-squeal', dur: 0.51, fm: 1400, air: 0.55, voiced: 0.78, bend: 0.28, attack: 0.15, pulses: 3, gain: .78 },
    { id: 'quick-gasp', dur: 0.26, fm: 1710, air: 1, voiced: 0.22, bend: 0.33, attack: 0.13, pulses: 1 },
    { id: 'startled-yip', dur: 0.19, fm: 1470, air: 0.35, voiced: 1, bend: -0.32, attack: 0.04, pulses: 1 },
    { id: 'shaky-inhale', dur: 0.47, fm: 1260, air: 0.9, voiced: 0.48, bend: 0.21, attack: 0.23, pulses: 3 },
  ],
};

export class PuddingAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.ch = { slap: null, voice: null, idle: null, ambient: null, window: null, cute: null };
    this.enabled = { master: true, slap: true, voice: true, idle: true, ambient: true, window: true, cute: true };
    this.volume = { slap: 0.8, voice: 0.75, idle: 0.8, ambient: 0.6, window: 0.7, cute: 0.7 };
    this.pitch = 1.0;              // 角色音音调总倍率（用户滑块）
    this.voiceDelay = 0.12;        // 角色声相对拍击声的延后（秒）
    this.noiseBuf = null;
    this.lastSlap = 0;
    this.lastVoice = 0;
    this.idleTimer = 6 + Math.random() * 8;
    this.idleRate = 0.5;           // 待机音频率（0 = 不出声，1 = 很勤快），UI 会覆盖
    this.lastIdleEmotion = null;   // 最近一次待机发声 / 试听结果（不包含角色声道）
    this.ready = false;
    this.profile = Object.assign({}, VOICE_DEFAULTS.basic);
    // 正在播放的角色声（用于「同一句话里表情变了就实时调整」）
    this._live = null;
  }

  /** 首次用户手势时才建 AudioContext（浏览器自动播放限制） */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled.master ? 1 : 0;
    this.master.connect(this.ctx.destination);
    for (const k of ['slap', 'voice', 'idle', 'ambient', 'window', 'cute']) {
      const g = this.ctx.createGain();
      g.gain.value = this.enabled[k] ? this.volume[k] : 0;
      g.connect(this.master);
      this.ch[k] = g;
    }
    const len = Math.floor(this.ctx.sampleRate * 0.35);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    this.ready = true;
    return true;
  }

  /**
   * Capture the application mix after channel volume and master mute.
   * Call ensure() and await ctx.resume() from the record button before countdown.
   * Each take owns one branch; release never disconnects the speaker output.
   */
  createRecordingStream() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.master
      || typeof this.ctx.createMediaStreamDestination !== 'function') {
      throw new Error('Application audio is not ready for recording');
    }
    const master = this.master;
    const destination = this.ctx.createMediaStreamDestination();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      try { master.disconnect(destination); } catch (e) { /* Already disconnected. */ }
      for (const track of destination.stream.getTracks()) {
        try { track.stop(); } catch (e) { /* Release any remaining tracks. */ }
      }
    };
    try {
      master.connect(destination);
      if (!destination.stream.getAudioTracks().some(track => track.readyState === 'live')) {
        throw new Error('Application audio capture has no live track');
      }
    } catch (e) {
      release();
      throw e;
    }
    return { stream: destination.stream, release };
  }

  setEnabled(key, on) {
    if (key === 'master') this.enabled.master = Boolean(on);
    else if (this.enabled[key] !== undefined) this.enabled[key] = Boolean(on);
    if (!this.ctx) return;
    if (key === 'master') {
      this.master.gain.value = on ? 1 : 0;
    } else if (this.ch[key]) {
      this.ch[key].gain.value = this.enabled[key] ? this.volume[key] : 0;
    }
  }

  setVolume(key, v) {
    const val = Math.max(0, Math.min(1, v));
    if (this.volume[key] === undefined) return;
    this.volume[key] = val;
    if (this.ctx && this.ch[key] && this.enabled[key]) {
      this.ch[key].gain.setTargetAtTime(val, this.ctx.currentTime, 0.05);
    }
  }

  setPitch(p) {
    // 允许 ±100% 以上：0.05x ~ 3.0x（极端值会被限幅，避免炸耳）
    this.pitch = Math.max(0.05, Math.min(3.0, p));
  }

  setVoiceDelay(sec) {
    this.voiceDelay = Math.max(0, Math.min(0.8, sec));
  }

  _can(ch) {
    if ((ch === 'voice' || ch === 'idle' || ch === 'slap' || ch === 'cute') && this.jellyVisible && !this.jellyVisible()) return false;
    return this.ctx && this.enabled.master && this.enabled[ch];
  }

  /* =========================================================
   * 情绪参数
   * ========================================================= */

  /** presetId → 该表情的声学参数 */
  static profileFor(presetId, cat) {
    const p = VOICE_PROFILES[presetId];
    if (p) return Object.assign({ extra: null }, p);
    const base = VOICE_DEFAULTS[cat] || VOICE_DEFAULTS.basic;
    return Object.assign({ extra: null }, base);
  }

  /** 拍击/角色声共同的「这一下」的时间基准 */
  now() { return this.ctx ? this.ctx.currentTime : 0; }

  /** 设置「当前的说话情绪」；如果手上正有一段角色声在响，实时调整它 */
  setProfile(profile) {
    if (!profile) return;
    this.profile = Object.assign({ pitch: 0, rate: 1, tremolo: 0, breath: 1, volume: 1, extra: null }, profile);
    this._retuneLive();
  }

  _retuneLive() {
    const live = this._live;
    if (!live || !this.ctx) return;
    if (this.ctx.currentTime > live.endAt) { this._live = null; return; }
    const t = this.ctx.currentTime;
    const p = this.profile;
    // 音调：直接改振荡器的频率（保留当前音高的偏移比例）
    const k = Math.pow(1.16, p.pitch) / Math.pow(1.16, live.pitchAtStart || 0);
    const ratio = Math.max(0.5, Math.min(2.2, k));
    for (const osc of live.oscs) {
      const f = osc.frequency.value * ratio;
      osc.frequency.setTargetAtTime(f, t, 0.04);
    }
    // 颤音：改 LFO 的深度
    const tremAmp = live.base * (0.004 + 0.013 * (p.tremolo || 0));
    for (const lg of live.lfoGains) lg.gain.setTargetAtTime(tremAmp, t, 0.05);
    // 音量：改这条音的包络末级
    const vol = Math.max(0, Math.min(2, (p.volume == null ? 1 : p.volume)));
    if (live.gainNode) live.gainNode.gain.setTargetAtTime(vol, t, 0.05);
    live.pitchAtStart = p.pitch;
  }

  /**
   * 甜软的入场提示：轻轻「啵」一下，接三颗渐高的糖果音。
   * 只在已由用户激活的音频环境播放；首次打开页面不解锁、不积压声音。
   * 走现有音效声道，所以总静音、音效开关/音量和录制混音都会生效。
   */
  playAppearance(intensity = 0.65) {
    if (!this.ready || this.ctx?.state !== 'running' || !this._can('slap')) return false;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.008;
    if (t - (this._lastAppearanceAt ?? -Infinity) < 0.35) return false;
    this._lastAppearanceAt = t;
    const amount = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.65;
    const level = 0.55 + amount * 0.45;
    const mix = ctx.createGain();
    mix.gain.value = level;
    // Round off the tiny triangle overtones rather than making bright clicks.
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2400;
    tone.Q.value = 0.55;
    mix.connect(tone).connect(this.ch.slap);
    const nodes = [mix, tone];
    const oscillators = [];
    const note = (frequency, start, duration, peak, type = 'sine', from = frequency) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(frequency, start + duration * 0.38);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(env).connect(mix);
      nodes.push(osc, env);
      oscillators.push(osc);
      osc.start(start);
      osc.stop(start + duration + 0.025);
      return osc;
    };
    note(260, t, 0.18, 0.15, 'sine', 440);
    // C–E–G: soft, short and ascending, with a faint music-box overtone.
    for (const [i, frequency] of [523.25, 659.25, 783.99].entries()) {
      const start = t + 0.055 + i * 0.095;
      note(frequency, start, 0.30, 0.085 - i * 0.009, 'sine', frequency * 0.97);
      note(frequency * 2, start + 0.008, 0.20, 0.012, 'triangle');
    }
    // Release the whole temporary branch after the last source finishes.
    // Each callback counts down so even unusual audio timing stays safe.
    let remaining = oscillators.length;
    for (const osc of oscillators) osc.onended = () => {
      if (--remaining === 0) for (const node of nodes) node.disconnect();
    };
    return true;
  }

  /** A soft suction release followed by a tiny mold click; no character voice. */
  playDemold(intensity = 0.65) {
    if (!this.ready || this.ctx?.state !== 'running' || !this._can('slap')) return false;
    const ctx = this.ctx, t = ctx.currentTime + 0.008;
    if (t - (this._lastDemoldAt ?? -Infinity) < 0.35) return false;
    this._lastDemoldAt = t;
    const amount = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.65;
    const mix = ctx.createGain();
    mix.gain.value = 0.5 + amount * 0.4;
    mix.connect(this.ch.slap);
    const nodes = [mix], sources = [];
    const pop = ctx.createOscillator();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(330, t);
    pop.frequency.exponentialRampToValueAtTime(130, t + 0.11);
    pop.frequency.exponentialRampToValueAtTime(210, t + 0.18);
    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.0001, t);
    popGain.gain.linearRampToValueAtTime(0.17, t + 0.025);
    popGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    pop.connect(popGain).connect(mix);
    nodes.push(pop, popGain); sources.push(pop);
    pop.start(t); pop.stop(t + 0.24);
    if (this.noiseBuf) {
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass'; filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(500, t + 0.18);
      const airGain = ctx.createGain();
      airGain.gain.setValueAtTime(0.0001, t);
      airGain.gain.linearRampToValueAtTime(0.09, t + 0.045);
      airGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
      air.connect(filter).connect(airGain).connect(mix);
      nodes.push(air, filter, airGain); sources.push(air);
      air.start(t); air.stop(t + 0.22);
    }
    const click = ctx.createOscillator();
    click.type = 'sine'; click.frequency.value = 940;
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.0001, t + 0.09);
    clickGain.gain.linearRampToValueAtTime(0.028, t + 0.094);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    click.connect(clickGain).connect(mix);
    nodes.push(click, clickGain); sources.push(click);
    click.start(t + 0.09); click.stop(t + 0.19);
    let remaining = sources.length;
    for (const source of sources) source.onended = () => {
      if (--remaining === 0) for (const node of nodes) node.disconnect();
    };
    return true;
  }

  /** 门口两音门铃与木门轻响走环境声道，不属于果冻角色声音。 */
  playDoorbell() {
    if (!this.ensure() || this.ctx.state !== 'running' || !this._can('ambient')) return false;
    const ctx = this.ctx, t = ctx.currentTime + 0.01;
    for (const [delay, frequency] of [[0, 1046.5], [0.24, 783.99]]) {
      for (const [ratio, level] of [[1, 0.16], [2.01, 0.028]]) {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'sine'; osc.frequency.value = frequency * ratio;
        const at = t + delay;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(level, at + 0.007);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.75);
        osc.connect(gain).connect(this.ch.ambient);
        osc.start(at); osc.stop(at + 0.8);
        osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      }
    }
    return true;
  }

  playDoor(opening = true) {
    if (!this.ensure() || this.ctx.state !== 'running' || !this._can('ambient')) return false;
    const ctx = this.ctx, t = ctx.currentTime + 0.01;
    const dest = this.ch.ambient;
    const nodes = [], sources = [];
    const rnd = (a, b) => a + Math.random() * (b - a);

    // 门把 / 门舌的金属轻响：短促的带通噪声 + 一点三角波「嗒」
    const latch = (start, level) => {
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.playbackRate.value = rnd(1.2, 1.6);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = rnd(1900, 2500); bp.Q.value = 2.2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t + start);
        g.gain.linearRampToValueAtTime(level, t + start + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.06);
        src.connect(bp).connect(g).connect(dest);
        src.start(t + start); src.stop(t + start + 0.09);
        nodes.push(src, bp, g); sources.push(src);
      }
      const osc = ctx.createOscillator(), g2 = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(rnd(1350, 1650), t + start);
      osc.frequency.exponentialRampToValueAtTime(820, t + start + 0.05);
      g2.gain.setValueAtTime(0.0001, t + start);
      g2.gain.linearRampToValueAtTime(level * 0.55, t + start + 0.004);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.085);
      osc.connect(g2).connect(dest);
      osc.start(t + start); osc.stop(t + start + 0.1);
      nodes.push(osc, g2); sources.push(osc);
    };

    // 铰链的「吱呀」声：锯齿波带着滑音穿过窄带通，做成一节一节起落的涩响。
    // 两路略微错开频率，叠出老木门合页的摩擦质感；开门往上扬，关门往下落。
    const creak = (start, dur, base, peak) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const pts = new Float32Array(18);
      for (let i = 0; i < pts.length; i++) {
        const k = i / (pts.length - 1);
        pts[i] = base * (opening ? (0.82 + 0.42 * k) : (1.18 - 0.34 * k)) * (1 + 0.045 * Math.sin(k * 34));
      }
      osc.frequency.setValueCurveAtTime(pts, t + start, dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = base * 2.7; bp.Q.value = 6.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.linearRampToValueAtTime(peak, t + start + dur * 0.2);
      g.gain.linearRampToValueAtTime(peak * 0.45, t + start + dur * 0.42);
      g.gain.linearRampToValueAtTime(peak * 0.9, t + start + dur * 0.62);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      osc.connect(bp).connect(g).connect(dest);
      osc.start(t + start); osc.stop(t + start + dur + 0.02);
      nodes.push(osc, bp, g); sources.push(osc);
    };

    // 门扇划过空气的轻「呼」声：低通噪声，很轻，只用来垫出动作
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const dur = opening ? 0.5 : 0.36;
      lp.frequency.setValueAtTime(opening ? 620 : 480, t + 0.04);
      lp.frequency.exponentialRampToValueAtTime(opening ? 220 : 150, t + 0.04 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + 0.04);
      g.gain.linearRampToValueAtTime(0.028, t + 0.04 + dur * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04 + dur);
      src.connect(lp).connect(g).connect(dest);
      src.start(t + 0.04); src.stop(t + 0.04 + dur + 0.02);
      nodes.push(src, lp, g); sources.push(src);
    }

    if (opening) {
      latch(0, 0.05);
      creak(0.07, 0.66, 300, 0.065);
      creak(0.12, 0.58, 318, 0.028);
    } else {
      creak(0.02, 0.4, 355, 0.055);
      creak(0.06, 0.34, 372, 0.024);
    }

    let remaining = sources.length;
    for (const source of sources) source.onended = () => {
      if (--remaining === 0) for (const node of nodes) node.disconnect();
    };
    return true;
  }

  /** 门扇靠上门框那一下：低沉的「咚」+ 门舌落位「嗒」，在门真正合上时调用 */
  playDoorImpact() {
    if (!this.ensure() || this.ctx.state !== 'running' || !this._can('ambient')) return false;
    const ctx = this.ctx, t = ctx.currentTime + 0.005, dest = this.ch.ambient;
    const nodes = [], sources = [];

    const thump = ctx.createOscillator(), g = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(118, t);
    thump.frequency.exponentialRampToValueAtTime(52, t + 0.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.15, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    thump.connect(g).connect(dest);
    thump.start(t); thump.stop(t + 0.32);
    nodes.push(thump, g); sources.push(thump);

    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.playbackRate.value = 0.7;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 460;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.linearRampToValueAtTime(0.085, t + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      src.connect(lp).connect(ng).connect(dest);
      src.start(t); src.stop(t + 0.16);
      nodes.push(src, lp, ng); sources.push(src);
    }

    // 门舌落位的轻响
    const click = ctx.createOscillator(), cg = ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1450, t + 0.035);
    click.frequency.exponentialRampToValueAtTime(880, t + 0.085);
    cg.gain.setValueAtTime(0.0001, t + 0.035);
    cg.gain.linearRampToValueAtTime(0.03, t + 0.04);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    click.connect(cg).connect(dest);
    click.start(t + 0.035); click.stop(t + 0.14);
    nodes.push(click, cg); sources.push(click);

    let remaining = sources.length;
    for (const source of sources) source.onended = () => {
      if (--remaining === 0) for (const node of nodes) node.disconnect();
    };
    return true;
  }

  /* =========================================================
   * 道具落地声（硬物轻碰）
   *
   * 和果冻拍击声完全不同：没有低频体腔（那是软体才有的共鸣），
   * 只有很短的高频敲击 + 一点点瓷/木回响，像糖果或饼干掉在盘子上。
   * ========================================================= */
  playPropLand(intensity = 0.3) {
    if (!this.ensure()) return;
    const now = performance.now();
    if (now - (this.lastPropLand || 0) < 110) return;   // 全局节流，避免一窝道具乱响
    this.lastPropLand = now;

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const I = Math.max(0.05, Math.min(1, intensity));
    const rnd = (a, b) => a + Math.random() * (b - a);

    // ① 敲击：极短的高频噪声（硬碰硬）
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = rnd(1.6, 2.4);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = rnd(1800, 3200);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.30 * I, t + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + rnd(0.045, 0.085));
    src.connect(hp).connect(ng).connect(this.ch.slap);
    src.start(t);
    src.stop(t + 0.12);

    // ② 一点点瓷/木回响（极短正弦，频率偏高，没有体腔感）
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const f0 = rnd(520, 900);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.06);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.16 * I, t + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0001, t + rnd(0.07, 0.12));
    osc.connect(og).connect(this.ch.slap);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  /* =========================================================
   * 卖萌小动作的轻音效（走独立 cute 声道，受总开关 / 自身音量控制）
   *   bubble 泡泡啵啵 / bell 叮铃铃 / squish 软糯咕叽 / chime 八音盒
   *   drum 小鼓点 / pop 啵 / boing 弹簧 / twinkle 闪一闪
   *   marimba 小木琴 / harp 小竖琴 / blip 电子哔波 / splash 水滴噗通
   *   clink 玻璃叮当 / whoosh 轻轻呼 / woodblock 小木鱼 / frog 小蛙鸣
   *   kiss 啾咪 / purr 呼噜呼噜
   * ========================================================= */
  playCuteSfx(timbre = 'bubble', intensity = 0.6) {
    if (!this.ensure() || !this._can('cute')) return false;
    const now = performance.now();
    if (now - (this.lastCute || 0) < 90) return false;
    this.lastCute = now;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const I = Math.max(0.1, Math.min(1, intensity));
    const dest = this.ch.cute;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const nodes = [];
    let lastOsc = null;
    const tone = (freq, start, dur, peak, type = 'sine', glideTo = 0, attack = 0.008) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      const at = t + start;
      osc.frequency.setValueAtTime(Math.max(20, freq), at);
      if (glideTo > 0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), at + dur * 0.85);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, peak * I), at + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(g).connect(dest);
      osc.start(at);
      osc.stop(at + dur + 0.03);
      nodes.push(osc, g);
      lastOsc = osc;
      return osc;
    };
    switch (timbre) {
      case 'bell':
        tone(1318.5, 0, 0.34, 0.16, 'sine');
        tone(1975.5, 0.05, 0.30, 0.09, 'sine');
        tone(2637, 0, 0.18, 0.03, 'triangle');
        break;
      case 'squish':
        tone(240, 0, 0.16, 0.20, 'sine', 110, 0.012);
        tone(150, 0.05, 0.18, 0.14, 'sine', 80, 0.02);
        if (this.noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.value = 1.1;
          bp.frequency.setValueAtTime(rnd(900, 1400), t);
          bp.frequency.exponentialRampToValueAtTime(320, t + 0.16);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, t);
          ng.gain.linearRampToValueAtTime(0.12 * I, t + 0.02);
          ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
          src.connect(bp).connect(ng).connect(dest);
          src.start(t);
          src.stop(t + 0.2);
          nodes.push(src, bp, ng);
        }
        break;
      case 'chime': {
        const notes = [783.99, 987.77, 1174.66];
        notes.forEach((f, i) => {
          tone(f, i * 0.11, 0.34, 0.12 - i * 0.012, 'sine', 0, 0.01);
          tone(f * 2, i * 0.11 + 0.008, 0.2, 0.022, 'triangle');
        });
        break;
      }
      case 'drum':
        tone(140, 0, 0.14, 0.24, 'sine', 60, 0.006);
        tone(150, 0.13, 0.12, 0.18, 'sine', 70, 0.006);
        tone(120, 0.28, 0.16, 0.20, 'sine', 55, 0.006);
        break;
      case 'pop':
        tone(420, 0, 0.09, 0.22, 'sine', 180, 0.004);
        tone(900, 0, 0.05, 0.06, 'triangle', 420, 0.002);
        break;
      case 'boing': {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(230, t);
        osc.frequency.exponentialRampToValueAtTime(330, t + 0.10);
        osc.frequency.exponentialRampToValueAtTime(200, t + 0.34);
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.setValueAtTime(18, t);
        lfo.frequency.exponentialRampToValueAtTime(5, t + 0.32);
        const lg = ctx.createGain();
        lg.gain.value = 26;
        lfo.connect(lg).connect(osc.frequency);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.2 * I, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
        osc.connect(g).connect(dest);
        osc.start(t);
        osc.stop(t + 0.42);
        lfo.start(t);
        lfo.stop(t + 0.42);
        nodes.push(osc, lfo, lg, g);
        lastOsc = osc;
        break;
      }
      case 'twinkle': {
        const fs = [rnd(1500, 1900), rnd(2100, 2600), rnd(1700, 2200)];
        fs.forEach((f, i) => tone(f, i * 0.07, 0.14, 0.07, 'sine', 0, 0.004));
        break;
      }
      case 'marimba':
        tone(523.25, 0, 0.24, 0.20, 'sine', 0, 0.003);
        tone(1046.5, 0, 0.10, 0.05, 'triangle', 0, 0.002);
        tone(659.25, 0.10, 0.22, 0.13, 'sine', 0, 0.003);
        tone(1318.5, 0.10, 0.08, 0.03, 'triangle', 0, 0.002);
        break;
      case 'harp':
        tone(392.0, 0, 0.46, 0.13, 'triangle', 0, 0.004);
        tone(587.33, 0.06, 0.44, 0.11, 'triangle', 0, 0.004);
        tone(783.99, 0.12, 0.40, 0.09, 'triangle', 0, 0.004);
        tone(1567.98, 0.12, 0.20, 0.025, 'sine', 0, 0.002);
        break;
      case 'blip':
        tone(880, 0, 0.06, 0.10, 'square', 0, 0.002);
        tone(1174.66, 0.08, 0.06, 0.09, 'square', 0, 0.002);
        tone(1318.5, 0.16, 0.09, 0.07, 'square', 0, 0.002);
        break;
      case 'splash':
        tone(700, 0, 0.14, 0.15, 'sine', 300, 0.004);
        tone(420, 0.10, 0.16, 0.09, 'sine', 700, 0.006);
        if (this.noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = 'bandpass';
          hp.Q.value = 0.9;
          hp.frequency.setValueAtTime(rnd(1800, 2400), t);
          hp.frequency.exponentialRampToValueAtTime(900, t + 0.18);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, t);
          ng.gain.linearRampToValueAtTime(0.10 * I, t + 0.015);
          ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.20);
          src.connect(hp).connect(ng).connect(dest);
          src.start(t);
          src.stop(t + 0.24);
          nodes.push(src, hp, ng);
        }
        break;
      case 'clink':
        tone(2093, 0, 0.22, 0.12, 'sine', 0, 0.002);
        tone(3136, 0.01, 0.18, 0.07, 'triangle', 0, 0.002);
        tone(4186, 0.02, 0.12, 0.04, 'sine', 0, 0.002);
        break;
      case 'whoosh':
        if (this.noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.value = 1.4;
          bp.frequency.setValueAtTime(420, t);
          bp.frequency.exponentialRampToValueAtTime(1400, t + 0.12);
          bp.frequency.exponentialRampToValueAtTime(520, t + 0.28);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, t);
          ng.gain.linearRampToValueAtTime(0.14 * I, t + 0.06);
          ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.30);
          src.connect(bp).connect(ng).connect(dest);
          src.start(t);
          src.stop(t + 0.34);
          nodes.push(src, bp, ng);
        } else {
          tone(600, 0, 0.26, 0.10, 'sine', 1100, 0.05);
        }
        break;
      case 'woodblock':
        tone(1100, 0, 0.055, 0.16, 'triangle', 900, 0.002);
        tone(920, 0.12, 0.055, 0.13, 'triangle', 760, 0.002);
        tone(1240, 0.24, 0.05, 0.08, 'triangle', 1000, 0.002);
        break;
      case 'frog':
        tone(190, 0, 0.09, 0.13, 'sawtooth', 120, 0.006);
        tone(170, 0.13, 0.10, 0.11, 'sawtooth', 110, 0.006);
        tone(185, 0.28, 0.09, 0.08, 'sawtooth', 115, 0.006);
        break;
      case 'kiss':
        tone(1200, 0, 0.06, 0.10, 'sine', 2400, 0.002);
        tone(1800, 0.07, 0.09, 0.08, 'sine', 1200, 0.002);
        break;
      case 'purr':
        tone(110, 0, 0.14, 0.13, 'sine', 96, 0.02);
        tone(100, 0.15, 0.15, 0.11, 'sine', 88, 0.02);
        tone(92, 0.31, 0.18, 0.09, 'sine', 82, 0.02);
        break;
      case 'bubble':
      default:
        tone(300, 0, 0.14, 0.20, 'sine', 560, 0.008);
        tone(600, 0.07, 0.10, 0.09, 'sine', 520, 0.006);
        break;
    }
    if (lastOsc) lastOsc.onended = () => {
      for (const n of nodes) { try { n.disconnect(); } catch (e) { /* already gone */ } }
    };
    return true;
  }

  /* =========================================================
   * 果冻拍击声
   * ========================================================= */
  playSlap(intensity = 0.6) {
    if (!this.ensure() || !this._can('slap')) return;
    const now = performance.now();
    // 轻响（拖拽摩擦）允许更密的触发，重拍才用 70ms 节流
    const gap = intensity < 0.35 ? 90 : 70;
    if (now - this.lastSlap < gap) return;
    this.lastSlap = now;

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const I = Math.max(0.05, Math.min(1, intensity));
    const rnd = (a, b) => a + Math.random() * (b - a);

    // ① 气流噪声：带通扫频
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = rnd(0.9, 1.1);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(rnd(1500, 2200), t);
    bp.frequency.exponentialRampToValueAtTime(rnd(220, 380), t + rnd(0.09, 0.16));
    bp.Q.value = rnd(1.1, 2.2);
    const ng = ctx.createGain();
    const peak = 0.55 * (0.35 + 0.65 * I);
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(peak, t + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + rnd(0.10, 0.20));
    src.connect(bp).connect(ng).connect(this.ch.slap);
    src.start(t);
    src.stop(t + 0.32);

    // ② 低频体腔
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f0 = rnd(95, 145) * (1 + 0.25 * I);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + rnd(0.10, 0.18));
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.42 * (0.3 + 0.7 * I), t + 0.012);
    og.gain.exponentialRampToValueAtTime(0.0001, t + rnd(0.14, 0.26));
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = rnd(500, 900);
    osc.connect(lp).connect(og).connect(this.ch.slap);
    osc.start(t);
    osc.stop(t + 0.30);

    // ③ 高频脆响
    if (Math.random() < 0.55) {
      const o2 = ctx.createOscillator();
      o2.type = 'triangle';
      o2.frequency.setValueAtTime(rnd(700, 1100), t + 0.004);
      o2.frequency.exponentialRampToValueAtTime(rnd(260, 380), t + 0.05);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t + 0.004);
      g2.gain.linearRampToValueAtTime(0.16 * I, t + 0.010);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o2.connect(g2).connect(this.ch.slap);
      o2.start(t + 0.004);
      o2.stop(t + 0.09);
    }
  }

  /* =========================================================
   * 副语言小音效（吸气 / 抽气 / 呼气 / 笑尾）
   * ========================================================= */
  _breathNoise(tIn, dur, freqFrom, freqTo, gain, rate, chName) {
    if (!this.noiseBuf) return;
    const ctx = this.ctx;
    const dest = this.ch[chName || 'voice'] || this.ch.voice;
    // AudioParam 不接受负数时间：一律钳到 0 以上（前置吸气会用到 t-0.16）
    const t = Math.max(0, tIn);
    const ns = ctx.createBufferSource();
    ns.buffer = this.noiseBuf;
    ns.playbackRate.value = rate || 1.0;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freqFrom, t);
    f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    f.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    ns.connect(f).connect(g).connect(dest);
    ns.start(t);
    ns.stop(t + dur + 0.05);
  }

  /* =========================================================
   * 角色声
   *   profile: 见 voice.profiles.js
   * ========================================================= */
  playVoice(profile, intensity = 0.6, flavor, atTime) {
    if (!this.ensure() || !this._can('voice')) return;
    const now = performance.now();
    if (now - this.lastVoice < 110) return;
    this.lastVoice = now;

    const p = Object.assign({ pitch: 0, rate: 1, tremolo: 0, breath: 1, volume: 1, extra: null },
      profile || this.profile);
    this.profile = p;

    const ctx = this.ctx;
    // atTime：以「拍击开始的那一刻」为基准的相对起点；
    // 不传就以现在的 currentTime 为起点。这样「延后」永远是相对拍击的，
    // 不会被调用次序 / 帧延迟吃掉。
    const t0 = Math.max(
      0,
      (atTime == null ? ctx.currentTime : Math.max(ctx.currentTime, atTime)) + 0.01 + this.voiceDelay
    );
    const rnd = (a, b) => a + Math.random() * (b - a);

    const I = Math.max(0, Math.min(1, intensity));
    const kinds = ['open', 'hum', 'sigh'];
    const kind = flavor || kinds[Math.floor(Math.random() * kinds.length)];

    // 音调：-1.2..+1.2 → 约 ±20%
    const f0 = 208 * Math.pow(1.16, p.pitch) * this.pitch * rnd(0.95, 1.05)
      * (kind === 'hum' ? 0.94 : kind === 'sigh' ? 0.90 : 1.0);

    // 语速：rate>1 → 更短
    const baseLen = 0.30 * (kind === 'hum' ? 1.5 : kind === 'sigh' ? 1.3 : 1.0);
    const dur0 = Math.max(0.09, baseLen / Math.max(0.55, p.rate)) * (0.92 + 0.12 * I) * rnd(0.92, 1.10);

    // 前置动作
    if (p.extra === 'inhale' || p.extra === 'gasp') {
      this._breathNoise(Math.max(0, t0 - 0.16), 0.15, 2400, 3200, 0.10 * (0.5 + I), 1.4);
    }

    // 抽泣 / 卡顿：把发声拆成几段
    const bursts = [];
    if (p.extra === 'sob') {
      const n = 3;
      const seg = dur0 / (n + 0.6);
      for (let i = 0; i < n; i++) {
        bursts.push({ start: t0 + i * seg * 1.25, dur: seg });
        if (i < n - 1) this._breathNoise(t0 + i * seg * 1.25 + seg * 0.85, 0.09, 900, 1500, 0.09, 1.3);
      }
    } else if (p.extra === 'pause' && Math.random() < 0.75) {
      const seg = dur0 * 0.55;
      bursts.push({ start: t0, dur: seg });
      bursts.push({ start: t0 + seg + 0.14, dur: dar(dur0 * 0.45) });
    } else {
      bursts.push({ start: t0, dur: dur0 });
    }
    function dar(x) { return Math.max(0.07, x); }

    const oscs = [];
    const lfoGains = [];
    let lastEnd = t0 + dur0;

    for (let bi = 0; bi < bursts.length; bi++) {
      const b = bursts[bi];
      const t = b.start;
      const dur = b.dur;

      const mix = ctx.createGain();
      mix.gain.value = 0.30 * (0.4 + 0.6 * I);

      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      const fm = kind === 'hum' ? rnd(420, 560) : kind === 'sigh' ? rnd(600, 800) : rnd(760, 1000);
      formant.frequency.setValueAtTime(fm, t);
      formant.frequency.linearRampToValueAtTime(fm * 1.15, t + dur);
      formant.Q.value = kind === 'hum' ? 5.0 : 3.2;

      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      const husky = p.extra === 'husky';
      tone.frequency.setValueAtTime((husky ? 1300 : 1800), t);
      tone.frequency.linearRampToValueAtTime((husky ? 700 : 900), t + dur);

      // 音调走势：随情绪上扬 / 下沉
      const glide = p.pitch >= 0 ? 1 + 0.06 * Math.min(1.2, p.pitch) : 1 + 0.05 * Math.max(-1.2, p.pitch);
      const wob = p.extra === 'wobble';

      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        const base = f0 * (i === 0 ? 1 : 1.006);
        osc.frequency.setValueAtTime(base, t);
        osc.frequency.linearRampToValueAtTime(base * glide, t + dur * 0.7);
        osc.frequency.linearRampToValueAtTime(base * (1 + (glide - 1) * 0.3), t + dur);

        // 颤音（0~10）
        const trem = Math.max(0, Math.min(10, p.tremolo || 0));
        if (trem > 0 || wob) {
          const lfo = ctx.createOscillator();
          lfo.type = 'sine';
          lfo.frequency.value = wob
            ? rnd(1.0, 1.8)
            : 4.5 + trem * 0.55 + rnd(-0.3, 0.3);
          const lg = ctx.createGain();
          lg.gain.value = base * (wob ? 0.06 : (0.004 + 0.013 * trem));
          lfo.connect(lg).connect(osc.frequency);
          lfo.start(t);
          lfo.stop(t + dur + 0.05);
          lfoGains.push(lg);
        }
        osc.connect(mix);
        osc.start(t);
        osc.stop(t + dur + 0.05);
        oscs.push(osc);
      }

      // 包络
      const env = ctx.createGain();
      const vol = Math.max(0, Math.min(2, p.volume == null ? 1 : p.volume));
      const fadeOut = p.extra === 'fade';
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(vol, t + Math.max(0.02, 0.06 / Math.max(0.6, p.rate)));
      env.gain.setValueAtTime(vol, t + dur * 0.6);
      if (fadeOut) {
        env.gain.linearRampToValueAtTime(0.0001, t + dur * 1.5);
      } else {
        env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      }
      mix.connect(formant).connect(tone).connect(env).connect(this.ch.voice);

      // 气声（0~10）：混一段噪声进发声
      const bAmt = Math.max(0, Math.min(10, p.breath == null ? 0 : p.breath));
      if (bAmt > 0.5) {
        this._breathNoise(t + 0.01, dur * 0.95, 1800 + bAmt * 60, 900 + bAmt * 30, 0.014 * bAmt * (0.4 + I), 1.2);
      }
      if (husky) this._breathNoise(t, dur, 2600, 1600, 0.05, 0.8);

      lastEnd = Math.max(lastEnd, t + dur * (fadeOut ? 1.5 : 1.0));
    }

    // 句尾短笑
    if (p.extra === 'laugh') {
      for (let i = 0; i < 3; i++) {
        const lt = lastEnd + 0.02 + i * 0.085;
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(f0 * 1.25, lt);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.95, lt + 0.06);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, lt);
        g.gain.linearRampToValueAtTime(0.16 * (0.5 + I), lt + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, lt + 0.065);
        o.connect(g).connect(this.ch.voice);
        o.start(lt); o.stop(lt + 0.08);
      }
      lastEnd += 0.3;
    }
    // 叹气 / 哈欠的长呼气
    if (p.extra === 'yawn' || p.extra === 'sigh') {
      const long = p.extra === 'yawn' ? 0.9 : 0.5;
      this._breathNoise(Math.max(0, lastEnd - 0.05), long, 800, 260, p.extra === 'yawn' ? 0.13 : 0.08, 0.75);
      lastEnd += long;
    }
    if (p.extra === 'whisper') {
      this._breathNoise(t0, dur0 * 1.1, 2600, 1800, 0.06, 1.1);
    }

    this._live = {
      oscs, lfoGains,
      gainNode: null,
      base: f0,
      pitchAtStart: p.pitch,
      endAt: lastEnd,
    };
  }

  /* =========================================================
   * 哼曲调（音符符号出现时）
   * ========================================================= */
  playHumm(profile) {
    if (!this.ensure() || !this._can('voice')) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02 + this.voiceDelay;
    const p = Object.assign({ pitch: 0, rate: 1, tremolo: 1.5, breath: 2, volume: 0.95 }, profile || this.profile);
    const rnd = (a, b) => a + Math.random() * (b - a);

    const tune = HUMMED_TUNES[Math.floor(Math.random() * HUMMED_TUNES.length)];
    const baseF = 260 * Math.pow(1.16, p.pitch) * this.pitch * rnd(0.96, 1.04);
    const noteDur = Math.max(0.08, 0.17 / Math.max(0.7, p.rate)) * rnd(0.9, 1.15);

    const mix = ctx.createGain();
    mix.gain.value = 0.26 * (p.volume == null ? 1 : p.volume);
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.value = rnd(600, 900);
    formant.Q.value = 3.0;
    mix.connect(formant).connect(this.ch.voice);

    let end = t;
    for (let i = 0; i < tune.length; i++) {
      const semis = tune[i];
      const nt = t + i * noteDur * 1.05;
      const f = baseF * Math.pow(2, semis / 12);
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, nt);
      o.frequency.linearRampToValueAtTime(f * 1.02, nt + noteDur * 0.9);
      // 轻微颤音（哼唱天然会抖一点）
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = rnd(5.0, 6.6);
      const lg = ctx.createGain();
      lg.gain.value = f * 0.008;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(nt); lfo.stop(nt + noteDur * 1.2);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, nt);
      g.gain.linearRampToValueAtTime(1, nt + 0.03);
      g.gain.setValueAtTime(1, nt + noteDur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, nt + noteDur);
      o.connect(g).connect(mix);
      o.start(nt); o.stop(nt + noteDur * 1.05);
      end = nt + noteDur;
    }
    this._live = { oscs: [], lfoGains: [], gainNode: null, base: baseF, pitchAtStart: p.pitch, endAt: end + 0.1 };
  }

  /* =========================================================
   * 台词：把一句话「念」出来（不带真实语音，只有音节节奏）
   *   · 按文字长短切成若干音节，每个音节一个短元音似的音
   *   · 音高走向跟着语气走：句尾问号上扬、感叹号整体抬高、
   *     省略号往下拖、句号平落
   *   · 情绪参数（pitch / rate / tremolo / breath）继续生效，
   *     所以「开心时说话」和「难过时说话」听起来是两个人
   * 返回预计念完的时间（秒），方便气泡对齐着自动消失。
   * ========================================================= */
  speakLine(text, profile, opts = {}) {
    if (!this.ensure() || !this._can('voice')) return 0;
    const raw = String(text || '').trim();
    if (!raw) return 0;
    const ctx = this.ctx;
    const p = Object.assign({ pitch: 0, rate: 1, tremolo: 0, breath: 1, volume: 1, extra: null },
      profile || this.profile);
    this.profile = p;
    const rnd = (a, b) => a + Math.random() * (b - a);

    // ---- 切成音节 ----
    // 中文按「一个字一个音节」，英文按「一个词一个音节」，
    // 标点单独成「停顿」，让语气有呼吸感。
    const isCJK = /[\u4e00-\u9fff]/.test(raw);
    let units = [];
    if (isCJK) {
      for (const ch of raw) {
        if (/[\u4e00-\u9fff]/.test(ch)) units.push({ k: 'syl', ch });
        else if (/[，,、;；]/.test(ch)) units.push({ k: 'pause', w: 0.55 });
        else if (/[。.！!？?…]/.test(ch)) units.push({ k: 'pause', w: 1.0, end: ch });
        else if (/\s/.test(ch)) units.push({ k: 'pause', w: 0.28 });
      }
    } else {
      const words = raw.split(/\s+/);
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (!w) continue;
        let tail = '';
        let core = w;
        while (core && /[.,!?;:…—"']$/.test(core)) { tail = core.slice(-1) + tail; core = core.slice(0, -1); }
        if (core) {
          const syls = Math.max(1, Math.min(4, Math.round(core.length / 3)));
          for (let s = 0; s < syls; s++) units.push({ k: 'syl', ch: '', accent: s === 0 ? 1.15 : 0.9 });
        }
        if (tail) {
          for (const ch of tail) {
            if (/[.,;:]/.test(ch)) units.push({ k: 'pause', w: 0.4 });
            else units.push({ k: 'pause', w: 0.9, end: ch });
          }
        } else {
          units.push({ k: 'pause', w: 0.16 });
        }
      }
    }
    // 去掉句首停顿
    while (units.length && units[0].k === 'pause') units.shift();
    if (!units.length) return 0;

    // ---- 语气 ----
    const tailCh = raw.slice(-1);
    const isQuestion = /[？?]/.test(tailCh) || /[吗呢吧]$/.test(raw);
    const isExclaim = /[！!]/.test(tailCh);
    const isTrail = /[…]$/.test(raw) || /\.\.\.$/.test(raw);
    const sad = (p.pitch || 0) < -0.15;
    const bright = (p.pitch || 0) > 0.15;

    // 基础音高：情绪参数 + 语气
    let f0 = 214 * Math.pow(1.16, p.pitch) * this.pitch * rnd(0.97, 1.03);
    if (isExclaim) f0 *= 1.10;
    if (isQuestion) f0 *= 1.03;
    if (sad) f0 *= 0.96;

    // 语速：中文约每字 0.13s，英文每音节 0.15s
    const sylDur = (isCJK ? 0.128 : 0.145) / Math.max(0.6, p.rate) * rnd(0.97, 1.04);
    const t0 = Math.max(ctx.currentTime + 0.01, opts.at || 0) + this.voiceDelay;

    const master = ctx.createGain();
    master.gain.value = 0.30 * (p.volume == null ? 1 : p.volume) * (opts.gain == null ? 1 : opts.gain);
    master.connect(this.ch.voice);

    const trem = Math.min(10, p.tremolo || 0);
    let t = t0;
    let sylIndex = 0;
    const totalSyl = units.filter(u => u.k === 'syl').length || 1;
    const liveOscs = [];
    const liveGains = [];

    for (const u of units) {
      if (u.k === 'pause') {
        t += (u.w || 0.3) * sylDur * 2.2;
        continue;
      }
      // 进度 0→1，用来做整句的音高走向
      const prog = sylIndex / Math.max(1, totalSyl - 1);
      let f = f0 * (u.accent || 1);
      if (isQuestion) {
        // 问句：前半沉一点，最后两个音节抬上去
        f *= prog > 0.72 ? 1.0 + 0.30 * ((prog - 0.72) / 0.28) : 1 - 0.06 * (0.72 - prog) / 0.72;
      } else if (isExclaim) {
        f *= 1 + 0.06 * Math.sin(prog * Math.PI);
      } else if (isTrail || sad) {
        // 拖尾 / 难过：一路往下滑
        f *= 1 - 0.20 * prog;
      } else if (bright) {
        f *= 1 + 0.10 * prog;
      } else {
        f *= 1 - 0.05 * prog;
      }
      f *= rnd(0.985, 1.015);

      const dur = sylDur * rnd(0.86, 1.12);

      // 音节本身：正弦 + 三角混合，过一个共振峰带通做出「元音」感
      const mix = ctx.createGain();
      mix.gain.value = 0.9;
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(rnd(620, 900), t);
      formant.frequency.linearRampToValueAtTime(rnd(900, 1250), t + dur);
      formant.Q.value = 2.4;
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.setValueAtTime(p.extra === 'husky' ? 1400 : 2000, t);
      tone.frequency.linearRampToValueAtTime(p.extra === 'husky' ? 800 : 1100, t + dur);

      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.setValueAtTime(f, t);
      o1.frequency.linearRampToValueAtTime(f * rnd(0.97, 1.03), t + dur);
      const o2 = ctx.createOscillator();
      o2.type = 'triangle';
      o2.frequency.setValueAtTime(f * 2.01, t);
      o2.frequency.linearRampToValueAtTime(f * 2.01 * rnd(0.97, 1.03), t + dur);
      const g2 = ctx.createGain();
      g2.gain.value = 0.22;

      if (trem > 0) {
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 5 + trem * 0.5;
        const lg = ctx.createGain();
        lg.gain.value = f * (0.004 + 0.012 * trem);
        lfo.connect(lg).connect(o1.frequency);
        lfo.start(t); lfo.stop(t + dur + 0.02);
        liveGains.push(lg);
      }

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(1, t + Math.min(0.035, dur * 0.35));
      env.gain.setValueAtTime(1, t + dur * 0.62);
      env.gain.exponentialRampToValueAtTime(0.0008, t + dur * 1.02);

      o1.connect(env);
      o2.connect(g2).connect(env);
      env.connect(mix).connect(formant).connect(tone).connect(master);

      o1.start(t); o1.stop(t + dur + 0.03);
      o2.start(t); o2.stop(t + dur + 0.03);
      liveOscs.push(o1, o2);

      // 气声：气声参数大的情绪（哭、急）会夹一点
      if ((p.breath || 0) > 3 && sylIndex % 3 === 1) {
        this._breathNoise(t, dur * 1.2, 2200, 1400, 0.02 * p.breath, 1.35);
      }

      t += dur * 1.0 + 0.012;
      sylIndex++;
    }

    const endAt = t;
    this._live = {
      oscs: liveOscs, lfoGains: liveGains, gainNode: master,
      base: f0, pitchAtStart: p.pitch, endAt
    };
    return Math.max(0, endAt - ctx.currentTime);
  }

  /* =========================================================
   * 待机音
   * ========================================================= */
  /**
   * 待机音频率：0 = 永远不主动出声，0.5 = 默认，1 = 大约每 4~7 秒就出一次。
   * 只改下一次的间隔，不打断正在响的声音。
   */
  setIdleRate(rate) {
    this.idleRate = Math.max(0, Math.min(1, rate));
    if (this.idleRate <= 0.02) {
      this.idleTimer = 1e9;      // 拉到最左就彻底安静
      return;
    }
    this.idleTimer = Math.min(this.idleTimer, this._idleGap());
  }

  /** 按频率算一个间隔（秒）：频率越低间隔越长，但不是线性，避免「几乎不出声」 */
  _idleGap() {
    const r = Math.max(0, Math.min(1, this.idleRate == null ? 0.5 : this.idleRate));
    if (r <= 0.02) return 1e9;
    // 0.02 → 约 44s；0.5（默认）→ 约 15s，和以前的手感一致；1 → 约 5.5s
    const base = 4.5 + (1 - r) * (1 - r) * 33;
    return base + Math.random() * base * 0.45;
  }

  updateIdle(dt, opts = {}) {
    if (!this.ctx) return;
    if (this.idleRate == null) this.idleRate = 0.5;
    if (this.idleRate <= 0.02) return;
    if (this.idleTimer == null) this.idleTimer = this._idleGap();
    if (opts.busy) {
      this.idleTimer = 7 + Math.random() * 9;
      return;
    }
    this.idleTimer -= dt;
    if (this.idleTimer > 0) return;
    this.idleTimer = this._idleGap();
    return this.playIdleEmotion(opts.mood, opts.profile, opts);
  }

  /**
   * Play one non-verbal idle gesture; returns whether sound was scheduled.
   * mode: auto (mood follows the face), random, or a fixed mood ID.
   * Explicit preview bypasses only the idle timer/rate, never mute or visibility.
   * lastIdleEmotion describes this attempt, including blocked attempts.
   */
  playIdleEmotion(mood = 'basic', profile, opts = {}) {
    const moods = Object.keys(IDLE_EMOTIONS);
    const validMood = id => Object.hasOwn(IDLE_EMOTIONS, id);
    const mode = opts.mode === 'random' || validMood(opts.mode) ? opts.mode : 'auto';
    const selected = mode === 'random' ? moods[Math.floor(Math.random() * moods.length)]
      : mode === 'auto' ? (validMood(mood) ? mood : 'basic') : mode;
    const reject = reason => {
      this.lastIdleEmotion = { played: false, reason, mode, mood: selected };
      return false;
    };
    // Do not unlock audio, build nodes, or queue a preview while it is inaudible.
    if (!this.enabled.master) return reject('master-muted');
    if (!this.enabled.idle) return reject('idle-muted');
    if (!(this.volume.idle > 0)) return reject('idle-volume-zero');
    if (this.jellyVisible && !this.jellyVisible()) return reject('hidden');
    if (!this.ensure() || this.ctx.state !== 'running' || !this._can('idle')) return reject('audio-unavailable');

    const finite = (value, fallback, lo, hi) => Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : fallback;
    // Fixed/random modes default to their own profile, not an unrelated face.
    // An explicit profile always overrides defaults for callers testing a voice.
    const p = Object.assign({}, VOICE_DEFAULTS[selected] || VOICE_DEFAULTS.basic,
      profile || (mode === 'auto' ? this.profile : null));
    const voicePitch = finite(p.pitch, 0, -3, 3);
    const rate = finite(p.rate, 1, 0.55, 1.8);
    const volume = finite(p.volume, 1, 0, 2);
    const breath = finite(p.breath, 1, 0, 10);
    const tremolo = finite(p.tremolo, 0, 0, 10);
    if (volume === 0) return reject('profile-volume-zero');
    const choices = IDLE_EMOTIONS[selected].filter(v => opts.allowHum !== false || !v.hum);
    // Avoid immediate repeats, while leaving all variants reachable on later calls.
    const candidates = choices.filter(v => v.id !== this.lastIdleEmotion?.variant);
    const v = candidates[Math.floor(Math.random() * candidates.length)];
    const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
    const ctx = this.ctx, t = ctx.currentTime + 0.02;
    const duration = v.dur / rate * rnd(0.91, 1.09);
    const base = 202 * Math.pow(1.16, voicePitch) * finite(this.pitch, 1, 0.05, 3) * rnd(0.93, 1.07);
    const formantHz = Math.min(ctx.sampleRate * 0.4, v.fm * rnd(0.92, 1.08));
    const airLevel = v.air * (0.7 + breath * 0.10);
    const mix = ctx.createGain();
    mix.gain.value = 0.42 * volume * (v.gain ?? 1);
    mix.connect(this.ch.idle);
    const nodes = [mix], sources = [];
    const envelope = (at, dur, peak) => {
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, at);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, peak), at + dur * v.attack);
      env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      env.connect(mix);
      nodes.push(env);
      return env;
    };
    // Irregular breath pulses are articulations of one utterance, not a beat.
    const weights = Array.from({ length: v.pulses }, () => rnd(0.72, 1.28));
    const weightSum = weights.reduce((sum, w) => sum + w, 0);
    let offset = 0;
    for (const weight of weights) {
      const span = duration * weight / weightSum;
      const at = t + offset, dur = span * (v.pulses > 1 ? rnd(0.66, 0.85) : 1);
      const env = envelope(at, dur, v.voiced);
      const fm = ctx.createBiquadFilter();
      fm.type = 'bandpass'; fm.Q.value = v.hum ? 4.5 : 2.4;
      fm.frequency.setValueAtTime(formantHz, at);
      fm.frequency.linearRampToValueAtTime(formantHz * rnd(0.78, 1.22), at + dur);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass'; tone.frequency.value = p.extra === 'husky' ? 1200 : 2200;
      fm.connect(tone).connect(env);
      nodes.push(fm, tone);
      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        const f = base * (i ? 1.006 : 1) * rnd(0.98, 1.02);
        const curve = new Float32Array(25);
        for (let j = 0; j < curve.length; j++) {
          const x = j / (curve.length - 1);
          curve[j] = Math.max(8, f * (1 + v.bend * x + rnd(-0.018, 0.018)
            + Math.sin(x * 19.7) * (0.006 + tremolo * 0.004)));
        }
        osc.frequency.setValueCurveAtTime(curve, at, dur);
        osc.connect(fm);
        osc.start(at); osc.stop(at + dur + 0.025);
        nodes.push(osc); sources.push(osc);
      }
      if (this.noiseBuf) {
        const air = ctx.createBufferSource();
        air.buffer = this.noiseBuf; air.loop = true;
        air.playbackRate.value = rnd(0.8, 1.3);
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass'; filter.Q.value = 0.9;
        filter.frequency.setValueAtTime(formantHz * 1.8, at);
        filter.frequency.exponentialRampToValueAtTime(Math.max(120, formantHz * (selected === 'shock' ? 2.3 : 0.65)), at + dur);
        const airEnv = envelope(at, dur, airLevel * 0.38);
        air.connect(filter).connect(airEnv);
        air.start(at); air.stop(at + dur + 0.025);
        nodes.push(air, filter); sources.push(air);
      }
      offset += span;
    }
    let remaining = sources.length;
    for (const source of sources) source.onended = () => {
      if (--remaining === 0) for (const node of nodes) node.disconnect();
    };
    this.lastIdleEmotion = {
      played: true, reason: null, mode, mood: selected, variant: v.id,
      pitch: base, duration, formant: formantHz, breath: airLevel,
      pulses: v.pulses, voiced: v.voiced, bend: v.bend, rate,
      tremolo, volume, channel: 'idle', startedAt: t, endAt: t + duration + 0.025,
    };
    return true;
  }

  /* =========================================================
   * 揪起 / 升空 —— 角色反馈声（也吃情绪参数）
   * ========================================================= */
  playGrab(strength = 0.6) {
    if (!this.ensure()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01 + this.voiceDelay;
    const I = Math.max(0.1, Math.min(1, strength));
    const p = this.profile;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const voiceOn = this._can('voice');

    if (voiceOn) {
      const f0 = 208 * Math.pow(1.16, p.pitch) * this.pitch * (1 + 0.10 * I);
      const dur = rnd(0.18, 0.28) / Math.max(0.7, p.rate);
      const mix = ctx.createGain();
      mix.gain.value = 0.26 * (0.5 + 0.5 * I) * (p.volume == null ? 1 : p.volume);
      const body = ctx.createBiquadFilter();
      body.type = 'bandpass';
      body.frequency.setValueAtTime(rnd(700, 900), t);
      body.frequency.linearRampToValueAtTime(rnd(950, 1200), t + dur);
      body.Q.value = 3.0;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.linearRampToValueAtTime(f0 * rnd(1.10, 1.20), t + dur * 0.7);
      const trem = Math.min(10, p.tremolo || 0);
      if (trem > 0) {
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 5 + trem * 0.5;
        const lg = ctx.createGain();
        lg.gain.value = f0 * (0.004 + 0.013 * trem);
        lfo.connect(lg).connect(osc.frequency);
        lfo.start(t); lfo.stop(t + dur + 0.05);
      }
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(1, t + 0.03);
      env.gain.setValueAtTime(1, t + dur * 0.6);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(mix).connect(body).connect(env).connect(this.ch.voice);
      osc.start(t); osc.stop(t + dur + 0.05);
      if ((p.breath || 0) > 3) this._breathNoise(t, dur, 2400, 1800, 0.03 * p.breath, 1.4);
    }

    // Grab feedback is vocal only; impacts are emitted by actual contact events.
  }

  /* =========================================================
   * 窗外小剧场
   *   外面的动画很轻，声音也只垫一层：比拍打声小很多，不抢角色的话
   * ========================================================= */

  /**
   * 烟花：一发「咻——啪」。
   * 先是一段往上扫的气流，再是三颗很短的小火花。
   * @param {number} intensity 0~1，离得近就大声一点
   */
  playFireworks(intensity = 0.6) {
    if (!this.ensure() || !this._can('window')) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01 + this.voiceDelay;
    const I = Math.max(0.15, Math.min(1, intensity));

    // ① 升空：带通噪声往上扫
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      bp.frequency.setValueAtTime(420, t);
      bp.frequency.exponentialRampToValueAtTime(1500, t + 0.3);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.05 * I, t + 0.06);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      src.connect(bp).connect(env).connect(this.ch.window);
      src.start(t);
      src.stop(t + 0.36);
    }

    // ② 炸开：三颗小火花，音高错开一点，尾巴很短
    for (let i = 0; i < 3; i++) {
      const at = t + 0.3 + i * 0.055;
      const f = 780 * Math.pow(1.26, i) * (0.98 + Math.random() * 0.04);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, at);
      osc.frequency.exponentialRampToValueAtTime(f * 0.62, at + 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.045 * I, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
      osc.connect(g).connect(this.ch.window);
      osc.start(at);
      osc.stop(at + 0.26);
      this._breathNoise(at, 0.16, 3200, 1800, 0.012 * I, 1.2, 'window');
    }
  }

  /**
   * 樱花雨 / 萤火 / 许愿灯：一小串玻璃风铃。
   * 三个场景用不同音高，听感上也能分出来。
   * @param {'petals'|'fireflies'|'lanterns'} style
   */
  playWindowChime(style = 'petals', intensity = 0.5) {
    if (!this.ensure() || !this._can('window')) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01 + this.voiceDelay;
    const I = Math.max(0.1, Math.min(1, intensity));
    const notes = style === 'lanterns' ? [523.25, 659.25, 783.99]
      : style === 'fireflies' ? [880.0, 987.77, 1174.66]
        : [659.25, 830.61, 987.77];
    notes.forEach((f, i) => {
      const at = t + i * 0.12;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.035 * I, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      osc.connect(g).connect(this.ch.window);
      osc.start(at);
      osc.stop(at + 0.95);
    });
  }

  /**
   * 窗帘开 / 合：布料摩擦的一口气，末尾带一声很轻的环扣碰撞。
   * @param {boolean} closed true = 拉上（由开向合），false = 拉开
   */
  playCurtain(closed, intensity = 0.6) {
    if (!this.ensure() || !this._can('ambient')) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const I = Math.max(0.15, Math.min(1, intensity));
    if (this.noiseBuf) {
      const dur = 0.62;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.05;
      // 拉上：布料被带着走，音色由亮转闷；拉开：反过来
      bp.frequency.setValueAtTime(closed ? 1600 : 620, t);
      bp.frequency.linearRampToValueAtTime(closed ? 540 : 1450, t + dur);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.085 * I, t + 0.09);
      env.gain.setValueAtTime(0.06 * I, t + dur * 0.6);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp).connect(env).connect(this.ch.ambient);
      src.start(t);
      src.stop(t + dur + 0.02);
    }
    // 挂环沿杆滑动：一串细细的高频刮擦，每颗环过杆时压出一个鼓包
    if (this.noiseBuf) {
      const slideStart = 0.04;
      const slideDur = 0.68;
      const rings = 6;
      const src2 = ctx.createBufferSource();
      src2.buffer = this.noiseBuf;
      src2.loop = true;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.Q.value = 4.2;
      bp2.frequency.setValueAtTime(closed ? 3600 : 2700, t + slideStart);
      bp2.frequency.linearRampToValueAtTime(closed ? 2500 : 3400, t + slideStart + slideDur);
      const env2 = ctx.createGain();
      env2.gain.setValueAtTime(0.0001, t + slideStart);
      for (let i = 0; i <= rings; i++) {
        const at = t + slideStart + (slideDur * i) / rings;
        env2.gain.linearRampToValueAtTime(0.0001, at);
        env2.gain.linearRampToValueAtTime(0.042 * I, at + 0.012);
        env2.gain.linearRampToValueAtTime(0.0001, at + 0.052);
      }
      src2.connect(bp2).connect(env2).connect(this.ch.ambient);
      src2.start(t + slideStart);
      src2.stop(t + slideStart + slideDur + 0.02);

      // 每颗环滑过杆子时的金属轻碰，贴在刮擦的鼓包上
      for (let i = 0; i < rings; i++) {
        const at = t + slideStart + (slideDur * i) / rings + 0.02;
        const click = ctx.createOscillator();
        click.type = 'triangle';
        click.frequency.setValueAtTime(2350 + (i % 3) * 280, at);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0001, at);
        cg.gain.linearRampToValueAtTime(0.014 * I, at + 0.004);
        cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.075);
        click.connect(cg).connect(this.ch.ambient);
        click.start(at);
        click.stop(at + 0.09);
      }
    }
    // 末尾环扣轻碰
    const at = t + 0.6;
    const tick = ctx.createOscillator();
    tick.type = 'sine';
    tick.frequency.setValueAtTime(closed ? 1150 : 1460, at);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, at);
    tg.gain.linearRampToValueAtTime(0.022 * I, at + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    tick.connect(tg).connect(this.ch.ambient);
    tick.start(at);
    tick.stop(at + 0.18);
  }

  /**
   * 窗外演出切换：一层很轻的「呼——」铺底，接一句和场景对应的风铃，
   * 正好盖住画面过渡的那零点几秒。
   * @param {'fireworks'|'petals'|'fireflies'|'lanterns'} style
   */
  playSceneTransition(style = 'fireworks', intensity = 0.55) {
    if (!this.ensure() || !this._can('window')) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const I = Math.max(0.1, Math.min(1, intensity));
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(420, t);
      bp.frequency.linearRampToValueAtTime(1650, t + 0.9);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.03 * I, t + 0.5);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
      src.connect(bp).connect(env).connect(this.ch.window);
      src.start(t);
      src.stop(t + 1.08);
    }
    this.playWindowChime(style === 'fireworks' ? 'petals' : style, intensity * 0.8);
  }

  playLaunch(strength = 0.6) {
    if (!this.ensure()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01 + this.voiceDelay;
    const I = Math.max(0.1, Math.min(1, strength));
    const p = this.profile;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const voiceOn = this._can('voice');

    if (voiceOn) {
      const kind = Math.random();
      const dur = rnd(0.42, 0.7) / Math.max(0.7, p.rate);
      if (kind < 0.65) {
        const f0 = 208 * Math.pow(1.16, p.pitch) * this.pitch;
        const mix = ctx.createGain();
        mix.gain.value = 0.28 * (0.5 + 0.5 * I) * (p.volume == null ? 1 : p.volume);
        const fm = ctx.createBiquadFilter();
        fm.type = 'bandpass';
        fm.frequency.setValueAtTime(rnd(650, 820), t);
        fm.frequency.linearRampToValueAtTime(rnd(1100, 1500), t + dur);
        fm.Q.value = 3.4;
        for (let i = 0; i < 2; i++) {
          const osc = ctx.createOscillator();
          osc.type = i ? 'triangle' : 'sine';
          const base = f0 * (i ? 1.008 : 1);
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.linearRampToValueAtTime(base * rnd(1.32, 1.5), t + dur * 0.75);
          const trem = Math.min(10, p.tremolo || 0);
          if (trem > 0) {
            const lfo = ctx.createOscillator();
            lfo.type = 'sine';
            lfo.frequency.value = 5 + trem * 0.5;
            const lg = ctx.createGain();
            lg.gain.value = base * (0.004 + 0.013 * trem);
            lfo.connect(lg).connect(osc.frequency);
            lfo.start(t); lfo.stop(t + dur + 0.05);
          }
          osc.connect(mix);
          osc.start(t); osc.stop(t + dur + 0.05);
        }
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(1, t + 0.05);
        env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        mix.connect(fm).connect(env).connect(this.ch.voice);
        if ((p.breath || 0) > 2) this._breathNoise(t, dur * 0.9, 2600, 1500, 0.02 * p.breath, 1.3);
      } else {
        this._breathNoise(t, dur, rnd(500, 700), rnd(1600, 2200), 0.16 * (0.5 + I), rnd(0.9, 1.3));
      }
    }
    // Lifting is not an impact; keep the launch voice without an extra slap.
  }
}

/** 全局单例 */
export const puddingAudio = new PuddingAudio();
