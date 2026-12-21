/**
 * 背景音乐（BGM）控制器
 *
 * · 一段循环播放的曲子，进站时自动淡入，之后保持固定音量；
 * · 开关 / 音量都带淡入淡出（不是硬切）；
 * · 浏览器的自动播放限制：第一次播放通常要等用户点一下页面，
 *   被拒绝时挂一个一次性手势监听，用户一碰就接上；
 * · 开关状态记在 localStorage，下次进站沿用；
 * · 额外提供一个「电平」给场景里的音箱做律动：WebAudio 分析器可用时用真实波形，
 *   不可用时退回缓慢起伏的呼吸值，不会假装有节奏。
 *
 * 【第 2 版·为什么音量改由 <audio> 元素自己控】
 *   旧版把音乐接进 AudioContext，用 GainNode 控音量。
 *   问题是 AudioContext 在没有用户手势时会一直 suspended：
 *   元素明明在播，声音却全被卡在已经挂起、不输出的上下文里 —— 听起来就是"完全没有 BGM"。
 *   现在改成：音量直接调 element.volume（永远不会被挂起），
 *   AudioContext 只在它真的 running 之后才把元素接进去，接进去只是为了拿波形喂音箱。
 *
 * 【第 3 版·两段式起播】
 *   加载遮罩一撤就小声起播（正常音量的 0.35 档，淡入 0.45 秒），
 *   等镜头落位再升到正常音量 —— 之间不再是一段死寂。
 *   对外两个入口：startEarly() 立刻低调起播 / rampToFull(seconds) 平滑升到满。
 *   用户关掉开关（localStorage 记着）时 startEarly() 什么都不做，也不会自己又打开。
 */

const STORAGE_KEY = 'pudding_bgm';

/** 加载完成那一档：正常音量的 35%，有声音但不抢戏 */
const EARLY_VOLUME = 0.35;
/** 小声起播的淡入秒数（短一点，遮罩一撤就听得见） */
const EARLY_FADE = 0.45;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 最近一次 createBgm() 建出来的实例（main.js 只建一个），给模块级 startEarly/rampToFull 用 */
let active = null;

export function createBgm({
  url = './assets/audio/mian_uwu.m4a',
  volume = 55,            // 0–100，默认 55
  fadeIn = 3.2,           // 进站淡入秒数
  fadeOut = 0.85,         // 关闭淡出秒数
  storageKey = STORAGE_KEY,
} = {}) {
  const state = {
    enabled: true,
    playing: false,
    muted: false,        // 跟随「音效总开关」
    volume: clamp(Number(volume) || 0, 0, 100),
    level: 0,
    pendingStart: false,
    early: false,        // 还在「加载完成→落位」这一段：音量只给 0.35 档
    disposed: false,
  };

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'off') state.enabled = false;
    const savedVol = parseInt(localStorage.getItem(`${storageKey}_vol`), 10);
    if (Number.isFinite(savedVol)) state.volume = clamp(savedVol, 0, 100);
  } catch (e) { /* 隐私模式读不到就算了 */ }

  const element = new Audio();
  element.loop = true;
  element.preload = 'auto';
  element.playsInline = true;
  element.volume = 0;
  element.src = url;
  element.addEventListener('error', () => { state.playing = false; state.pendingStart = false; });

  let ctx = null;
  let analyser = null;
  let data = null;
  let graphConnected = false;
  let fadeRaf = 0;
  let gestureOff = null;
  const listeners = new Set();

  const notify = () => { for (const fn of listeners) fn(state); };

  /** 0–100 → 元素音量（0.55 作为 100% 的上限，留出余量） */
  const targetVolume = () => (state.muted ? 0 : (state.volume / 100) * 0.55);
  /** 当前阶段该到多少：小声阶段只有正常音量的 35% */
  const stageVolume = () => targetVolume() * (state.early ? EARLY_VOLUME : 1);

  function fadeTo(value, seconds) {
    if (state.disposed) return;
    cancelAnimationFrame(fadeRaf);
    const from = element.volume;
    const to = clamp(value, 0, 1);
    const ms = Math.max(50, seconds * 1000);
    const start = performance.now();
    const step = (now) => {
      const u = clamp((now - start) / ms, 0, 1);
      // 缓入缓出，结尾不会突然"咔"一下
      const k = u * u * (3 - 2 * u);
      try { element.volume = from + (to - from) * k; } catch (e) { /* 已销毁 */ }
      if (u < 1 && !state.disposed) fadeRaf = requestAnimationFrame(step);
    };
    fadeRaf = requestAnimationFrame(step);
  }

  function ensureContext() {
    if (ctx || state.disposed) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      data = new Uint8Array(analyser.fftSize);
    } catch (e) {
      ctx = null; analyser = null; data = null;
    }
    return ctx;
  }

  /**
   * 把元素接进 WebAudio 图（只为了拿波形）。
   * 必须等 ctx 是 running 才接：否则音乐会走一条不发声的链路。
   */
  function connectGraph() {
    if (graphConnected || state.disposed) return graphConnected;
    if (!ensureContext()) return false;
    if (ctx.state !== 'running') return false;
    try {
      const source = ctx.createMediaElementSource(element);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      graphConnected = true;
    } catch (e) {
      graphConnected = false;
    }
    return graphConnected;
  }

  async function tryResumeContext() {
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    try { await ctx.resume(); } catch (e) { /* 还没拿到手势 */ }
    return ctx.state === 'running';
  }

  async function startPlayback() {
    if (state.disposed || !state.enabled || state.muted) return false;
    if (state.playing) {
      // 已经在放着：如果还停在「加载小声档」，说明镜头到位了（老调用点会在这时喊 start()），
      // 顺着升到正常音量 —— 这样 main.js 一行都不用改也能收尾。
      if (state.early) {
        state.early = false;
        fadeTo(targetVolume(), fadeIn);
        notify();
      }
      return true;
    }
    ensureContext();
    const wasRunning = await tryResumeContext();
    if (wasRunning) connectGraph();
    try {
      element.volume = 0;
      await element.play();
    } catch (error) {
      state.pendingStart = true;
      ensureGestureUnlock();
      return false;
    }
    state.pendingStart = false;
    state.playing = true;
    fadeTo(stageVolume(), state.early ? EARLY_FADE : fadeIn);
    notify();
    return true;
  }

  /**
   * 加载完成就小声起播（正常音量的 0.35 档）。
   * · 不要求用户先动手：能直接播就直接播；
   * · 被自动播放策略拦下时不抛错、不报警，记下 pendingStart，等第一次手势自动补播；
   * · 用户上次关掉了开关（或音效总开关关着）就什么都不做 —— 也不会自己把它打开；
   * · 重复调用是安全的：已经在播就只是确保音量在「小声档」，不会来回抖。
   */
  async function startEarly() {
    if (state.disposed) return false;
    if (!state.enabled || state.muted) return false;
    state.early = true;
    if (state.playing) {
      // 已经放着了（例如「减少动态效果」时早就起播）：只把音量压回小声档。
      // 已经在档位上了就什么都不做，被每帧调一次也不会抖。
      if (Math.abs(element.volume - stageVolume()) > 0.004) fadeTo(stageVolume(), 0.35);
      notify();
      return true;
    }
    ensureContext();
    if (await tryResumeContext()) connectGraph();
    try {
      element.volume = 0;
      await element.play();
    } catch (error) {
      // 自动播放被拦：安静地等第一次手势，用户一碰就走同一套小声逻辑
      state.pendingStart = true;
      ensureGestureUnlock();
      notify();
      return false;
    }
    state.pendingStart = false;
    state.playing = true;
    element.volume = 0;
    fadeTo(stageVolume(), EARLY_FADE);
    notify();
    return true;
  }

  /**
   * 从当前音量平滑升到正常音量（默认 2.5 秒），不硬切。
   * 如果这时候还没在播（加载那段被拦下来了），就先按正常档补播。
   */
  async function rampToFull(seconds = 2.5) {
    if (state.disposed) return false;
    const secs = Math.max(0.1, Number(seconds) || 0);
    state.early = false;
    if (!state.enabled || state.muted) { notify(); return false; }
    if (!state.playing) {
      const started = await startPlayback();
      if (!started) return false;
    }
    fadeTo(targetVolume(), secs);
    notify();
    return true;
  }

  async function stopPlayback(seconds = fadeOut) {
    if (!state.playing && element.paused) {
      state.playing = false;
      notify();
      return;
    }
    fadeTo(0, seconds);
    state.playing = false;
    notify();
    const wait = seconds * 1000 + 60;
    window.setTimeout(() => {
      if (state.disposed || state.playing) return;
      try { element.pause(); } catch (e) { /* 已暂停 */ }
      state.level = 0;
    }, wait);
  }

  async function setEnabled(on) {
    state.enabled = Boolean(on);
    try { localStorage.setItem(storageKey, state.enabled ? 'on' : 'off'); } catch (e) { /* 忽略 */ }
    // 用户亲手打开 = 他要正常音量，不再停留在「加载小声档」
    if (state.enabled) { state.early = false; await startPlayback(); }
    else await stopPlayback();
    notify();
  }

  function toggle() { return setEnabled(!state.enabled); }

  function setVolume(v) {
    state.volume = clamp(Number(v) || 0, 0, 100);
    try { localStorage.setItem(`${storageKey}_vol`, String(Math.round(state.volume))); } catch (e) { /* 忽略 */ }
    if (state.playing) fadeTo(stageVolume(), 0.35);
  }

  /** 「音效总开关」关掉时音乐也一起静音，但记住用户原本的选择 */
  async function setMuted(muted) {
    const next = Boolean(muted);
    if (next === state.muted) return;
    state.muted = next;
    if (state.muted) await stopPlayback(0.5);
    else if (state.enabled) {
      // 还停在「加载小声档」就按小声档接回来，不突然开到满
      if (state.early) await startEarly();
      else await startPlayback();
    }
  }

  let silentFor = 0;
  let clock = 0;

  function updateLevel(dt) {
    clock += dt;
    let next = 0;
    let live = false;
    if (graphConnected && analyser && state.playing) {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 2) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / (data.length / 2));
      // 音乐的 RMS 本来就小（安静段只有 0.005 上下），直接乘常数会让音箱几乎不动；
      // 用一条软压曲线把 0.003–0.05 拉到 0.05–0.55 的可见区间。
      next = clamp(Math.pow(rms * 4.5, 0.62), 0, 1);
      live = next > 0.012;
      silentFor = live ? 0 : silentFor + dt;
    }
    // 拿不到波形（分析器还没接通 / 极少数系统）：退回缓慢呼吸，别让音箱僵着
    if (state.playing && !live && silentFor > 1.4) {
      next = 0.09 + 0.07 * Math.sin(clock * 2.1);
    }
    const rate = next > state.level ? 14 : 3.4;
    state.level += (next - state.level) * clamp(dt * rate, 0, 1);
    if (!state.playing) {
      silentFor = 0;
      if (state.level < 0.002) state.level = 0;
    }
    return state.level;
  }

  /** 一次性的「用户第一次碰页面」兜底：恢复上下文、接图、补播 */
  function ensureGestureUnlock() {
    if (gestureOff || state.disposed) return;
    const handler = () => {
      if (gestureOff) { gestureOff(); gestureOff = null; }
      tryResumeContext().then((running) => {
        if (running) connectGraph();
        if (state.pendingStart && state.enabled && !state.muted) {
          // 加载那一段被拦下来的话，手势到达时补的也是「小声档」，不是直接满音量
          if (state.early) startEarly();
          else startPlayback();
        } else if (state.playing) {
          fadeTo(stageVolume(), 0.6);
        }
      });
    };
    document.addEventListener('pointerdown', handler, true);
    document.addEventListener('keydown', handler, true);
    document.addEventListener('touchstart', handler, true);
    // iOS Safari 只把 touchend / click 算作能解锁音频的用户手势，pointerdown/touchstart 常常不生效，
    // 所以补上这两个：第一次点一下屏幕任意处就会续播，而不是要再点一次音乐按钮。
    document.addEventListener('touchend', handler, true);
    document.addEventListener('click', handler, true);
    document.addEventListener('wheel', handler, { capture: true, passive: true });
    gestureOff = () => {
      document.removeEventListener('pointerdown', handler, true);
      document.removeEventListener('keydown', handler, true);
      document.removeEventListener('touchstart', handler, true);
      document.removeEventListener('touchend', handler, true);
      document.removeEventListener('click', handler, true);
      document.removeEventListener('wheel', handler, { capture: true });
    };
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function dispose() {
    state.disposed = true;
    cancelAnimationFrame(fadeRaf);
    gestureOff?.();
    gestureOff = null;
    try { element.pause(); } catch (e) { /* 忽略 */ }
    element.removeAttribute('src');
    try { element.load(); } catch (e) { /* 忽略 */ }
    if (ctx) { try { ctx.close(); } catch (e) { /* 忽略 */ } }
    ctx = null; analyser = null; data = null; graphConnected = false;
    listeners.clear();
    if (active === api) active = null;
  }

  const api = {
    element,
    get enabled() { return state.enabled; },
    get playing() { return state.playing; },
    get level() { return state.level; },
    get volume() { return state.volume; },
    get muted() { return state.muted; },
    get early() { return state.early; },
    /** 当前阶段的目标音量（小声档 = 正常音量 × 0.35），测试用它核对档位 */
    get stageVolume() { return stageVolume(); },
    /** 正常音量（满档），测试用它算比值 */
    get fullVolume() { return targetVolume(); },
    get earlyFactor() { return EARLY_VOLUME; },
    get ctxState() { return ctx ? ctx.state : 'none'; },
    get graphConnected() { return graphConnected; },
    state,
    start: startPlayback,
    startEarly,
    rampToFull,
    ready: ensureGestureUnlock,
    toggle,
    setEnabled,
    setVolume,
    setMuted,
    updateLevel,
    onChange,
    dispose,
  };

  active = api;
  return api;
}

/**
 * 模块级入口：作用在最近一次 createBgm() 建出来的实例上。
 * main.js 只建一个，所以接线时不需要先拿实例：
 *   import { startEarly, rampToFull } from './bgm.js';
 */

/** 加载完成时立刻小声起播；被自动播放策略拦下时静默等待第一次手势 */
export function startEarly() {
  return active ? active.startEarly() : Promise.resolve(false);
}

/** 从当前音量平滑升到正常音量（默认 2.5 秒）；没在播就先按正常档补播 */
export function rampToFull(seconds = 2.5) {
  return active ? active.rampToFull(seconds) : Promise.resolve(false);
}

/** 排查用：拿到当前实例（可能是 null） */
export function currentBgm() {
  return active;
}
