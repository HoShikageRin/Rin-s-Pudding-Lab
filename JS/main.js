import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { attribute, texture, uv, uniform, bumpMap } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { i18nData } from './i18n.js?v=dual-1';
import { SCENE_PRESETS, findScenePreset } from './scene.presets.js';
import { initSettingsTips } from './settings.tips.js';
import { puddingAudio } from './audio.js';
import { VOICE_PROFILES, VOICE_DEFAULTS } from './voice.profiles.js';
import { SPEECH_LINES, SPEECH_CATEGORIES, speechPool } from './lines.js';
import { EXTRA_KAOMOJI_BY_FACE, EXTRA_KAOMOJI_BY_CAT, extraSpeechPool } from './lines.extra.js';
import { arrivalGreetingPool, ARRIVAL_KAOMOJI } from './arrival.greetings.js';
import { windowReactionPool, WINDOW_REACTION_PRESETS } from './window.reactions.js';
import { createWindowFireworks, WINDOW_SCENE_STYLES } from './scene.fireworks.js';
import { createGlobalOutline } from './outline.pass.js';
import {
  EXPRESSION_PRESETS,
  EYE_STYLES,
  MOUTH_STYLES,
  BROW_STYLES,
  DEFAULT_FACE_STATE,
  FACE_THUMB_CROP,
  CLOSED_EYES, canFollowEyes, blushStrength,
  GLASSES_STYLES,
  EXTRA_STYLES,
  BLUSH_STYLES,
  ACCESSORY_STYLES,
  HIGHLIGHT_STYLES,
  renderHighlightPreview,
  LASH_STYLES,
  PATTERN_STYLES,
  EXPRESSION_CATEGORIES,
  getPreset,
  renderFace,
  localized,
  drawItemThumbnail,
} from './emotion.js?v=sweets-3';
import { PATTERN_LIST, drawWrapPattern } from './pattern.wrap.js';
import { attachSurfaceDecal, buildLatheProfile } from './decowrap.js';
import { applyDerivedMapsToScene, refreshDerivedMaps } from './surface.maps.js';
import { buildEars } from './ears.js';
import { PlateGlue } from './plate.glue.js';
import { jellyProfile, earSurfaceOffset, applyMoldFlutes } from './body.shapes.js';
import { PROP_STYLES, propStyle } from './props.js';
import { PropsScene } from './props.scene.js';
import { CausticPass } from './caustics.js';
import { createPlateAppearance } from './plate.appearance.js';
import { makePlateGeometry } from './plate.model.js';
import { buildRoom, ROOM } from './scene.room.js';
import { ROOM_BOUNDS, WINDOW, DOOR } from './scene.room.config.js';
import { buildRoomDecor } from './scene.decor.js';
import { createRoomSpeaker } from './scene.speaker.js';
import { createWindowVeil } from './scene.window.veil.js';
import { createBgm, startEarly as startBgmEarly, rampToFull as rampBgmToFull } from './bgm.js';
import { batchStaticRoomDecor } from './scene.decor.batch.js';
import { startJellyEntrance, updateJellyEntrance, centerJellyEntrance, cancelJellyEntrance } from './entrance.js';
import { EntranceEffects } from './entrance.effects.js';
import { JellyEffects } from './jelly.effects.js?v=sweets-3';
import { GrabSweatEffects } from './grab.sweat.effects.js';
import { makeLitOverlayMaterial } from './overlay.material.js';
import { createWindowLight } from './scene.windowlight.js';
import { createCurtains } from './scene.curtain.js';
import { createAmbientTransmission } from './ambient.transmission.js';
import { LandingEffects } from './landing.effects.js';
import { WetFootprints } from './wet.footprints.js';
import { buildDoorUnit } from './scene.door.js';
import { buildYardUnit } from './scene.yard.js';
import { createDoorIntro } from './scene.intro.js?v=walk-1';
import { enhanceEmojiSelect, enhanceEmojiSelects, refreshEmojiSelects } from './ui.emoji.select.js';
import { createJellyFillings } from './jelly.fillings.js?v=sweets-3';

window.addEventListener('error', function(e) {
    const errDiv = document.createElement('div');
    errDiv.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);background:red;color:white;padding:10px;z-index:9999;font-size:12px;border-radius:5px;';
    errDiv.innerText = "JS报错: " + e.message;
    document.body.appendChild(errDiv);
});

// ==========================================
// 多语言管理逻辑
// ==========================================
import { initPhotoFilters } from './photo.filters.js';
let photoFilters;
let currentLang = localStorage.getItem('pudding_lang') || 'zh-CN';
let dynamicFaceStatusKey = 'face_status_none';
let entranceFace = null;
let arrivalGreeting = null;
let windowFaceReaction = null;
// 窗外小景（烟花 / 樱花 / 萤火 / 许愿灯）：房间建好后赋值，见 buildRoom 之后
let windowScenes = null;

function t(key) {
  return i18nData[currentLang][key] || key;
}

/** 按钮文案跟着「演出场景」下拉走（烟花/樱花/萤火/许愿灯各有自己的动词） */
function syncWindowSceneButton() {
  const select = document.getElementById('windowSceneStyle');
  const button = document.getElementById('windowSceneLaunch');
  if (!button) return;
  const key = `window_${select ? select.value : 'fireworks'}_launch`;
  button.setAttribute('data-i18n', key);
  button.textContent = t(key);
}

function updateLanguage(lang) {
  currentLang = lang;
  photoFilters?.translate(lang);
  localStorage.setItem('pudding_lang', lang);
  const dict = i18nData[lang];
  document.documentElement.lang = lang;
  for (const [hook, attribute] of [['data-i18n-title','title'],['data-i18n-aria-label','aria-label']]) {
    document.querySelectorAll(`[${hook}]`).forEach(el=>{
      const text=dict[el.getAttribute(hook)];
      if(text)el.setAttribute(attribute,text);
    });
  }

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) {
      if (el.tagName === 'OPTGROUP') {
        el.label = dict[key];
      } else if (key === 'main_title' || key === 'sign_text') {
        el.innerHTML = dict[key];
      } else {
        el.textContent = dict[key];
      }
    }
  });

  const hudRenderer = document.getElementById('hudRenderer');
  if(hudRenderer)hudRenderer.textContent=currentRendererLabel();
  const statusEl = document.getElementById('faceUploadStatus');
  if (statusEl) statusEl.textContent = t(dynamicFaceStatusKey);

  if (typeof refreshFaceLanguage === 'function') refreshFaceLanguage();
  if (typeof refreshCuteMotionUI === 'function') refreshCuteMotionUI();
  // 场景道具的目录 / 列表文案也跟着语言走
  if (typeof refreshPropGrid === 'function') {
    refreshPropGrid();
    refreshPropList();
  }
  // 台词跟着界面语言走：切到英文就说英文台词
  if (typeof hideSpeechBubble === 'function') hideSpeechBubble();
  // 窗外小景的按钮文案是代码里按场景拼的，不走 data-i18n
  syncWindowSceneButton();
  refreshWindowFaceChoices();
  // 单指行为开关的文案也跟着语言走（它带 data-i18n，这里重设一次键）
  if (typeof applyCameraFingerMode === 'function') applyCameraFingerMode();
  // 截图/录制的状态栏是代码里自己写的文案，不走 data-i18n，得单独重画
  if (typeof refreshCaptureStatus === 'function') refreshCaptureStatus();
  // 自绘下拉的选项文案来自原生 option，语言变了要跟着重建
  refreshEmojiSelects();
}

/** 语言切换后重建表情相关文案（表情 UI 就绪后才生效） */
function refreshFaceLanguage() {
  if (!faceUIReady) return;
  buildExpressionGrid();
  fillStyleSelect(eyeStyleSelect, EYE_STYLES, 'expr_auto_eye');
  fillStyleSelect(mouthStyleSelect, MOUTH_STYLES, 'expr_auto_mouth');
  fillStyleSelect(browStyleSelect, BROW_STYLES, 'expr_auto_brow');
  initGlassesAndEffectUI();
  faceStyleSelectsSync();
  updateFaceStatus();
}

/** 卖萌小动作的附加控件（表情切换 / 逐条自由搭配 / 音效）跟着语言和 Config 状态刷新 */
function refreshCuteMotionUI() {
  const exprSelect = document.getElementById('cuteMotionExprSelect');
  if (exprSelect) exprSelect.value = Config.cuteMotionExpr || 'off';
  const holdSlider = document.getElementById('sliderCuteExprHold');
  const holdVal = document.getElementById('valCuteExprHold');
  if (holdSlider) {
    holdSlider.value = String(Number.isFinite(Config.cuteMotionExprHold) ? Config.cuteMotionExprHold : 1.5);
    if (holdVal) holdVal.textContent = `${(Number(holdSlider.value) || 1.5).toFixed(1)}s`;
  }
  const sfxSelect = document.getElementById('cuteMotionSfxSelect');
  if (sfxSelect) sfxSelect.value = Config.cuteMotionSfx || 'auto';
  const volSlider = document.getElementById('sliderCuteSfxVol');
  const volVal = document.getElementById('valCuteSfxVol');
  if (volSlider) {
    volSlider.value = String(Math.round((Config.cuteMotionSfxVol == null ? 0.7 : Config.cuteMotionSfxVol) * 100));
    if (volVal) volVal.textContent = volSlider.value;
  }
  const mode = Config.cuteMotionExpr || 'off';
  // 自由变换：动作发生时临时替换 眼型 / 嘴型 / 眉毛（各自可跟随预设）
  const freeWrap = document.getElementById('cuteExprFreeWrap');
  if (freeWrap) {
    freeWrap.style.display = mode === 'free' ? 'block' : 'none';
    if (mode === 'free') {
      if (!Config.cuteExprFree || typeof Config.cuteExprFree !== 'object') Config.cuteExprFree = { eye: '', mouth: '', brow: '' };
      const bindFree = (id, styles, autoKey, key) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        fillStyleSelect(sel, styles, autoKey);
        sel.value = Config.cuteExprFree[key] || '';
        sel.onchange = () => {
          Config.cuteExprFree[key] = sel.value || '';
          if (FaceState.cuteReactTimer > 0 && FaceState.cuteReactFree && (Config.cuteMotionExpr || 'off') === 'free') {
            FaceState.cuteReactFree = { ...FaceState.cuteReactFree, [key]: sel.value || '' };
            redrawFace({ blink: 0, settle: false });
          }
        };
      };
      bindFree('cuteFreeEyeSelect', EYE_STYLES, 'expr_auto_eye', 'eye');
      bindFree('cuteFreeMouthSelect', MOUTH_STYLES, 'expr_auto_mouth', 'mouth');
      bindFree('cuteFreeBrowSelect', BROW_STYLES, 'expr_auto_brow', 'brow');
    }
  }
  const wrap = document.getElementById('cuteExprCustomWrap');
  if (!wrap) return;
  wrap.style.display = mode === 'custom' ? 'block' : 'none';
  if (mode !== 'custom') return;
  if (!Config.cuteExprCustom || typeof Config.cuteExprCustom !== 'object') Config.cuteExprCustom = {};
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let html = `<div style="opacity:0.75;font-size:11px;margin:2px 0 6px;">${esc(t('expr_cute_expr_custom_hint'))}</div>`;
  for (const kind of CUTE_MOTION_KINDS) {
    const cur = Config.cuteExprCustom[kind] || '';
    let opts = `<option value="">${esc(t('expr_cute_expr_none'))}</option>`;
    for (const p of EXPRESSION_PRESETS) {
      const label = localized(p.names, currentLang);
      opts += `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(label)}</option>`;
    }
    html += `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin:3px 0;font-size:12px;">`
      + `<label>${esc(t(`expr_cute_${kind}`))}</label>`
      + `<select data-cute-kind="${esc(kind)}" style="min-width:118px;flex:0 1 132px;">${opts}</select></div>`;
  }
  wrap.innerHTML = html;
  wrap.querySelectorAll('select[data-cute-kind]').forEach(sel => {
    sel.addEventListener('change', () => {
      const kind = sel.dataset.cuteKind;
      if (!Config.cuteExprCustom || typeof Config.cuteExprCustom !== 'object') Config.cuteExprCustom = {};
      if (sel.value) Config.cuteExprCustom[kind] = sel.value;
      else delete Config.cuteExprCustom[kind];
    });
  });
}

// ==========================================
// 基础配置与物理预设
// ==========================================
function pseudoNoise(x, y, z, t) {
    return Math.sin(x * 5 + t) * Math.cos(y * 5 + t) * Math.sin(z * 5 + t * 0.5);
}

const Config = {
  puddingScale: 1.0, heightScale: 1.0, plateScale: 1.0,
  bodyShape: 'dome',
  plateGlue: false,
  plateHeight: 0,               // 盘子高度偏移
  plateMaterial: 'ceramic',     // 盘子材质
  softness: 20, bounce: 50, effectRadius: 62, waveSpeed: 50,
  stiffnessBalance: 82, globalDeform: 0.72,
  compressionResistance: 84, // 抗压支撑：受压体积约束与剪切支撑共同生效
  // Water scales bulk and shear compliance; avoid multiplying several soft extremes.
  jellyWater: 23,
  // A softer surface around a supporting core, shared by all material presets.
  softLayerAmount: 0.55, softLayerFraction: 0.70,
  gravity: -35, isFixed: true,
  massScale: 1,
  dampingRatio: 0.48,
  shearThickening: false,
  plasticity: 0.0, plasticRecovery: 0, plasticMode: 'clay',
  pokeForce: 1.35,
  restitution: 0.28, friction: 0.38,
  gridDetail: 1.0,   // 网格精细度
  // 网格精细度可调范围 0.5~2.0（默认 1.0）
  // 物理网格拓扑：'grid' = 极坐标环 + Delaunay 顶盖/底盘；'delaunay' = 全身 3D Delaunay
  meshTopology: 'delaunay',
  stretchScale: 0.32, // 拉扯形变程度 0~1
  showMeshWire: false, // 显示物理网格线框（调试）
  flatLight: false,    // 关闭方向光/点光/阴影（绿幕模式）：只用均匀环境光照亮，便于抠像
  flatKeyLight: true,  // 绿幕模式下保留一盏不带阴影的弱方向光，让果冻仍有光泽
  // 戳击范围指示环（第 65 轮）：默认关。开着的时候鼠标停在果冻上会亮一圈粉圈，
  // 用来预判「这一下能压多大一块」；默认关掉，画面干净、也更像成片。
  showPokeRange: false,
  wetFootprints: true,
  wetColorMode: 'auto', wetColor: '#a9c9d1',
  propScale: 1.0,       // 道具大小
  propCollide: true,    // 道具是否参与软体碰撞
  autoFaceOnFall: true, // 坠落时自动切换表情
  // ---- 卖萌小动作（m49543，默认关闭）----
  // 开启后它会隔一阵自己轻轻弹一下 / 晃一下，全部走现有的果冻物理，
  // 不额外起一套动画：仍然是一次很小的接触脉冲，由 XPBD 解算、受盘子约束。
  cuteMotion: false,
  cuteMotionStyle: 'auto',  // auto = 跟着当前表情挑动作；也可选 24 种固定动作（bounce/sway/hop/slump/shake/squash 等）
  cuteMotionAmp: 1,         // 动作幅度倍率（0.4 ~ 1.6）
  cuteMotionFreq: 1,        // 动作频率倍率（0.5 ~ 2）
  // 动作发生时的表情切换：off=不换表情 / soft=预设·软萌日常 / drama=预设·夸张 / random=预设·随机 / custom=自由搭配
  cuteMotionExpr: 'soft',
  cuteMotionExprHold: 1.5,  // 表情停留秒数（0.3 ~ 5）
  cuteExprCustom: {},       // custom 模式：动作 kind → 表情 presetId（空字符串 = 不换表情）
  cuteExprFree: { eye: '', mouth: '', brow: '' }, // free 模式：动作时临时替换的五官（空 = 跟随预设）
  cuteMotionSfx: 'auto',    // 动作音效：auto=跟着动作自动配 / off / bubble / bell / squish / chime / drum / pop / boing / twinkle / marimba / harp / blip / splash / clink / whoosh / woodblock / frog / kiss / purr / random
  cuteMotionSfxVol: 0.7,    // 动作音效音量（0 ~ 1）
  sfxMaster: true,      // 音效总开关
  sfxSlap: true,        // 拍击声
  sfxVoice: true,       // 角色声
  sfxIdleMode: "auto",
  sfxIdle: true,        // 待机音
  sfxAmbient: true,     // 环境音（窗帘、房间里的细碎声响）
  sfxWindow: true,      // 窗外演出音效
  sfxSlapVol: 0.8,
  sfxVoiceVol: 0.75,
  sfxIdleVol: 0.8,
  sfxAmbientVol: 0.6,
  sfxWindowVol: 0.7,
  sfxIdleRate: 0.5,     // 待机音频率：0 = 从不主动出声
  sfxPitch: 1.0,        // 角色音音调（0.05x ~ 3.0x，基准 1.0）
  sfxVoiceDelay: 0.12,  // 角色声相对拍击声的延后（秒）

  // ---- 台词气泡（默认开启）----
  windowSpeechReact: true, windowFaceReact: true,
  windowFacePresets: {fireworks:"", petals:"", fireflies:"", lanterns:"", newyear:"", christmas:"", valentine:"", birthday:""},
  speechOn: true,      // 开了之后待机 / 揪起 / 戳击都会说
  speechRate: 0.45,     // 说话密度：0 = 只在被动时回应，1 = 很爱自言自语
  speechHold: 0.5,      // 气泡停留：0 = 念完就走，1 = 多留四秒
  voiceSpeed: 0.8,      // 说话语速倍率：1 = 原来速度，默认放慢到 0.8（m50160）

  // ---- 透光（第 37 轮，按参考站 jelly.scottsun.io 的果冻材质换算过来）----
  // 参考站的果冻是 transmission 1 / thickness 0.035 / ior 1.35 / dispersion 0.025 /
  // attenuationDistance 0.035（那边单位是米，果冻高约 0.2m）。按我们这边果冻高约
  // 3.8 个单位换算（≈19 倍）→ thickness ≈ 0.7、attenuationDistance ≈ 0.7。
  // 之前 thickness 3.0 太厚，光穿过去基本被吃光，所以看着是一块不透明的白团。
  transmission: 0.95, clearcoat: 0.42,
  roughness: 0.085, metalness: 0.0,
  ior: 1.35, thickness: 0.7,
  dispersion: 0.03,          // 色散：边缘析出彩虹
  attenuationDistance: 0.55,
  attenuationColor: new THREE.Color('#ff9999'),
  iridescence: 0.0, iridescenceIOR: 1.3,
  sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5,
  
  styleType: 'realistic',
  outlineEnabled: true,
  colorOutline: new THREE.Color('#222222'),
  outlineThickness: 3,

  // ---- 果冻内馅（纯视觉填充物，绑定在胶体四面体上随形变一起动）----
  // 默认全关；界面用勾选框自由搭配（可多选）
  fillingTypes: {
    pearl: false, boba: false, redbean: false, nata: false, strawberry: false,
    halfStrawberry: false, halfPeach: false, heart: false, star: false, flower: false,
    bunny: false, bear: false, paw: false, donut: false, macaron: false, matcha: false, pudding: false, cookie: false, candy: false, dango: false, cherry: false, blueberry: false,
  },
  fillingDensity: 55,     // 0~100，映射到内馅数量
  fillingScale: 100,      // 50~160（%），内馅大小
  fillingInertiaOn: true, // 内馅惯性晃动开关
  fillingInertia: 100,    // 0~250（%）惯性幅度

  physicsEngine: 'xpbd',
  solidEarsFollow: false,
  colorMode: 'gradient', solidColor: new THREE.Color('#FFAAC4'),
  colorBody: new THREE.Color('#FFF8F0'),
  colorTop: new THREE.Color('#D32F2F'),
  colorEars: new THREE.Color('#FFB6C1'),
  colorEarInner: new THREE.Color('#F7C6D2'),
  gradientPos: 0.5,
  gradientRange: 0.3,
  faceTexture: null, faceScale: 3.0, faceX: 0, faceY: 0,

  // ---- 摇晃盘子（第 34 轮）----
  // 开 = 一直摇；关 = 停。「摇一下」按钮走一次性计时，和这个开关互不影响。
  plateShake: false,
  plateShakeAmp: 0.35,    // 盘面振幅（世界单位，约 = 果冻半径的 1/10）
  plateShakeFreq: 2.6,    // 摇动频率（Hz）—— 越接近果冻固有频率，共振越明显
  plateShakeDur: 2.5      // 「摇一下」持续多久（秒）
};

// Soft-body feel presets. All materials share the same gravity and poke input,
// so apparent softness is not manufactured by changing the interaction force.
// Values are artistic XPBD calibrations, not measured material constants.
const PhysicsPresets = {
  balancedJelly: { softness: 38, compressionResistance: 80, stiffnessBalance: 78, dampingRatio: 0.46, jellyWater: 23, stretchScale: 0.34, globalDeform: 0.7, restitution: 0.27, friction: 0.38, waveSpeed: 52, softLayerAmount: 0.55, softLayerFraction: 0.7, plasticity: 0, bounce: 52, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  bouncySlime: { softness: 46, compressionResistance: 80, stiffnessBalance: 73, dampingRatio: 0.27, jellyWater: 28, stretchScale: 0.51, globalDeform: 0.82, restitution: 0.48, friction: 0.32, waveSpeed: 58, softLayerAmount: 0.48, softLayerFraction: 0.76, plasticity: 0, bounce: 72, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  firmGummy: { softness: 24, compressionResistance: 91, stiffnessBalance: 89, dampingRatio: 0.44, jellyWater: 12, stretchScale: 0.18, globalDeform: 0.52, restitution: 0.22, friction: 0.42, waveSpeed: 67, softLayerAmount: 0.42, softLayerFraction: 0.58, plasticity: 0, bounce: 58, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  pudding: { softness: 49, compressionResistance: 76, stiffnessBalance: 72, dampingRatio: 0.64, jellyWater: 32, stretchScale: 0.35, globalDeform: 0.82, restitution: 0.1, friction: 0.44, waveSpeed: 39, softLayerAmount: 0.65, softLayerFraction: 0.78, plasticity: 0, bounce: 32, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  dough: { softness: 60, compressionResistance: 70, stiffnessBalance: 66, dampingRatio: 0.84, jellyWater: 18, stretchScale: 0.54, globalDeform: 0.9, restitution: 0.03, friction: 0.72, waveSpeed: 28, softLayerAmount: 0.3, softLayerFraction: 0.82, plasticity: 0.7, plasticRecovery: 0, bounce: 18, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  rubberBall: { softness: 42, compressionResistance: 91, stiffnessBalance: 84, dampingRatio: 0.22, jellyWater: 0, stretchScale: 0.3, globalDeform: 0.68, restitution: 0.66, friction: 0.48, waveSpeed: 78, softLayerAmount: 0.25, softLayerFraction: 0.45, plasticity: 0, bounce: 85, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  waterBalloon: { softness: 53, compressionResistance: 86, stiffnessBalance: 70, dampingRatio: 0.42, jellyWater: 40, stretchScale: 0.5, globalDeform: 0.9, restitution: 0.16, friction: 0.3, waveSpeed: 43, softLayerAmount: 0.4, softLayerFraction: 0.82, plasticity: 0, bounce: 46, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  jellyfish: { softness: 60, compressionResistance: 75, stiffnessBalance: 65, dampingRatio: 0.62, jellyWater: 43, stretchScale: 0.6, globalDeform: 0.98, restitution: 0.06, friction: 0.3, waveSpeed: 30, softLayerAmount: 0.58, softLayerFraction: 0.85, plasticity: 0, bounce: 25, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  balloon: { softness: 57, compressionResistance: 88, stiffnessBalance: 72, dampingRatio: 0.32, jellyWater: 0, stretchScale: 0.44, globalDeform: 0.83, restitution: 0.43, friction: 0.28, waveSpeed: 63, softLayerAmount: 0.2, softLayerFraction: 0.86, plasticity: 0, bounce: 65, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  marshmallow: { softness: 68, compressionResistance: 65, stiffnessBalance: 65, dampingRatio: 0.8, jellyWater: 8, stretchScale: 0.38, globalDeform: 0.92, restitution: 0.06, friction: 0.55, waveSpeed: 30, softLayerAmount: 0.7, softLayerFraction: 0.82, plasticity: 0.25, plasticRecovery: 0.35, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  konjac: { softness: 40, compressionResistance: 85, stiffnessBalance: 79, dampingRatio: 0.36, jellyWater: 25, stretchScale: 0.42, globalDeform: 0.72, restitution: 0.34, friction: 0.4, waveSpeed: 58, softLayerAmount: 0.48, softLayerFraction: 0.66, plasticity: 0, bounce: 62, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  jellyBean: { softness: 33, compressionResistance: 88, stiffnessBalance: 84, dampingRatio: 0.38, jellyWater: 16, stretchScale: 0.27, globalDeform: 0.6, restitution: 0.38, friction: 0.4, waveSpeed: 68, softLayerAmount: 0.55, softLayerFraction: 0.52, plasticity: 0, bounce: 66, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  mochi: { softness: 63, compressionResistance: 69, stiffnessBalance: 64, dampingRatio: 0.78, jellyWater: 24, stretchScale: 0.64, globalDeform: 0.96, restitution: 0.04, friction: 0.72, waveSpeed: 25, softLayerAmount: 0.42, softLayerFraction: 0.82, plasticity: 0.45, plasticRecovery: 0.12, bounce: 20, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  soyPudding: { softness: 55, compressionResistance: 72, stiffnessBalance: 68, dampingRatio: 0.72, jellyWater: 35, stretchScale: 0.4, globalDeform: 0.9, restitution: 0.06, friction: 0.46, waveSpeed: 32, softLayerAmount: 0.7, softLayerFraction: 0.82, plasticity: 0, bounce: 25, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  agarJelly: { softness: 34, compressionResistance: 87, stiffnessBalance: 83, dampingRatio: 0.48, jellyWater: 24, stretchScale: 0.23, globalDeform: 0.6, restitution: 0.18, friction: 0.4, waveSpeed: 62, softLayerAmount: 0.38, softLayerFraction: 0.58, plasticity: 0, bounce: 44, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  plushCotton: { softness: 84, compressionResistance: 62, stiffnessBalance: 60, dampingRatio: 0.8, jellyWater: 0, stretchScale: 0.34, globalDeform: 1.0, restitution: 0.06, friction: 0.67, waveSpeed: 30, softLayerAmount: 0.72, softLayerFraction: 0.8, plasticity: 0.12, plasticRecovery: 0.6, bounce: 22, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  plushFirm: { softness: 66, compressionResistance: 78, stiffnessBalance: 74, dampingRatio: 0.68, jellyWater: 0, stretchScale: 0.22, globalDeform: 0.84, restitution: 0.12, friction: 0.62, waveSpeed: 45, softLayerAmount: 0.5, softLayerFraction: 0.63, plasticity: 0, bounce: 38, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  plushMemory: { softness: 92, compressionResistance: 55, stiffnessBalance: 55, dampingRatio: 0.96, jellyWater: 0, stretchScale: 0.28, globalDeform: 1.08, restitution: 0.02, friction: 0.74, waveSpeed: 18, softLayerAmount: 0.62, softLayerFraction: 0.82, plasticity: 0.55, plasticRecovery: 0.3, bounce: 10, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  plushBeanbag: { softness: 96, compressionResistance: 48, stiffnessBalance: 50, dampingRatio: 0.9, jellyWater: 0, stretchScale: 0.44, globalDeform: 1.12, restitution: 0.02, friction: 0.8, waveSpeed: 24, softLayerAmount: 0.25, softLayerFraction: 0.88, plasticity: 0.35, plasticRecovery: 0.08, bounce: 14, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  puttyClay: { softness: 70, compressionResistance: 65, stiffnessBalance: 62, dampingRatio: 0.9, jellyWater: 12, stretchScale: 0.65, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0.95, plasticRecovery: 0, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  slowGel: { softness: 65, compressionResistance: 73, stiffnessBalance: 65, dampingRatio: 0.85, jellyWater: 28, stretchScale: 0.58, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0.7, plasticRecovery: 0.1, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  memoryFoam: { softness: 88, compressionResistance: 57, stiffnessBalance: 58, dampingRatio: 0.96, jellyWater: 0, stretchScale: 0.32, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0.8, plasticRecovery: 0.18, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  loosePlush: { softness: 92, compressionResistance: 50, stiffnessBalance: 52, dampingRatio: 0.92, jellyWater: 0, stretchScale: 0.42, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0.55, plasticRecovery: 0.06, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  softSilicone: { softness: 52, compressionResistance: 85, stiffnessBalance: 78, dampingRatio: 0.48, jellyWater: 0, stretchScale: 0.38, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0, plasticRecovery: 0, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
  custardSoft: { softness: 59, compressionResistance: 70, stiffnessBalance: 66, dampingRatio: 0.78, jellyWater: 32, stretchScale: 0.4, globalDeform: .95, restitution: .04, friction: .65, waveSpeed: 30, softLayerAmount: .55, softLayerFraction: .78, plasticity: 0.25, plasticRecovery: 0.4, bounce: 24, gravity: -35, effectRadius: 60, pokeForce: 1.25 },
};

const MaterialPresets = {
  clearJelly: { transmission: 0.85, clearcoat: 0.6, roughness: 0.05, metalness: 0.0, ior: 1.33, thickness: 4.0, attenuationDistance: 2.0, attenuationColor: new THREE.Color('#ffe8ee'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  milkPudding: { transmission: 0.15, clearcoat: 0.8, roughness: 0.25, metalness: 0.0, ior: 1.45, thickness: 2.0, attenuationDistance: 0.8, attenuationColor: new THREE.Color('#fff2e0'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.1, sheenColor: new THREE.Color('#fff5eb'), sheenRoughness: 0.6 },
  caramel: { transmission: 0.3, clearcoat: 1.0, roughness: 0.15, metalness: 0.0, ior: 1.5, thickness: 3.0, attenuationDistance: 0.6, attenuationColor: new THREE.Color('#d4883a'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  frostedJelly: { transmission: 0.6, clearcoat: 0.3, roughness: 0.45, metalness: 0.0, ior: 1.4, thickness: 3.5, attenuationDistance: 1.5, attenuationColor: new THREE.Color('#f0e8ff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  glass: { transmission: 1.0, clearcoat: 1.0, roughness: 0.02, metalness: 0.0, ior: 1.5, thickness: 0.3, attenuationDistance: 5.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  carPaint: { transmission: 0.0, clearcoat: 1.0, roughness: 0.35, metalness: 0.85, ior: 1.5, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  silk: { transmission: 0.0, clearcoat: 0.0, roughness: 0.6, metalness: 0.0, ior: 1.4, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 1.0, sheenColor: new THREE.Color('#ffd9e8'), sheenRoughness: 0.35 },
  iridescent: { transmission: 0.75, clearcoat: 0.5, roughness: 0.05, metalness: 0.0, ior: 1.35, thickness: 2.5, attenuationDistance: 2.0, attenuationColor: new THREE.Color('#c8e6ff'), iridescence: 1.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  rubber: { transmission: 0.0, clearcoat: 0.05, roughness: 0.75, metalness: 0.0, ior: 1.45, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  ceramic: { transmission: 0.0, clearcoat: 0.9, roughness: 0.1, metalness: 0.0, ior: 1.55, thickness: 1.5, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  honeyJelly: { transmission: 0.7, clearcoat: 0.9, roughness: 0.08, metalness: 0.0, ior: 1.42, thickness: 5.0, attenuationDistance: 3.0, attenuationColor: new THREE.Color('#ffb84d'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.1, sheenColor: new THREE.Color('#ffe3a3'), sheenRoughness: 0.4 },
  sakuraMochi: { transmission: 0.12, clearcoat: 0.4, roughness: 0.55, metalness: 0.0, ior: 1.4, thickness: 1.5, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffd6e2'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.6, sheenColor: new THREE.Color('#ffc2d6'), sheenRoughness: 0.55 },
  pearl: { transmission: 0.35, clearcoat: 1.0, roughness: 0.12, metalness: 0.15, ior: 1.6, thickness: 1.5, attenuationDistance: 1.2, attenuationColor: new THREE.Color('#f0e6ff'), iridescence: 0.75, iridescenceIOR: 1.45, sheen: 0.4, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.3 },
  gummyBear: { transmission: 0.95, clearcoat: 0.42, roughness: 0.085, metalness: 0.0, ior: 1.35, thickness: 0.7, attenuationDistance: 0.55, attenuationColor: new THREE.Color('#ff8fb0'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  iceCrystal: { transmission: 0.95, clearcoat: 0.8, roughness: 0.02, metalness: 0.0, ior: 1.31, thickness: 2.0, attenuationDistance: 4.0, attenuationColor: new THREE.Color('#dff0ff'), iridescence: 0.35, iridescenceIOR: 1.4, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  waterGel: { transmission: 0.98, clearcoat: 0.3, roughness: 0.035, metalness: 0, ior: 1.33, thickness: 0.4, attenuationDistance: 3.5, sheen: 0, sheenRoughness: 0.5, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  aloeGel: { transmission: 0.76, clearcoat: 0.25, roughness: 0.19, metalness: 0, ior: 1.36, thickness: 0.8, attenuationDistance: 2.8, sheen: 0, sheenRoughness: 0.5, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  milkJelly: { transmission: 0.38, clearcoat: 0.28, roughness: 0.32, metalness: 0, ior: 1.38, thickness: 1.2, attenuationDistance: 1.9, sheen: 0.12, sheenRoughness: 0.7, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  yogurtCream: { transmission: 0.02, clearcoat: 0.05, roughness: 0.78, metalness: 0, ior: 1.38, thickness: 0.5, attenuationDistance: 2, sheen: 0.25, sheenRoughness: 0.85, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  sugarFrost: { transmission: 0, clearcoat: 0.02, roughness: 0.92, metalness: 0, ior: 1.4, thickness: 0.5, attenuationDistance: 2, sheen: 0.38, sheenRoughness: 0.9, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  softWax: { transmission: 0.12, clearcoat: 0.12, roughness: 0.48, metalness: 0, ior: 1.44, thickness: 1.4, attenuationDistance: 1.2, sheen: 0.08, sheenRoughness: 0.7, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  siliconeSoft: { transmission: 0.08, clearcoat: 0.18, roughness: 0.55, metalness: 0, ior: 1.41, thickness: 0.8, attenuationDistance: 3, sheen: 0.05, sheenRoughness: 0.7, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  glazedCandy: { transmission: 0.58, clearcoat: 1, roughness: 0.055, metalness: 0, ior: 1.48, thickness: 0.9, attenuationDistance: 2, sheen: 0, sheenRoughness: 0.5, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  velvetPlush: { transmission: 0, clearcoat: 0, roughness: 0.88, metalness: 0, ior: 1.4, thickness: 0.5, attenuationDistance: 2, sheen: 1, sheenRoughness: 0.8, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  cottonFabric: { transmission: 0, clearcoat: 0, roughness: 1, metalness: 0, ior: 1.4, thickness: 0.5, attenuationDistance: 2, sheen: 0.42, sheenRoughness: 1, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  satinPlush: { transmission: 0, clearcoat: 0.12, roughness: 0.38, metalness: 0, ior: 1.44, thickness: 0.5, attenuationDistance: 2, sheen: 0.85, sheenRoughness: 0.28, iridescence: 0, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
  opalGel: { transmission: 0.42, clearcoat: 0.55, roughness: 0.24, metalness: 0.05, ior: 1.46, thickness: 1.1, attenuationDistance: 2, sheen: 0.28, sheenRoughness: 0.6, iridescence: 0.65, attenuationColor: new THREE.Color('#ffffff'), sheenColor: new THREE.Color('#ffffff'), iridescenceIOR: 1.3 },
};

const ColorPresets = {
  strawberry: { colorBody: '#FFF0F3', colorTop: '#E5395D', colorEars: '#FFB6C1', attenuationColor: '#ff5b7f', gradientPos: 0.5, gradientRange: 0.3 },
  blueberry: { colorBody: '#EDF2FF', colorTop: '#4455C8', colorEars: '#B8C4E8', attenuationColor: '#5c70d4', gradientPos: 0.5, gradientRange: 0.3 },
  grape: { colorBody: '#F5EEFF', colorTop: '#7B3FA0', colorEars: '#D1C4E9', attenuationColor: '#9a55c8', gradientPos: 0.5, gradientRange: 0.3 },
  lemon: { colorBody: '#FFFDE8', colorTop: '#F9C80E', colorEars: '#FFF59D', attenuationColor: '#ffd633', gradientPos: 0.55, gradientRange: 0.35 },
  lime: { colorBody: '#F1FBE8', colorTop: '#7CB342', colorEars: '#C5E1A5', attenuationColor: '#95c94d', gradientPos: 0.5, gradientRange: 0.3 },
  peach: { colorBody: '#FFF3EC', colorTop: '#FF8A65', colorEars: '#FFCCBC', attenuationColor: '#ff9f7f', gradientPos: 0.5, gradientRange: 0.32 },
  watermelon: { colorBody: '#F0FFF4', colorTop: '#E8556D', colorEars: '#A5D6A7', attenuationColor: '#ff6d85', gradientPos: 0.65, gradientRange: 0.25 },
  mango: { colorBody: '#FFF9E6', colorTop: '#F59E0B', colorEars: '#FFD54F', attenuationColor: '#ffb627', gradientPos: 0.5, gradientRange: 0.3 },
  lychee: { colorBody: '#FFF5F7', colorTop: '#F48FB1', colorEars: '#F8BBD0', attenuationColor: '#f8a5c2', gradientPos: 0.5, gradientRange: 0.3 },
  mint: { colorBody: '#EBFFF9', colorTop: '#26A69A', colorEars: '#B2DFDB', attenuationColor: '#4dd0b8', gradientPos: 0.5, gradientRange: 0.3 },
  caramel: { colorBody: '#FFF4E0', colorTop: '#A0522D', colorEars: '#D2B48C', attenuationColor: '#c47a3d', gradientPos: 0.4, gradientRange: 0.4 },
  coffee: { colorBody: '#EFE7DE', colorTop: '#4E342E', colorEars: '#A1887F', attenuationColor: '#6d4c41', gradientPos: 0.45, gradientRange: 0.35 },
  chocolate: { colorBody: '#F0E4D0', colorTop: '#3E2723', colorEars: '#795548', attenuationColor: '#5d4037', gradientPos: 0.5, gradientRange: 0.3 },
  cream: { colorBody: '#FFFDF5', colorTop: '#F5E6C8', colorEars: '#FFE0B2', attenuationColor: '#ffe8b8', gradientPos: 0.55, gradientRange: 0.4 },
  matcha: { colorBody: '#F4F9EB', colorTop: '#689F38', colorEars: '#C5E1A5', attenuationColor: '#8bc34a', gradientPos: 0.5, gradientRange: 0.3 },
  taro: { colorBody: '#F3EFFF', colorTop: '#9575CD', colorEars: '#D1C4E9', attenuationColor: '#b39ddb', gradientPos: 0.5, gradientRange: 0.3 },
  sakura: { colorBody: '#FFF6F9', colorTop: '#F8A5C2', colorEars: '#FAD4E2', attenuationColor: '#fb9ec0', gradientPos: 0.55, gradientRange: 0.32 },
  lavender: { colorBody: '#F7F3FF', colorTop: '#B8A6E8', colorEars: '#DCD0F5', attenuationColor: '#c4b2f0', gradientPos: 0.5, gradientRange: 0.3 },
  sky: { colorBody: '#F1F8FF', colorTop: '#6EC1F0', colorEars: '#C3E5FA', attenuationColor: '#8ccdf5', gradientPos: 0.5, gradientRange: 0.3 },
  honey: { colorBody: '#FFFAEB', colorTop: '#F2B134', colorEars: '#FFE7A8', attenuationColor: '#f7c657', gradientPos: 0.5, gradientRange: 0.32 },
  rose: { colorBody: '#FFF2F4', colorTop: '#D9506E', colorEars: '#F0AFBD', attenuationColor: '#e48099', gradientPos: 0.5, gradientRange: 0.3 },
  ocean: { colorBody: '#EFFBFB', colorTop: '#1799A6', colorEars: '#A8E5E9', attenuationColor: '#4bbfc8', gradientPos: 0.5, gradientRange: 0.3 },
  cocoa: { colorBody: '#F6EFE6', colorTop: '#8D5A3B', colorEars: '#D5B79C', attenuationColor: '#a97450', gradientPos: 0.45, gradientRange: 0.36 },
  milkTea: { colorBody: '#FBF4EA', colorTop: '#C69C6D', colorEars: '#E8D3B8', attenuationColor: '#d8b48b', gradientPos: 0.5, gradientRange: 0.34 },
  // ---- 新增配色（第 80 轮）----
  strawberryMilk: { colorBody: '#FFF5F7', colorTop: '#FF8FA3', colorEars: '#FFD6E0', attenuationColor: '#ffa0b8', gradientPos: 0.5, gradientRange: 0.3 },
  blueSoda: { colorBody: '#F0F8FF', colorTop: '#4FA3E8', colorEars: '#B8DDF8', attenuationColor: '#7fc4ff', gradientPos: 0.52, gradientRange: 0.32 },
  peachSoda: { colorBody: '#FFF4F0', colorTop: '#FFA48F', colorEars: '#FFD0C4', attenuationColor: '#ffb59f', gradientPos: 0.5, gradientRange: 0.3 },
  lemonCream: { colorBody: '#FFFDF0', colorTop: '#FFE066', colorEars: '#FFF0A8', attenuationColor: '#ffe680', gradientPos: 0.55, gradientRange: 0.34 },
  violet: { colorBody: '#F8F4FF', colorTop: '#8E6BD8', colorEars: '#D8C8F5', attenuationColor: '#b39aee', gradientPos: 0.5, gradientRange: 0.3 },
  roseMilk: { colorBody: '#FFF4F6', colorTop: '#E87A99', colorEars: '#F8C0D0', attenuationColor: '#f0a0b8', gradientPos: 0.52, gradientRange: 0.3 },
  oceanMint: { colorBody: '#F0FFFC', colorTop: '#4FC7B8', colorEars: '#B8EFE8', attenuationColor: '#7fd8cc', gradientPos: 0.5, gradientRange: 0.3 },
  grapeSoda: { colorBody: '#F7F2FF', colorTop: '#A66BE0', colorEars: '#E0CCF8', attenuationColor: '#c08ef0', gradientPos: 0.5, gradientRange: 0.32 },
  bananaMilk: { colorBody: '#FFFBE8', colorTop: '#F5D547', colorEars: '#FFF0A0', attenuationColor: '#ffe680', gradientPos: 0.5, gradientRange: 0.32 },
  mangoCream: { colorBody: '#FFF8EC', colorTop: '#FFB347', colorEars: '#FFD9A0', attenuationColor: '#ffc266', gradientPos: 0.5, gradientRange: 0.32 },
  cappuccino: { colorBody: '#F6EEE4', colorTop: '#9A6B4F', colorEars: '#D9BFA8', attenuationColor: '#b88f6f', gradientPos: 0.45, gradientRange: 0.36 },
  caramelPudding: { colorBody: '#FFF6E8', colorTop: '#C98A3C', colorEars: '#EED0A8', attenuationColor: '#d9a05a', gradientPos: 0.45, gradientRange: 0.36 },
  chocoMint: { colorBody: '#EEFBF6', colorTop: '#5A3A2E', colorEars: '#A8D8C8', attenuationColor: '#7fb8a8', gradientPos: 0.55, gradientRange: 0.3 },
  nightSky: { colorBody: '#EEF2FF', colorTop: '#3B4F9E', colorEars: '#9FAEE8', attenuationColor: '#6b82d4', gradientPos: 0.5, gradientRange: 0.32 },
  sunrise: { colorBody: '#FFF6F0', colorTop: '#FF9A76', colorEars: '#FFD0B8', attenuationColor: '#ffb08f', gradientPos: 0.5, gradientRange: 0.34 },
  forest: { colorBody: '#F2FBEF', colorTop: '#4C8C5A', colorEars: '#B8D8B8', attenuationColor: '#7fb88a', gradientPos: 0.5, gradientRange: 0.32 },
  cottonCandy: { colorBody: '#FFF7FC', colorTop: '#F2A6D8', colorEars: '#FFD6F0', attenuationColor: '#f8c0e8', gradientPos: 0.5, gradientRange: 0.34 },
  galaxy: { colorBody: '#F2F0FF', colorTop: '#5A4FA8', colorEars: '#C0B8F0', attenuationColor: '#9a8ee0', gradientPos: 0.5, gradientRange: 0.34 },
  redVelvet: { colorBody: '#FFF0F2', colorTop: '#B72C48', colorEars: '#E8A8B4', attenuationColor: '#d95a72', gradientPos: 0.5, gradientRange: 0.3 },
  matchaMilk: { colorBody: '#F7FBEF', colorTop: '#9DBF6E', colorEars: '#D8E8C0', attenuationColor: '#b8d48a', gradientPos: 0.5, gradientRange: 0.32 },
};

// ==========================================
// 场景初始化（WebGPU 优先，可回退 / 手动）
// 
//   · 渲染
// = WebGPURenderer（three r187）：默认
// WebGPU 后端
// 浏览
// / 显卡不支持时自动降级
// WebGL2 后端；也可以在左上角下拉框里手动

// ==========================================
// 场景初始化（WebGPU 优先，可回退 / 手动切 WebGL2）
//
//   · 渲染器 = WebGPURenderer（three r187）：默认走 WebGPU 后端，
//     浏览器 / 显卡不支持时自动降级到 WebGL2 后端；也可以在左上角下拉框里手动选 WebGL2
//   · 材质全部换成 NodeMaterial（TSL 节点材质），两个后端共用同一套代码
//   · init() 是异步的，必须先 await 再建资源
// ==========================================
const container = document.getElementById('threeContainer');
const scene = new THREE.Scene();
// 背景交给 CSS（.canvasWrap 的底色）：WebGPU 会把 clear color 一起过色调映射，
// 直接画在画布里会让底色暗一截；透明画布 + CSS 底色能和原来完全一致。
scene.background = null;

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 2000);
camera.position.set(0, 6, 15);

/** 用户是否在左上角下拉框里手动选了 WebGL2（记住上次选择） */
const RENDERER_PREF = (() => {
  try { return localStorage.getItem('pudding_renderer') || 'auto'; } catch (e) { return 'auto'; }
})();

const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: true,
  forceWebGL: RENDERER_PREF === 'webgl',
});
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
// Let transmissive materials tint and attenuate their shadow instead of casting
// the same solid silhouette as an opaque prop.
renderer.shadowMap.transmitted = true;
// WebGPU 后端已移
// PCFSoftShadowMap，统一
// WebGPU 后端已移除 PCFSoftShadowMap，统一用 PCF
renderer.shadowMap.type = THREE.PCFShadowMap;
// 阴影贴图默认不自动重画，由主循环按档位决定更新频率（手感下降时每两帧一次）。
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// 曝光：和 WebGL 版一致（1.3）。之前 WebGPU 版压到 1.25，配合更暗的灯光，
// 果冻整体比 WebGL 版暗了一截 —— 这里恢复成原来的观感。
renderer.toneMappingExposure = 1.3;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);
// 画布透明：底色由 CSS 的 .canvasWrap 提供
renderer.setClearColor(0x000000, 0);

// WebGPU 初始化是异步的：await 之后再建所有资源
await renderer.init();

/** 当前实际使用的渲染后端 */
const GPU_BACKEND = {
  isWebGPU: Boolean(renderer.backend && renderer.backend.isWebGPUBackend),
  isWebGL: Boolean(renderer.backend && renderer.backend.isWebGLBackend),
};
window.__puddingRendererBackend = GPU_BACKEND;

/** 当前后端名（右下角 HUD 的「渲染」一栏用） */
function currentRendererLabel() {
  if (GPU_BACKEND.isWebGPU) return 'WebGPU';
  if (GPU_BACKEND.isWebGL) return RENDERER_PREF === 'webgl' ? 'WebGL2' : t('renderer_fallback');
  return '—';
}
{
  const hudRenderer = document.getElementById('hudRenderer');
  if (hudRenderer) hudRenderer.textContent = currentRendererLabel();

  const tag = document.createElement('div');
  tag.className = 'gpu-badge' + (GPU_BACKEND.isWebGPU ? ' is-webgpu' : ' is-webgl');
  tag.id = 'gpuBadge';
  tag.innerHTML = GPU_BACKEND.isWebGPU
    ? '<i class="fa-solid fa-bolt"></i> WebGPU'
    : '<i class="fa-solid fa-shield-halved"></i> WebGL2';
  tag.title = GPU_BACKEND.isWebGPU
    ? 'three.js WebGPURenderer · NodeMaterial'
    : t('renderer_webgl_hint');
  if(!GPU_BACKEND.isWebGPU)tag.setAttribute('data-i18n-title','renderer_webgl_hint');
  document.body.appendChild(tag);

  const sel = document.getElementById('rendererSelect');
  if (sel) {
    sel.value = RENDERER_PREF === 'webgl' ? 'webgl' : 'auto';
    sel.addEventListener('change', () => {
      // 后端只能在初始化时决定 → 记住选择并刷新页面重建渲染器
      try { localStorage.setItem('pudding_renderer', sel.value); } catch (e) { /* ignore */ }
      location.reload();
    });
  }
}

/** 最大各向异性过滤（两个后端都支持，但必须 init 之后取） */
function maxAnisotropy() {
  try {
    return Math.min(8, renderer.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 8);
  } catch (e) {
    return 8;
  }
}



/** 按容器的当前尺寸重算相机与画布（窗口缩放、抽屉让位都要走这里） */
function resizeToContainer() {
  const w = container.clientWidth, h = container.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

window.addEventListener('resize', resizeToContainer);

const controls = new OrbitControls(camera, renderer.domElement);
// 触屏：一指旋转 / 两指平移（缩放在下面自己实现）
// 单指行为可以切换：默认「旋转镜头 / 戳击果冻」，切到移动模式时单指拖动 = 平移镜头位置。
let cameraFingerPan = localStorage.getItem('pudding_cam_finger_pan') === '1';
function applyCameraFingerMode() {
  controls.touches = { ONE: cameraFingerPan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.PAN };
  const btn = document.getElementById('cameraFingerModeBtn');
  const label = document.getElementById('cameraFingerModeLabel');
  if (btn) btn.setAttribute('aria-pressed', String(cameraFingerPan));
  if (label) {
    const key = cameraFingerPan ? 'camera_finger_pan' : 'camera_finger_rotate';
    label.setAttribute('data-i18n', key);
    label.textContent = t(key);
  }
}
applyCameraFingerMode();
renderer.domElement.style.touchAction = 'none';
controls.enableDamping = true;
controls.minDistance = 5;
// 【第 65 轮·穿帮】maxDistance 50 → 15。
//   房间半宽 9、墙高 12：相机拉到 50 的时候早就在盒子外面了，
//   整间房缩成远处一小块、四周全是空白 —— 用户说的「缩放过小也会穿帮」。
//   15 是「整间房刚好塞满取景框」的距离：再远一步就会看到盒子外面，
//   再近一点又看不全盘子。min 5 保持不动（凑近看果冻细节用）。
controls.maxDistance = 15;
controls.zoomSpeed = 0.35;
controls.enablePan = true;
controls.panSpeed = 0.5;
// 【第 65 轮·穿帮】相机必须被关进房间里。
//   以前角度完全不设限：往下能转到盘子底面之下（看到果冻车削几何那圈
//   平底的同心环，像一口井），往上能转到房间外面（一片白）。
//   这里限制俯仰角：0.35π≈63°（略低于地平线，还能看到一点盘子底面边缘的倒影，
//   但不会钻到盘子底下），0.52π≈94°（几乎正上方俯视，但会撞到天花板之前停下）。
//   为什么不是 0 和 π：完全放开就是穿帮的根源；完全竖直又不好看。
controls.minPolarAngle = Math.PI * 0.35;
controls.maxPolarAngle = Math.PI * 0.52;
// 滚轮缩放自己实现：OrbitControls 的 dolly 是按「固定比例」跳的，
// 手感非常顿挫（只有两三档）。这里关掉它，改成正真的连续缩放。
controls.enableZoom = false;

// Window light is directional; these low levels represent room bounce only.
const ambientLight = new THREE.AmbientLight(0xe7efff, 0.22);
scene.add(ambientLight);
const roomHemi = new THREE.HemisphereLight(0xeaf2ff, 0xb5a2a8, 0.28);
scene.add(roomHemi);
const ambientTransmission = createAmbientTransmission({ambientLight,roomHemi});
// 绿幕模式专用弱点光：方向光 / 阴影 / 焦散都关掉后，只靠环境光果冻会显得没有光泽；
// 这盏不带阴影的弱方向光只负责给出高光和一点立体感。
const flatKeyLight = new THREE.DirectionalLight(0xffffff, 0);
flatKeyLight.name = 'flatKeyLight';
flatKeyLight.position.set(-5, 9, 10);
flatKeyLight.target.position.set(0, 0.6, 0);
flatKeyLight.visible = false;
scene.add(flatKeyLight, flatKeyLight.target);

// 【参考图比例】盘面半径 4.5 时，果冻（半径 2.72 世界单位）只占盘直径的 60%，
// 看起来像「一个大空盘里放了一颗小果冻」。参考图（ref2）里果冻几乎贴着盘沿，
// 直径比约 0.82 —— 所以盘子收到 3.35，本体尺寸（3.8 高 / 3.2 半径）保持不变。
// 只改盘子还有个好处：角色的世界高度、落地距离、相机取景全都不用动。
const PLATE_RADIUS = 3.35;
const plateGeo = makePlateGeometry(PLATE_RADIUS);
// Opaque ceramic belongs in the refraction background pass so jelly sees the
// plate surface, rather than sampling the floor beneath another transmissive mesh.
const plateFinishes = new Map([
  ['peach', { color: 0xedbdc2, roughness: .29, clearcoat: .95, clearcoatRoughness: .18 }],
  ['celadon', { color: 0xb3dcd0, roughness: .18, clearcoat: .72, clearcoatRoughness: .08, ior: 1.52 }],
  ['pearl', { color: 0xd4c5e6, roughness: .26, iridescence: .48, iridescenceIOR: 1.32, clearcoat: .45 }],
  ['butter', { color: 0xebd49f, roughness: .52, sheen: .46, sheenRoughness: .62, sheenColor: 0xffefcd }],
  ['enamel', { color: 0xb7d4eb, roughness: .16, metalness: .14, clearcoat: 1, clearcoatRoughness: .06 }],
  ['clay', { color: 0xd6ac93, roughness: .89, specularIntensity: .28 }],
]);
function makePlateMaterial(kind) {
  const finish = plateFinishes.get(kind);
  if (finish) return new THREE.MeshPhysicalNodeMaterial({ vertexColors: true, ...finish });
  if (kind === 'matte') {
    // 哑光骨瓷：比纯白暗一档。焦散用相加混合，盘面必须留出「还能更亮」的余地，
    // 纯白（0xFFFFFF）会让加光完全无处可去，光斑彻底消失在白里。
    return new THREE.MeshStandardNodeMaterial({ vertexColors: true, color: 0xDFD6DA, roughness: 0.72, metalness: 0.0 });
  }
  if (kind === 'porcelain') {
    return new THREE.MeshPhysicalNodeMaterial({
      vertexColors: true, color: 0xE3D9DE, roughness: 0.10, metalness: 0.0,
      clearcoat: 1.0, clearcoatRoughness: 0.05,
      sheen: 0.0, specularIntensity: 1.0,
    });
  }
  return new THREE.MeshPhysicalNodeMaterial({
    // A soft pearl base leaves room for refracted light against the lit glaze.
    vertexColors: true, color: 0xDFD5D8, roughness: 0.26,
    metalness: 0.0,
    clearcoat: 0.85, clearcoatRoughness: 0.14,
    transmission: 0, transparent: false, opacity: 1,
    depthWrite: true, depthTest: true, ior: 1.46,
    attenuationDistance: 1.2,
    attenuationColor: new THREE.Color('#fff6f2'),
    sheen: 0.15, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.4,
  });
}
let plateMat = makePlateMaterial('ceramic');
const plate = new THREE.Mesh(plateGeo, plateMat);
plate.position.y = -1.6;
plate.receiveShadow = true;
scene.add(plate);
const plateAppearance = createPlateAppearance({ plate, config: Config });

// ---- 透光焦散（第 37 轮：改成真光路）----
// 参考站（jelly.scottsun.io）的焦散是把光线真的射进果冻、在里面折射、
// 出射后落在盘面上累加出来的，所以光斑的形状会随果冻变形而变。
// 这里用同一套思路在 CPU 上跑：见 caustics.js。每帧 1400 条光路，
// 按 Snell 折射进入果冻 → 内部步进出射面 → 再折射 → 落在盘面上。
const causticPass = new CausticPass({
  // 96 → 168：光斑是一圈「贴着果冻脚边」的窄带（3.5~4.0 世界单位），
  // 96×96 时这条带子只有 5 个像素高，再怎么模糊也是一坨一坨的色块；
  // 168 时带宽约 9 像素，才画得出一圈连着的光。
  resolution: 168,
  // 1400 → 2600：光斑现在是一条窄带，168×168 上带宽只有 9 像素，
  // 1400 条光撒上去等于每隔一个像素才落一条 → 斑驳的粉点。
  // 2600 条能把这圈填实（每帧只重算一次，隔帧跑，代价可接受）。
  samples: 2600,
  plateRadius: PLATE_RADIUS,
});
scene.add(causticPass.mesh);
const _causticTint = new THREE.Color(0xffffff);
const _lightWorld = new THREE.Vector3();

/** 每帧更新焦散：光源位置取当前吊灯，透光色取当前配色的 attenuationColor */
function updateCaustic(dt) {
  const on = !Config.flatLight && Config.transmission > 0.05 && Boolean(currentBody)
    && roomLampLight.intensity > 0 && (plate.visible || room.group.visible);
  if (!on) {
    causticPass.setEnabled(false);
    return;
  }
  // The pass reuses exact static inputs and budgets only dynamic light tracing.
  // Parameter edits bypass that cadence; XPBD still advances every frame.

  roomLampLight.getWorldPosition(_lightWorld);
  const plateTop = plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2;
  // 透光色：果冻吸收掉的那部分颜色反过来就是「透出来的光」的颜色
  _causticTint.copy(Config.attenuationColor || new THREE.Color(0xffffff));
  // Use the actual attenuation colour, without lifting dark absorption colours.
  // The pass samples the body's normalMap/normalScale at each optical interface.

  causticPass.update({
    body: currentBody,
    plate,
    lightPos: _lightWorld,
    tint: _causticTint,
    transmission: Config.transmission,
    ior: Config.ior,
    absorbDistance: Config.attenuationDistance,
    plateTop,
    floorY: room.group.visible ? ROOM.floorY : NaN,
    floorBounds: { minX: -ROOM.halfX, maxX: ROOM.halfX, minZ: ROOM.backZ, maxZ: ROOM.frontZ },
    lightIntensity: roomLampLight.intensity / 165,
    lightColor: roomLampLight.color,
    minInterval: 0.05,
    budgetFraction: 0.35,
  });
}


/**
 * 窗光焦散：光从窗口进来，穿过果冻后落到盘面和地板上。
 * 这是「窗外的光穿透果冻」的可见证据；窗帘拉上后按遮挡衰减。
 */
const _windowCausticPos = new THREE.Vector3();
const _windowCausticTint = new THREE.Color();
const _windowPanes = [];
for (const [left,right] of [[WINDOW.x-(WINDOW.width-.2)/2,WINDOW.x-.05],[WINDOW.x+.05,WINDOW.x+(WINDOW.width-.2)/2]]) {
  const height=(WINDOW.height-.4)/3;
  for(let row=0;row<3;row++) {
    const bottom=WINDOW.y-(WINDOW.height-.2)/2+row*(height+.1);
    _windowPanes.push([left,right,bottom,bottom+height]);
  }
}
function updateWindowCaustic(dt) {
  const on = !Config.flatLight && Config.transmission > 0.05 && Boolean(currentBody)
    && (plate.visible || room.group.visible) && curtains.aperture.bands.length > 0
    && windowLighting.light.intensity > 1;
  if (!on) {
    windowCausticPass.setEnabled(false);
    return;
  }
  const plateTop = plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2;
  windowLighting.light.getWorldPosition(_windowCausticPos);
  _windowCausticTint.copy(Config.attenuationColor || new THREE.Color(0xffffff));
  windowCausticPass.update({
    body: currentBody,
    plate,
    lightPos: _windowCausticPos,
    tint: _windowCausticTint,
    apertures: [{z:ROOM.backZ+.11,rects:_windowPanes},curtains.aperture],
    transmission: Config.transmission,
    ior: Config.ior,
    absorbDistance: Config.attenuationDistance,
    plateTop,
    floorY: room.group.visible ? ROOM.floorY : NaN,
    floorBounds: { minX: -ROOM.halfX, maxX: ROOM.halfX, minZ: ROOM.backZ, maxZ: ROOM.frontZ },
    lightIntensity: windowLighting.light.intensity / 165,
    lightColor: windowLighting.light.color,
    minInterval: 0.11,
    budgetFraction: 0.22,
  });
}


// ---- 摇晃盘子（第 34 轮，第 37 轮改成「果冻粘在盘子上」）----
// 盘子是真的在动（位置每帧写成一条正弦），所以盘上的道具会跟着一起晃
// —— 道具侧的 getPlate() 读的就是 plate.position。
// 果冻不是「被盘子蹭」：它粘在盘面上，盘子挪多少它就挪多少（整块平移），
// 只有上半身因为惯性落在后面 —— 于是从下往上传出一层层摆动。
// 所以这里除了返回盘面速度，还要返回「这一帧盘子挪了多远」，由果冻自己跟。
const PlateShake = {
  t: 0,        // 已经摇了多久（秒），用来算相位
  oneShot: 0,  // 「摇一下」按钮剩下的时间（秒）
  lastX: 0,
  lastZ: 0,
  wasRunning: false,  // 上一帧在不在摇，用来判断「重新起摇」
  reset() {
    // 只清计时；盘子的归位交给 update() 用指数缓动做，
    // 这样果冻是「跟着滑回去」而不是瞬间跳回原点。
    this.t = 0;
    this.oneShot = 0;
  },
  /**
   * @returns {{dx:number, dz:number, vx:number, vz:number}|null}
   *   盘子这一帧的位移与速度；完全没动时返回 null
   */
  update(dt) {
    const on = Config.plateShake === true;
    if (this.oneShot > 0) this.oneShot = Math.max(0, this.oneShot - dt);
    const running = on || this.oneShot > 0;

    // 【第 109 轮】从静止重新起摇时把相位归零。
    // 以前相位是接着上次的，正弦一上来就落在非零位置，盘子「啪」地跳一格；
    // 归零之后正弦从 0 起步，配合很短的起振包络，点下去第一帧就开始推。
    if (running && !this.wasRunning) this.t = 0;
    this.wasRunning = running;

    let x = 0;
    let z = 0;
    if (running) {
      this.t += dt;
      const amp = Math.max(0, Config.plateShakeAmp == null ? 0.35 : Config.plateShakeAmp);
      const freq = Math.max(0.2, Math.min(12, Config.plateShakeFreq == null ? 2.6 : Config.plateShakeFreq));
      // 起振包络：0.1 秒内从 0 拉满。原来 0.18 秒，在「点了才摇一次」的场景里
      // 会先有一小段时间几乎看不出在动，和休眠唤醒叠在一起就成了明显的延迟感。
      let env = Math.min(1, this.t / 0.1);
      // 一次性摇动：剩余时间不足 0.4 秒时收尾，幅度平滑回到 0
      if (!on) env *= Math.min(1, this.oneShot / 0.4);
      const w = Math.PI * 2 * freq;
      // 主方向按正弦摆；z 方向给一个略快的、错开 90° 的小分量，
      // 让晃动看起来不是一条直线（像手端着盘子轻微画圈）
      x = amp * env * Math.sin(w * this.t);
      z = amp * 0.5 * env * Math.sin(w * this.t * 1.37 + Math.PI / 2);
    } else {
      // 停了：指数缓动回到原点（果冻也跟着滑回正中）
      const k = Math.exp(-14 * Math.max(0, dt));
      x = this.lastX * k;
      z = this.lastZ * k;
      if (Math.abs(x) < 1e-4 && Math.abs(z) < 1e-4) { x = 0; z = 0; }
    }

    const dx = x - this.lastX;
    const dz = z - this.lastZ;
    if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return null;

    const vx = dt > 1e-5 ? dx / dt : 0;
    const vz = dt > 1e-5 ? dz / dt : 0;
    this.lastX = x;
    this.lastZ = z;
    plate.position.x = x;
    plate.position.z = z;
    return { dx, dz, vx, vz };
  },
};

// ==========================================
// 场景房间：地板 + 墙面（assets/textures/ 里的地砖贴图）
// ==========================================
const room = await buildRoom({ scene, renderer });
const windowLighting = createWindowLight({ scene, room });
// 灯光独立于房间显隐：隐藏房间（换纯色背景 / 绿幕）时果冻的受光保持不变，不会变暗
scene.add(windowLighting.group);

// 后墙上的真门：buildRoom 已经在后墙上抠好了门洞，这里装门框 + 会开的门扇。
// 挂在房间 group 下面，房间隐藏 / 卸载的时候它跟着一起走。
const roomDoor = buildDoorUnit();
room.group.add(roomDoor.group);

// 房子外面的院子：只给开场那一下镜头用，平时整组隐藏（开场控制器负责开关）。
// 门装在前墙时没有「从院子正面推进来」这段了，院子也就不建了（省一份几何）。
const yard = buildYardUnit();
if (yard) scene.add(yard.group);

// 开场镜头：从院子里正对着门推进来，穿门进屋，最后落到默认机位。
// 镜头、门、院子三件事都归它管；播完 / 用户一动手就把机位和目标原样还回去，
// 所以「切回默认镜头」之后和从来没播过是一样的。
// 开场镜头用不用：用户开了「减少动态效果」就整段跳过（镜头运动是纯装饰）。
// 放在这里而不是后面，是因为开场控制器的 allow 回调和进场调度都要尽早读到它。
const entranceMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const introPlays = !entranceMotionPreference.matches;
// 开场镜头会替「入场动画」把时间点往后挪：先藏起来，等镜头进门再掉下来
let deferredEntrance = false;
const doorIntro = createDoorIntro({
  camera,
  controls,
  roomDoor,
  yard,
  room,
  skipButton: document.getElementById('introSkipButton'),
  // 用户开了「减少动态效果」就整段跳过（镜头运动是纯装饰）
  allow: () => introPlays,
  onRestore: () => {
    document.body.classList.replace('intro-pending', 'intro-reveal');
    const reveals = ['ui', 'mobileMenuBtn'].flatMap(id => document.getElementById(id).getAnimations())
      .filter(a => a.animationName === 'reveal-sidebar' || a.animationName === 'reveal-menu');
    const finishReveal = () => {
      document.body.classList.remove('intro-reveal');
      resizeToContainer();
    };
    // A breakpoint change can cancel the animation. Restore the viewport either way.
    if (reveals.length) Promise.allSettled(reveals.map(a => a.finished)).then(finishReveal);
    else finishReveal();
    ZOOM.target = zoomRadiusNow();
    ZOOM.current = ZOOM.target;
  },
  onCue: (kind) => {
    if (kind === 'enter' || kind === 'cancel') {
      // Display and entrance never depend on audio availability.
      playDeferredEntrance();
      try { rampBgmToFull(2.5).catch(() => {}); } catch (_) { /* optional BGM */ }
    }
    try {
      if (kind === 'open') {
        startBgmEarly().catch(() => {});
        puddingAudio.playDoorbell();
      } else if (kind === 'door-open') {
        puddingAudio.playDoor(true);
      } else if (kind === 'door-close') {
        puddingAudio.playDoor(false);
      } else if (kind === 'enter') {
        puddingAudio.playVoice(voiceProfileNow(), 0.55);
      }
    } catch (_) { /* optional voice must not control the entrance */ }
  },
});

// 房间装饰：地板上的甜点小家具（甜甜圈垫 / 蘑菇凳 / 糖果罐 / 盆栽）。
// 每件都带一个静态球形碰撞体，果冻被推过去会被挡住、挤上去会压出凹陷；
// 挂在房间 group 下，关掉房间时跟着一起消失。
const roomDecor = buildRoomDecor(room.group);
// Static opaque pieces share draws; colors, geometry, shadows and colliders stay intact.
const roomDecorBatching = batchStaticRoomDecor(roomDecor.group);

// 房间音箱：跟着背景音乐律动的奶油小音箱，两个静态球形碰撞体并进装饰障碍里
const roomSpeaker = createRoomSpeaker({ parent: room.group });
roomDecor.obstacles.push(...roomSpeaker.obstacles);

// 加载期间小声播放，进门时渐升；减少动态效果时直接使用正常音量。
const bgm = createBgm({ url: './assets/audio/mian_uwu.m4a', volume: 55, fadeIn: 3.2 });
bgm.ready();
if (introPlays) bgm.startEarly().catch(() => {});
else bgm.start().catch(() => {});

// 窗帘：挂在窗洞内侧的两片软帘。合上会盖住窗洞、室内跟着暗下来；
// 拉开时收到两侧，褶子变深。颜色、法线和粗糙度来自用户提供的三张 Curtains 贴图。
const curtains = createCurtains({ parent: room.group, basePath: './assets/textures/' });

// 窗外小剧场：烟花 / 樱花 / 萤火 / 许愿灯。
// 四套演出都在窗玻璃外面（z 比 backZ 更远），不点灯、不参与软体碰撞；
// 下拉框选场景，按钮放一场，演完自己收干净，可以反复点。
windowScenes = createWindowFireworks({
  parent: room.group,
  onStart: (style) => reactToWindowShow(style),
  onBurst: (index, style) => {
    if (style === 'fireworks') puddingAudio.playFireworks(0.5);
    else puddingAudio.playWindowChime(style, 0.45);
  },
});
// 窗外的过渡纱帘：放演出、换场景时先柔柔亮一下再退掉
const windowVeil = createWindowVeil({ parent: room.group });
{
  const select = document.getElementById('windowSceneStyle');
  const button = document.getElementById('windowSceneLaunch');
  if (select) {
    windowScenes.setStyle(select.value);
    select.addEventListener('change', () => {
      windowScenes.setStyle(select.value);
      syncWindowSceneButton();
      // 换场景先给一点回应：纱帘轻闪 + 一声很轻的风铃
      windowVeil.flash(0.3, 0.14, 0.6);
      puddingAudio.playWindowChime(select.value, 0.3);
    });
  }
  if (button) {
    button.addEventListener('click', () => {
      puddingAudio.ensure();
      const style = select ? select.value : 'fireworks';
      // 过渡：纱帘亮起 → 演出开始；声音同步铺一层
      windowVeil.flash(0.52, 0.18, 0.85);
      puddingAudio.playSceneTransition(style, 0.5);
      windowScenes.launch(style);
    });
  }
  syncWindowSceneButton();
}

// 窗光真正穿过果冻的那一层：第二个焦散通道，光源取窗口而不是吊灯。
// 它和吊灯焦散叠加，所以光斑会从「吊灯正下方」变成「窗口投下来的一片」。
const windowCausticPass = new CausticPass({
  resolution: 132,
  samples: 1700,
  plateRadius: PLATE_RADIUS,
  exposure: 2.1,
});
scene.add(windowCausticPass.mesh);

// ==========================================
// 房间灯光：天花板吊灯（暖色点光源，位置三轴可调）
//   · 房间里真的挂一盏小吊灯，光从上面打下来，果冻不会再发暗
//   · 亮度 / X / Y / Z 四个滑杆都能双向调（负坐标也允许）
//   · 地板 / 墙面的贴图靠「压暗系数 + 灯光」共同保住色块，不会被吹白
// ==========================================
// 房间贴图压暗系数：灯光恢复后要跟着提亮，否则地板 / 墙面会一片死灰、纹理看不见。
// （0.44 = 既保住贴图本来的色块与缝隙，又不会被灯光吹成纯白）
room.setLightScale(0.44);   // 房间材质压暗一点，交给真实灯光去点亮

const LIGHT_STATE = {
  on: true,
  x: 0,
  y: 7.4,
  z: 1.4,
  intensity: 165,
  color: '#ffeef6',
  // 色温（开尔文）：2200K 烛光暖橙 ↔ 3800K 奶油白（默认） ↔ 6500K 冷白日光
  temperature: 3800,
};

// 窗外场景：默认晴午（和原来窗外一样），天气动画跟着预设走、浓度可单独调
const WINDOW_SCENE_STATE = {
  presetId: 'sugarNoon',
  weatherOn: true,
  intensity: 1,
};
const WINDOW_AMBIENT_BASE = { ambient: 0.10, hemi: 0.14 };

const roomLampGroup = new THREE.Group();
roomLampGroup.name = 'roomLamp';
scene.add(roomLampGroup);

// 吊灯：细线 + 奶油色灯罩 + 发光小灯泡
const lampCord = new THREE.Mesh(
  new THREE.CylinderGeometry(0.018, 0.018, 1, 6, 1, true),
  new THREE.MeshStandardNodeMaterial({ color: 0xd9c7cf, roughness: 0.85 }),
);
lampCord.geometry.translate(0, 0.5, 0);   // 底部在原点，向 +y 延伸 1 单位
lampCord.position.y = 0.22;
roomLampGroup.add(lampCord);

const lampShade = new THREE.Mesh(
  new THREE.CylinderGeometry(0.12, 0.62, 0.42, 24, 1, true),
  new THREE.MeshStandardNodeMaterial({
    color: 0xfff4f8, roughness: 0.45, metalness: 0.0,
    emissive: new THREE.Color('#ffe7f2'), emissiveIntensity: 0.35,
    side: THREE.DoubleSide,
  }),
);
lampShade.position.y = 0.34;
roomLampGroup.add(lampShade);

const lampBulb = new THREE.Mesh(
  new THREE.SphereGeometry(0.19, 18, 12),
  new THREE.MeshStandardNodeMaterial({
    color: 0xfff8ee, roughness: 0.2,
    emissive: new THREE.Color('#fff1dc'), emissiveIntensity: 2.4,
  }),
);
lampBulb.position.y = 0.14;
roomLampGroup.add(lampBulb);

// ==========================================
// 吊灯作为「刚体障碍」参与软体碰撞
//   · 灯罩是一个半径 0.62 的球（近似），果冻被挤到它下面会被推开
//   · 果冻顶到灯时，灯也会被顶得晃一下（反作用力），随后自己荡回原位
// ==========================================
const LAMP_OBSTACLE = {
  center: new THREE.Vector3(LIGHT_STATE.x, LIGHT_STATE.y + 0.20, LIGHT_STATE.z),
  home: new THREE.Vector3(LIGHT_STATE.x, LIGHT_STATE.y + 0.20, LIGHT_STATE.z),
  radius: 0.62,
  push: { x: 0, y: 0, z: 0, n: 0 },
};

const roomLampLight = new THREE.PointLight(0xffeef6, LIGHT_STATE.intensity, 0, 2.0);
roomLampLight.position.set(0, 7.4, 1.4);
scene.add(roomLampLight);

// No arbitrary rear fill: outdoor illumination enters through the window.

// ==========================================
// 室内灯光色温
//   · 吊灯、灯泡和灯罩一起换色；窗光及室内反射光跟随窗外场景。
//   · 保留一点点原来的粉调（lerp 到原色 18%~30%），
//     免得 6500K 时房间变成医院走廊那种冷白。
//   · 灯泡与灯罩的自发光同步跟着色温走，灯看起来才是「真的换了灯」。
// ==========================================
/** 色温 K → 近似黑体色（Tanner Helland 的经典近似，sRGB） */
function kelvinToColor(kelvin) {
  const k = Math.max(1000, Math.min(40000, kelvin));
  const t = k / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const cl = (v) => Math.round(Math.max(0, Math.min(255, v)));
  return new THREE.Color(`rgb(${cl(r)},${cl(g)},${cl(b)})`);
}

const _tempTint = new THREE.Color();
const _lampPink = new THREE.Color(0xffeef6);
// Exponential response reaches 95% in 0.36 s and can reverse from any frame.
const LAMP_RESPONSE_SECONDS = 0.12;
const LAMP_EMISSIVE_BULB = 2.4;
const LAMP_EMISSIVE_SHADE = 0.35;
const lampMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const LIGHT_TRANSITION = {
  intensity: LIGHT_STATE.on ? LIGHT_STATE.intensity : 0,
  temperature: LIGHT_STATE.temperature || 3800,
  glow: LIGHT_STATE.on && LIGHT_STATE.intensity > 0 ? 1 : 0,
  initialized: false,
};
let _lastLampTemperature = NaN;

function applyLightTemperature(temperature = LIGHT_TRANSITION.temperature) {
  if (temperature === _lastLampTemperature) return;
  _lastLampTemperature = temperature;
  _tempTint.copy(kelvinToColor(temperature || 3800));

  // 吊灯：主色直接取色温，再留 18% 原粉调
  roomLampLight.color.copy(_tempTint).lerp(_lampPink, 0.18);
  // 灯泡 / 灯罩自发光同步
  if (lampBulb.material && lampBulb.material.emissive) {
    lampBulb.material.emissive.copy(roomLampLight.color);
  }
  if (lampShade.material && lampShade.material.emissive) {
    lampShade.material.emissive.copy(roomLampLight.color).multiplyScalar(0.55);
  }

  // Window bounce follows the outdoor scene, independently of lamp temperature.
}

function updateRoomLightTransition(dt) {
  const targetIntensity = !Config.flatLight && LIGHT_STATE.on ? Math.max(0, LIGHT_STATE.intensity) : 0;
  const targetTemperature = LIGHT_STATE.temperature || 3800;
  const targetGlow = targetIntensity > 0 ? 1 : 0;
  if (!LIGHT_TRANSITION.initialized || lampMotionPreference.matches) {
    LIGHT_TRANSITION.intensity = targetIntensity;
    LIGHT_TRANSITION.temperature = targetTemperature;
    LIGHT_TRANSITION.glow = targetGlow;
    LIGHT_TRANSITION.initialized = true;
  } else {
    const blend = 1 - Math.exp(-Math.max(0, dt) / LAMP_RESPONSE_SECONDS);
    LIGHT_TRANSITION.intensity += (targetIntensity - LIGHT_TRANSITION.intensity) * blend;
    LIGHT_TRANSITION.temperature += (targetTemperature - LIGHT_TRANSITION.temperature) * blend;
    LIGHT_TRANSITION.glow += (targetGlow - LIGHT_TRANSITION.glow) * blend;
    if (Math.abs(LIGHT_TRANSITION.intensity - targetIntensity) < 0.01) LIGHT_TRANSITION.intensity = targetIntensity;
    if (Math.abs(LIGHT_TRANSITION.temperature - targetTemperature) < 0.5) LIGHT_TRANSITION.temperature = targetTemperature;
    if (Math.abs(LIGHT_TRANSITION.glow - targetGlow) < 0.0001) LIGHT_TRANSITION.glow = targetGlow;
  }
  // 灯本身（吊线 / 灯罩 / 灯泡）永远挂在房间里：关灯只是「不亮了」，
  // 不是「灯被摘走了」。亮度、自发光、点光源强度都在下面按 LIGHT_TRANSITION 衰减。
  roomLampGroup.visible = room.group.visible;
  roomLampLight.intensity = Config.flatLight ? 0 : LIGHT_TRANSITION.intensity;
  applyLightTemperature();
  if (lampBulb.material) lampBulb.material.emissiveIntensity = LAMP_EMISSIVE_BULB * LIGHT_TRANSITION.glow;
  if (lampShade.material) lampShade.material.emissiveIntensity = LAMP_EMISSIVE_SHADE * LIGHT_TRANSITION.glow;
}

/** 把灯光状态写进场景（位置 / 亮度 / 颜色 / 开关） */
const _lampHomePrev = new THREE.Vector3();
function applyRoomLight() {
  roomLampGroup.position.set(LIGHT_STATE.x, LIGHT_STATE.y, LIGHT_STATE.z);
  roomLampLight.position.copy(roomLampGroup.position);
  applyWindowIllumination();
  // Brightness, visibility and temperature are advanced in the animation loop.

  // 障碍球跟着吊灯的「原始位置」走（home），被顶开的偏移叠加上去。
  // 【第 60 轮修的一个真 bug】以前这里只改 home、不改 center，而渲染循环每帧都用
  // center 覆盖灯的位置 —— 结果拖动灯位滑块时灯根本不动，只是把 home 挪了，
  // 一碰果冻又被拉回老地方。现在 home 挪多少，center 就跟着挪多少（保留被顶开的偏移）。
  _lampHomePrev.copy(LAMP_OBSTACLE.home);
  LAMP_OBSTACLE.home.set(LIGHT_STATE.x, LIGHT_STATE.y + 0.20, LIGHT_STATE.z);
  if (LAMP_OBSTACLE.center.lengthSq() === 0 && _lampHomePrev.lengthSq() === 0) {
    LAMP_OBSTACLE.center.copy(LAMP_OBSTACLE.home);
  } else {
    // center 跟着 home 平移同样的位移，被顶开的那点偏移原样保留
    LAMP_OBSTACLE.center.add(_lampHomePrev.subVectors(LAMP_OBSTACLE.home, _lampHomePrev));
  }

  // 吊线长度跟着灯和天花板之间的距离走
  const ceilY = ROOM.floorY + ROOM.wallH;
  const len = Math.max(0.05, ceilY - LIGHT_STATE.y);
  lampCord.scale.y = len;
  lampCord.position.y = 0.22;
  updateRoomLightTransition(0);
}
applyRoomLight();

const rangeRingGroup = new THREE.Group();
const _ringMatOuter = new THREE.MeshBasicNodeMaterial({ color: 0xff7aa3, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const rangeRingOuter = new THREE.Mesh(new THREE.RingGeometry(0.96, 1.0, 64), _ringMatOuter);
rangeRingGroup.add(rangeRingOuter);
const _ringMatInner = new THREE.MeshBasicNodeMaterial({ color: 0xffc4d6, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const rangeRingInner = new THREE.Mesh(new THREE.RingGeometry(0.49, 0.52, 64), _ringMatInner);
rangeRingGroup.add(rangeRingInner);
rangeRingGroup.renderOrder = 999;
rangeRingGroup.visible = false;
scene.add(rangeRingGroup);

const _ringNormal = new THREE.Vector3(0, 1, 0);
const _ringQuat = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);

const entranceEffects = new EntranceEffects(scene, camera, {
  onBurst: () => puddingAudio.playAppearance(),
  onDemold: () => puddingAudio.playDemold(),
});
const jellyEffects = new JellyEffects(scene, camera);
const grabSweatEffects = new GrabSweatEffects(scene);
const landingEffects = new LandingEffects(scene, camera);
const wetFootprints = new WetFootprints({ plate, room, config: Config });
const plateGlue = new PlateGlue(plate);
document.getElementById('togglePlateGlue').addEventListener('change', (e) => {
  Config.plateGlue = e.target.checked;
  plateGlue.setEnabled(Config.plateGlue);
  if (currentBody) { plateGlue.prepare(currentBody); currentBody.wake(); }
});
document.getElementById('toggleWetFootprints').addEventListener('change', (event) => {
  Config.wetFootprints = event.target.checked;
  wetFootprints.setEnabled(Config.wetFootprints);
});
const wetColorModeEl = document.getElementById('wetColorMode');
const wetColorPickerEl = document.getElementById('wetColorPicker');
wetColorModeEl.addEventListener('change', () => {
  Config.wetColorMode = wetColorModeEl.value;
  wetColorPickerEl.disabled = Config.wetColorMode !== 'custom';
});
wetColorPickerEl.addEventListener('input', () => { Config.wetColor = wetColorPickerEl.value; });
document.getElementById('jellyEffectSelect').addEventListener('change', (event) => jellyEffects.setStyle(event.target.value));
let currentBody = null;
const tapMeshes = [];
let tapMeshesBody = null;
const _tapCameraDir = new THREE.Vector3();
const _tapWorldPoint = new THREE.Vector3();
const _tapFaceNormal = new THREE.Vector3();
const _tapNormalMatrix = new THREE.Matrix3();

function setTapMeshesBody(body) {
  if (tapMeshesBody === body) return;
  tapMeshes.length = 0;
  if (body) body.physicsData.forEach(data => tapMeshes.push(data.mesh));
  tapMeshesBody = body;
}

puddingAudio.jellyVisible = () => Boolean(currentBody?.group.visible && !deferredEntrance);

// ==========================================
// 软体物理类
// ==========================================
import { XpbdBody, setBodyEnv, BodyEnv } from './softbody.body.js?v=dual-1';

/**
 * SoftBody —— 对外保留原来的 API，共用顶点网格与接触层，材料求解可切换
 */
class SoftBody extends XpbdBody {
  constructor(meshEntries, autoScale = 1.0, startPos = new THREE.Vector3(0, 0, 0), physicsCurve = null) {
    super(meshEntries, autoScale, startPos, physicsCurve);
  }
}

// XPBD 求解器需要的环境（避免模块循环依赖）
setBodyEnv({
  scene, plate, Config,
  // 盘面半径（果冻的碰撞壁就在这条圆上）
  plateRadius: PLATE_RADIUS,
  // 房间地板高度（果冻掉到盘中以外时落在这上面）
  roomFloorY: ROOM.floorY,
  // 房间四面墙的可活动边界：果冻被推/被拖到边上会被墙挡住，不会穿出房间
  roomBounds: ROOM_BOUNDS,
  // 天花板高度：果冻整块顶到它就会被推回来。
  // 【第 87 轮】0 重力下往上拖 / 往上飘时，房间原先只有四面墙和地面，
  // 顶上是缺口，果冻会直接穿过天花板飞出去 —— 补上这层限位。
  // 【第 95 轮】用户要求「到天花板那个高度有碰撞」：碰撞面就是 ROOM.ceilY，
  // 只留 0.05 的网格余量（原来 0.35，肉眼能看出离天花板还有一大截），
  // 并且顶上去会按恢复系数弹一下再落回（见 softbody.body.js 的 clampToCeiling）。
  roomCeilingY: ROOM.ceilY,
  ceilingMargin: 0.05,
  // 天花板石膏线的粗略凸壳（4 条靠墙 AABB，m46498）：节点撞上会被推出凸盒
  ceilingMoldingHulls: room.ceilingMoldingHulls,
  // 吊灯：球形刚体障碍，果冻撞上去会被挤开，同时把灯顶得晃一下
  lampObstacle: LAMP_OBSTACLE,
  // 房间装饰：静态球形障碍，果冻压上去会被挡开
  decorObstacles: roomDecor.obstacles,
  // 落地 / 重摔：只出声响（果冻拍击），不叠角色音，免得一直唠嗑
  onImpact: (strength, kind) => {
    if (kind === 'land' && strength > 0.18) {
      landingEffects.land(currentBody, strength, entranceMotionPreference.matches);
      puddingAudio.ensure();
      puddingAudio.playSlap(Math.min(1, 0.35 + strength * 0.9));
      // 【第 65 轮】坠落自动切换表情：摔得够重才触发，轻轻磕一下不换脸。
      //   0.35 这个门槛对应「从明显高度掉下来」，从盘沿滚下去那点动静不打扰。
      if (strength > 0.35) triggerFaceReact(Math.min(1, 0.5 + strength * 0.5), 'fall');
    }
  },
  // 外部碰撞（场景道具）在「求解之后、写回网格之前」插手
  onPostSolve: (body, dt) => {
    if (Config.propCollide && sceneProps && sceneProps.list.length && body.solver) {
      sceneProps.collideBody(body, dt);
    }
    plateGlue.project(body);
  },
});

// ==========================================
// 表情系统：程序化生成透明贴图
// ==========================================
// 【第 70 轮】表情设计稿从 512 提到 1024。
//   512 时一行脸只占约 100 像素，眼罩边缘、汗滴轮廓在屏幕上被放大 2~3 倍，
//   看着就是「装饰变模糊」。绘制代码全部用 100 单位坐标 + 画布尺寸缩放，
//   所以改这个常量不需要动任何一处绘制逻辑。
const FACE_CANVAS_SIZE = 1024;
const faceCanvas = document.createElement('canvas');
faceCanvas.width = FACE_CANVAS_SIZE;
faceCanvas.height = FACE_CANVAS_SIZE;

const faceTexture = linearMipmap(new THREE.CanvasTexture(faceCanvas));
faceTexture.colorSpace = THREE.SRGBColorSpace;
faceTexture.anisotropy = maxAnisotropy();
faceTexture.needsUpdate = true;

// 装饰 / 特效独立层：单独一张透明贴图，只贴果冻正面，不碰耳朵
const decoCanvas = document.createElement('canvas');
decoCanvas.width = FACE_CANVAS_SIZE;
decoCanvas.height = FACE_CANVAS_SIZE;
const decoTexture = linearMipmap(new THREE.CanvasTexture(decoCanvas));
decoTexture.colorSpace = THREE.SRGBColorSpace;
// 装饰层只覆盖「正面那块」：用 ClampToEdge，画面外的采样落在透明边上
decoTexture.wrapS = THREE.ClampToEdgeWrapping;
decoTexture.wrapT = THREE.ClampToEdgeWrapping;
decoTexture.anisotropy = maxAnisotropy();
decoTexture.needsUpdate = true;

// ============================================================
// 【第 71 轮 · 四层贴花】为什么表情要拆成四张图
//
// 用户提了两条互相矛盾的要求：
//   ① 眼罩 / 创可贴 / 汗滴这类「贴上去的东西」必须盖住五官；
//   ② 红晕这类「皮肤本身的血色」必须被五官盖住，
//      而且道具和特效都不能盖住腮红。
//
// 一张图做不到：同一张图里谁在上谁在下，是由「谁后画」决定的，画完就压平了。
// 所以拆成四张，各配一个 renderOrder（数字大的后画、盖在上面）：
//   红晕带(9) → 五官(10) → 装饰 / 特效(11) → 腮红(12)
//
// 腮红排在装饰之上，是因为它就是皮肤上的红，不该被一块贴纸糊住。
// ============================================================
const bandCanvas = document.createElement('canvas');
bandCanvas.width = FACE_CANVAS_SIZE;
bandCanvas.height = FACE_CANVAS_SIZE;
const bandTexture = linearMipmap(new THREE.CanvasTexture(bandCanvas));
bandTexture.colorSpace = THREE.SRGBColorSpace;
bandTexture.wrapS = THREE.ClampToEdgeWrapping;
bandTexture.wrapT = THREE.ClampToEdgeWrapping;
bandTexture.anisotropy = maxAnisotropy();
bandTexture.needsUpdate = true;

const blushCanvas = document.createElement('canvas');
blushCanvas.width = FACE_CANVAS_SIZE;
blushCanvas.height = FACE_CANVAS_SIZE;
const blushTexture = linearMipmap(new THREE.CanvasTexture(blushCanvas));
blushTexture.colorSpace = THREE.SRGBColorSpace;
blushTexture.wrapS = THREE.ClampToEdgeWrapping;
blushTexture.wrapT = THREE.ClampToEdgeWrapping;
blushTexture.anisotropy = maxAnisotropy();
blushTexture.needsUpdate = true;

// 四层语义浮雕画布（PBR 高度图专用，和表情画布一一对应）：
// R 通道记录「凹 / 平 / 凸」，G 通道 > 128 表示该处沿用旧高度算法（惊讶眼、上传图）。
// renderFace() 画颜色稿时通过代理 ctx 同步画这张图；surface.maps 派生高度图时读取它。
const makeReliefCanvas = () => {
  const c = document.createElement('canvas');
  c.width = FACE_CANVAS_SIZE;
  c.height = FACE_CANVAS_SIZE;
  return c;
};
const faceReliefCanvas = makeReliefCanvas();
const bandReliefCanvas = makeReliefCanvas();
const decoReliefCanvas = makeReliefCanvas();
const blushReliefCanvas = makeReliefCanvas();
faceTexture.userData.reliefCanvas = faceReliefCanvas;
bandTexture.userData.reliefCanvas = bandReliefCanvas;
decoTexture.userData.reliefCanvas = decoReliefCanvas;
blushTexture.userData.reliefCanvas = blushReliefCanvas;

// 【第 71 轮 · 已移除「包裹贴图」】
//   第 59 轮曾经把装饰稿按本体经纬度重采样进一张 2048×512 的画布（resampleDecalToWrap）。
//   现在装饰层改用「在着色器里用局部坐标算 UV」的贴花（见 decowrap.js 的 attachSurfaceDecal），
//   直接采 1024 的原稿 —— 没有中间图，分辨率就是原稿的分辨率，也就不再需要重采样。
//   resampleDecalToWrap 仍保留在 decowrap.js 里（改造 / 导出用）。

// 本体高度（手动摆特效时要把「表情画布坐标」换算回世界坐标，得知道果冻有多高）
let decoWrapHeight = 3.8;
// 本体车削 UV 的「v → (高度, 半径)」查表：手动摆特效时要用它在画布上算位置
let decoWrapProfile = null;

// 花纹：**全身包裹**用的一张可平铺贴图，贴在「印花层」上
// （不再挂在主体材质的 map 上，也不再只贴在表情贴片那一块；
//   前后左右 + 顶盖 + 底盘整圈都有花纹）
//
// 【第 34 轮】为什么不再当 map 用：
//   以前这张图是「白底 + 花纹」，挂成 map 时等价于把本体颜色乘以图案 ——
//   花纹默认是 16% 的白色，乘上去等于没乘，于是「选了花纹什么都没发生」。
//   现在画布留透明，只把花纹当印花叠在果冻表面（见 patternOverlay 网格），
//   颜色、浓淡、深浅都按画出来的样子显示，跟皮肤的印刷一样。
const patternCanvas = document.createElement('canvas');
patternCanvas.width = 512;
patternCanvas.height = 512;
const patternTexture = linearMipmap(new THREE.CanvasTexture(patternCanvas));
patternTexture.colorSpace = THREE.SRGBColorSpace;
patternTexture.wrapS = THREE.RepeatWrapping;
patternTexture.wrapT = THREE.RepeatWrapping;
patternTexture.anisotropy = maxAnisotropy();
patternTexture.needsUpdate = true;

// Use coverage, not brightness: changing the ink colour must not invert relief.
const printDepth = uniform(0);
const printRoughness = uniform(.55);
const printAmount = uniform(.3);
// Signed depth and roughness. Natural markings lie flush with the skin.
const printFinish = {
  none: [0,.55], tiger: [0,.46], cow: [0,.46], leopard: [0,.46], marble: [0,.25],
  checker: [0,.64], plaid: [0,.72], rainbow: [0,.48], stripe: [0,.55],
  skinGroove: [-.18,.70], grid: [-.07,.74], paw: [-.12,.69], zigzag: [-.06,.66],
  spiral: [-.07,.63], wave: [-.05,.42], ring: [-.06,.58],
  skinRidge: [.16,.32], sprinkle: [.13,.40], bubble: [.07,.16], cherry: [.10,.23],
  lemon: [.07,.31], flower: [.06,.56], sakura: [.05,.58], clover: [.06,.52],
  confetti: [.04,.74], dots: [.05,.38], heart: [.07,.32], star: [.07,.34],
  moon: [.06,.36], cloud: [.05,.62], lightning: [.06,.33], diamond: [.06,.26], triangle: [.04,.5],
};
let printedTile = '';
function syncPrint() {
  const { patternStyle: style, patternColor: color, patternAlpha: amount, patternScale } = FaceState;
  const [depth, roughness] = printFinish[style] ?? printFinish.none;
  printDepth.value = depth;
  printRoughness.value = roughness;
  printAmount.value = amount;
  const key = style + ':' + color;
  if (key !== printedTile) {
    // Full coverage gives a clean cutout even when the print is nearly transparent.
    drawWrapPattern(patternCanvas, { style, color, alpha: 1, transparent: true });
    patternTexture.needsUpdate = true;
    printedTile = key;
  }
  applyPatternDensity(patternScale);
  if (currentBody?.patternOverlay) currentBody.patternOverlay.visible = style !== 'none' && amount > .001;
}

// 车削几何的 UV：u 绕身体一圈（≈20.7 个世界单位），v 只覆盖一条剖面
// （≈9.06 个世界单位）。两者尺度差 2.3 倍，所以平铺时纵向要少铺一点，
// 否则花纹会被拉成竖条。1 / 2.28 就是这两个值的比值。
const PATTERN_ASPECT = 1 / 2.28;

/**
 * 把花纹密度（每圈铺几次）换算成贴图的 repeat。
 * @param {number} density 1 = 整块果冻只有一枚花纹，4 = 绕一圈四枚
 */
function applyPatternDensity(density) {
  const d = Math.max(0.25, Math.min(12, density || 4));
  patternTexture.repeat.set(d, d * PATTERN_ASPECT);
  patternTexture.updateMatrix();
}

// ============================================================
// 表皮肌理（第 33 轮）
// *导入**法线贴图，不再程序化生成
//
// 成品法线图放
// assets/textures/ 里，
// TextureLoader 直接读：
//   Surface_GentleUndulations.webp 柔和起伏（RMS 0.099）
// Surface_LightUndulations.webp  轻度起伏（RMS 0.171）
// Surface_Smooth.jpg（RMS 0.066）
// 3.8°）已经不用了：它的格子接缝被现算
// 无缝噪声法线图取代（原因见下）
// makeSeamlessNormalMap 的注释）
// 原图挪到
// old/assets/ 里留着备查
// 
// 为什么是法线贴图而不是高度贴图（bumpMap）：
//   three r187
// NodeMaterial（本项目
// WebGPU 渲染路径）里没有任何 bumpMap
//   的着色实现，
// 0 拉到 20 画面上完全没有变化；同一张图挂成
//   normalMap 立刻生效
// 
// 为什么必须平
// + 调重复次数才「覆盖全部表面」：
//   本体是车削几何（LatheGeometry），UV
// u 绕周长一圈（世界长度
// 20.7）
// v 只覆盖一条剖面（）
// 9.06），两者世界尺度差了约 2.3 倍。直

// ============================================================
// 表皮肌理（第 33 轮）：**导入**法线贴图，不再程序化生成
//
// 成品法线图放在 assets/textures/ 里，用 TextureLoader 直接读：
//   Surface_GentleUndulations.webp 柔和起伏（RMS 0.099 ≈ 5.6°）
//   Surface_LightUndulations.webp  轻度起伏（RMS 0.171 ≈ 9.7°）
//   Surface_Smooth.jpg（RMS 0.066 ≈ 3.8°）已经不用了：它的格子接缝被现算的
//   无缝噪声法线图取代（原因见下面 makeSeamlessNormalMap 的注释），
//   原图挪到了 old/assets/ 里留着备查。
//
// 为什么是法线贴图而不是高度贴图（bumpMap）：
//   three r187 的 NodeMaterial（本项目的 WebGPU 渲染路径）里没有任何 bumpMap
//   的着色实现，把 bumpScale 从 0 拉到 20 画面上完全没有变化；同一张图挂成
//   normalMap 立刻生效。
//
// 为什么必须平铺 + 调重复次数才「覆盖全部表面」：
//   本体是车削几何（LatheGeometry），UV 的 u 绕周长一圈（世界长度 ≈ 20.7）、
//   v 只覆盖一条剖面（≈ 9.06），两者世界尺度差了约 2.3 倍。直接 repeat(1,1)
//   会把贴图拉成细长条，看起来像被拉丝的糖稀。这里按「一个瓦片 ≈ 5 个世界单位」
//   折算：u 方向 4 次（每格 5.18）、v 方向 1.8 次（每格 5.03），两个方向上的
//   颗粒才是圆的而不是被拉成竖条。具体取值见下面 SKIN_REPEAT。
//   耳朵等附加几何跟着一起合并进同一个材质，所以耳尖也有同样的肌理。
// ============================================================
const SKIN_NORMAL_FILES = {
  // smooth 不再读图：那张图平铺后会露出方格，改成程序化无缝图（见下面
  // makeSeamlessNormalMap 的说明）。
  gentle: 'Surface_GentleUndulations.webp',
  light: 'Surface_LightUndulations.webp',
};

// 每张图一个基准强度：坡度越大（越「皱」）的图，基准值越小，
// 换肌理时观感落差不会变成「突然糊上一层砂纸」。
// 数值标定：三张图本身都是「微起伏」级（实测 RMS 坡度 Smooth 3.8° · Gentle 5.6°
// · Light 9.7°），挂 normalScale = 1 时在果冻这种高光泽乳透材质上几乎看不出来
// （实测开 / 关两张截图平均只差 0.5/255）。乘上 2.2~3.4 之后才真正读得出
// 「表皮有起伏」，同时仍远低于把高光拆碎的临界点。
const SKIN_NORMAL_BASE = {
  // smooth 是自生成图，坡度已经在 makeSeamlessNormalMap 里归一化到「目标坡度」，
  // 所以基准值直接就是 1.0 量级（不再需要过去那样乘 5 去放大）。
  smooth: 1.6,
  gentle: 4.2,
  light: 2.6,
  grain: 1.3,
  ripple: 3.0,
  bubble: 3.4,
  pebble: 3.8,
};

// 程序生成的肌理：参数为 [size, cells, seed, targetSlope]
const PROCEDURAL_SKIN = {
  smooth: [512, 24, 0x9e3779b9, 0.05],
  grain:  [512, 48, 0x51f15e0d, 0.035],
  ripple: [512, 10, 0x2c1b3c6d, 0.085],
  bubble: [512, 14, 0x7f4a7c15, 0.10],
  pebble: [512, 7, 0x1234abcd, 0.09],
};

// UV 平铺次数（见上面「为什么必须平铺」）
//   本体：绕赤道一
// 20.7 个世界单位，沿剖
// 9.06 个世界单位（h = 3.8、R = 3.2 时）
//

// UV 平铺次数（见上面「为什么必须平铺」）
//   本体：绕赤道一圈 ≈ 20.7 个世界单位，沿剖面 ≈ 9.06 个世界单位（h = 3.8、R = 3.2 时）
//   取 repeat = (4, 1.8) → 横向每格 5.18、纵向每格 5.03，两个方向几乎相等，
//   贴图的颗粒才是圆的而不是被拉成竖条。
//   u 取整数 4：u 在接缝处首尾相接，只有整数次平铺才不会在背后拉出一条竖缝。
const SKIN_REPEAT = { x: 4, y: 1.8 };

const skinNormalTextures = {};
const skinNormalLoads = new Map();
function ensureSkinNormal(kind) {
  if (kind === 'none' || kind === 'custom' || skinNormalTextures[kind]) return;
  if (PROCEDURAL_SKIN[kind]) {
    skinNormalTextures[kind] = makeSeamlessNormalMap(...PROCEDURAL_SKIN[kind], kind);
    return;
  }
  if (!SKIN_NORMAL_FILES[kind] || skinNormalLoads.has(kind)) return;
  const tex = new THREE.TextureLoader().load('./assets/textures/' + SKIN_NORMAL_FILES[kind], () => {
    skinNormalTextures[kind] = tex;
    skinNormalLoads.delete(kind);
    // A late response must never restore a texture that the user switched away from.
    if (FaceState.skinTexture === kind) redrawFace({ blink: FaceState.blinkValue, settle: false });
  }, undefined, () => {
    skinNormalLoads.delete(kind);
    tex.dispose();
    if (FaceState.skinTexture === kind) {
      FaceState.skinTexture = 'none';
      const select = document.getElementById('skinTextureSelect');
      if (select) select.value = 'none';
      syncSkinStrengthRow();
      redrawFace({ blink: FaceState.blinkValue, settle: false });
      const hint = document.getElementById('skinLoadStatus');
      if (hint) { hint.hidden = false; hint.textContent = t('skin_load_error'); }
    }
  });
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(SKIN_REPEAT.x, SKIN_REPEAT.y);
  tex.anisotropy = maxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  skinNormalLoads.set(kind, tex);
}

/**
 * 现算一张「无缝」法线贴图：周期性的值噪声高度场 → 差分出法线。
 *
 * 【为什么需要它】原来那张 Surface_Smooth.jpg（现已挪到 old/assets/）是拿实拍 /
 * 拼贴的材质做的，
 * 它的边缘不是周期接缝，平铺到车削面上会读出一格一格的方格（用 client 截图
 * 能直接看到 4×1.8 的格线）。而「细腻平滑」这档恰恰要的是「看不出纹理」，
 * 所以这档不再读图，直接生成一张在 u/v 两个方向都首尾相接的噪声法线图 ——
 * 平铺多少次都不会有接缝，也不会有格子。
 *
 * @param {number} size        像素边长
 * @param {number} cells       最粗一层的格点数（越大颗粒越细）
 * @param {number} seed        随机种子
 * @param {number} targetSlope 目标坡度（RMS，tanθ；0.05 ≈ 3°，肉眼刚好「不平」）
 *
 * 【第 35 轮：不再用手调 bump】原来第四参数直接乘在梯度上，而噪声的梯度
 * 与格点数、倍频权重强相关 —— 调一次 gridDetail 或换一组权重，整张贴图就从
 * 「几乎看不出」变成「满身沙子」。实测旧参数（cells 32 · bump 6）出来的法线
 * 倾角 RMS ≈ 42°，比导入的 Surface_Smooth（3.8°）大了 11 倍，所以「细腻平滑」
 * 看起来像磨砂。现在改成：先统计高度场的梯度 RMS，再按目标坡度自动归一化，
 * 参数就是「这张图该有多皱」，与格点数无关。
 */
function makeSeamlessNormalMap(size, cells, seed, targetSlope, kind) {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    // xorshift32：够随机、无分配
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const height = new Float32Array(size * size);

  const addOctave = (count, amp) => {
    const lat = new Float32Array(count * count);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    const step = size / count;
    for (let y = 0; y < size; y++) {
      const fy = y / step;
      const y0f = Math.floor(fy);
      const ty = fy - y0f;
      const sy = ty * ty * (3 - 2 * ty);
      const y0 = ((y0f % count) + count) % count;
      const y1 = (y0 + 1) % count;
      for (let x = 0; x < size; x++) {
        const fx = x / step;
        const x0f = Math.floor(fx);
        const tx = fx - x0f;
        const sx = tx * tx * (3 - 2 * tx);
        const x0 = ((x0f % count) + count) % count;
        const x1 = (x0 + 1) % count;
        const a = lat[y0 * count + x0], b = lat[y0 * count + x1];
        const c = lat[y1 * count + x0], d = lat[y1 * count + x1];
        const top = a + (b - a) * sx;
        const bot = c + (d - c) * sx;
        height[y * size + x] += (top + (bot - top) * sy) * amp;
      }
    }
  };
  if (kind === 'ripple') {
    // Integer frequencies close both seams. Crests and troughs straddle zero.
    for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
      const u=x*2*Math.PI/size, v=y*2*Math.PI/size;
      height[y*size+x]=Math.sin(cells*v+1.4*Math.sin(2*u+v))+.36*Math.sin(4*u-7*v);
    }
  } else if (kind === 'bubble' || kind === 'pebble') {
    // Periodic scattered centres: bubble pits with a lip, or domed stones
    // separated by lower seams. Wrap the centres, not the distance samples.
    const points=Array.from({length:cells*cells},()=>[.25+rnd()*.5,.25+rnd()*.5,.27+rnd()*.17]);
    for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
      const u=x*cells/size, v=y*cells/size, ix=Math.floor(u), iy=Math.floor(v);
      let near=Infinity, second=Infinity, q=Infinity;
      for(let j=iy-1;j<=iy+1;j++) for(let i=ix-1;i<=ix+1;i++) {
        const [a,b,r]=points[((j+cells)%cells)*cells+(i+cells)%cells];
        const d=(u-i-a)**2+(v-j-b)**2;
        if(d<near){second=near;near=d;}else if(d<second)second=d;
        q=Math.min(q,d/(r*r));
      }
      height[y*size+x]=kind==='bubble'
        ? Math.max(0,1-q)**2*(4*q-1)
        : Math.exp(-2*near)*(1-Math.exp(-5*(second-near)));
    }
  } else {
    addOctave(cells, 1.0);
    addOctave(cells * 2, 0.40);
    addOctave(cells * 4, 0.16);
  }

  // 先量这张高度场「本身有多陡」，再缩放到目标坡度：
  //   gx = (h[x+1] - h[x-1]) / 2   ← 每个像素的高度差（周期差分）
  //   rms = sqrt(mean(gx² + gy²))  ← 整张图的 RMS 坡度
  //   k   = targetSlope / rms      ← 让它恰好等于目标坡度
  let sumG = 0;
  for (let y = 0; y < size; y++) {
    const yUp = ((y - 1) + size) % size;
    const yDn = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xL = ((x - 1) + size) % size;
      const xR = ((x + 1) + size) % size;
      const gx = (height[y * size + xR] - height[y * size + xL]) * 0.5;
      const gy = (height[yDn * size + x] - height[yUp * size + x]) * 0.5;
      sumG += gx * gx + gy * gy;
    }
  }
  const rmsGrad = Math.sqrt(sumG / (size * size)) || 1e-6;
  // clamp 一下，避免极端参数把坡度推到离谱值
  const k = Math.max(0.2, Math.min(6, targetSlope / rmsGrad));

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    const yUp = ((y - 1) + size) % size;
    const yDn = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xL = ((x - 1) + size) % size;
      const xR = (x + 1) % size;
      // 高度差 → 法线（周期差分，所以接缝处也是连续的）
      const dhx = (height[y * size + xR] - height[y * size + xL]) * 0.5;
      const dhy = (height[yDn * size + x] - height[yUp * size + x]) * 0.5;
      let nx = -dhx * k;
      let ny = dhy * k; // Canvas rows run opposite to texture V.
      const nz = 1.0;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= len; ny /= len;
      const o = (y * size + x) * 4;
      data[o] = (nx * 0.5 + 0.5) * 255;
      data[o + 1] = (ny * 0.5 + 0.5) * 255;
      data[o + 2] = (nz / len * 0.5 + 0.5) * 255;
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = linearMipmap(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(SKIN_REPEAT.x, SKIN_REPEAT.y);
  tex.anisotropy = maxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// 「细腻平滑」不再用会露出格子的导入图，改成现算的无缝图：
// 24 格（颗粒比过去 32 格略大、更「块状」而不是「砂粒」），目标坡度 0.05（≈3°）。
// Generated only when “smooth” is selected; the default surface needs no map.

const FACE_EYE_CLOSED = CLOSED_EYES;

const printDefaults = { patternStyle: 'none', patternColor: '#F2B8C6', patternAlpha: .30, patternScale: 4 };
const FaceState = {
  presetId: DEFAULT_FACE_STATE.presetId,
  eyeStyle: null,
  mouthStyle: null,
  browStyle: null,
  lineColor: DEFAULT_FACE_STATE.lineColor,
  eyeColor: DEFAULT_FACE_STATE.eyeColor,
  highlightColor: DEFAULT_FACE_STATE.highlightColor,
  followEyes: DEFAULT_FACE_STATE.followEyes,
  pupilScale: DEFAULT_FACE_STATE.pupilScale,
  highlightOn: DEFAULT_FACE_STATE.highlightOn,
  highlightScale: DEFAULT_FACE_STATE.highlightScale,
  highlightStyle: 'eight',
  lashStyle: 'none',
  ...printDefaults,
  // 表皮肌理（第 33 轮）：直接选一张导入的法线贴图
  //   'none' 光滑 ｜ 'smooth' 细腻 ｜ 'gentle' 柔和起伏 ｜ 'light' 轻度起伏
  // smooth 是程序的现算图（导入那张平铺会露方格），其余两张在 assets/textures/Surface_*.webp。
  skinTexture: 'none',
  // 肌理强度（0..1）：乘在上面 SKIN_NORMAL_BASE 的基准坡度上
  skinStrength: 0.6,
  blushSize: 1.0,
  accX: 0, accY: 0, accScale: 1.0,
  accInstances: [],
  fxInstances: [],
  fxFollow: true,
  accSeq: 0,
  fxSeq: 0,
  fxScale: 1.0,
  heteroRight: DEFAULT_FACE_STATE.heteroRight,
  heteroOn: DEFAULT_FACE_STATE.heteroOn,
  tongueColor: DEFAULT_FACE_STATE.tongueColor,
  mouthColor: DEFAULT_FACE_STATE.mouthColor,
  blushColor: DEFAULT_FACE_STATE.blushColor,
  tearColor: DEFAULT_FACE_STATE.tearColor,
  angerColor: DEFAULT_FACE_STATE.angerColor,
  glassesColor: DEFAULT_FACE_STATE.glassesColor,
  glasses: DEFAULT_FACE_STATE.glasses,
  glassesStyle: DEFAULT_FACE_STATE.glassesStyle,
  blushStyle: DEFAULT_FACE_STATE.blushStyle,
  exprCategory: 'all',
  grabMode: 'area',
  grabRadius: 0.95,
  pokePresetId: 'surprised',
  grabReact: true,
  grabPresetId: 'surprised',
  // 【第 65 轮】坠落自动切换表情：开着时，果冻从空中摔下来会临时换成这套脸
  fallReact: true,
  fallPresetId: 'dumbfounded',
  // 【第 65 轮】勺子拍打：开启后点按 = 拿勺背拍一整块区域（不是戳一个点）
  smackMode: 'on',
  smackRadius: 1.0,
  blushScale: 1.0,
  // 惊讶眼环眼样式（可选开关）：开启后 wide / wideAngry / wideSad / wideCry 换成手绘稿的粗墨环眼
  wideRing: DEFAULT_FACE_STATE.wideRing,
  source: 'generated',   // generated | upload
  autoBlink: true,
  pokeReact: true,
  // 【本轮】戳击表情停留：满力度时这张脸保留多少秒（0.1~3.0，滑块可调）
  pokeHold: 0.5,
  blinkValue: 0,
  blinkTimer: -1,
  blinkWait: 2.6 + Math.random() * 3.0,
  reactTimer: 0,
  reactKind: 'poke',   // poke | fall —— 反应期该套用哪一套预设
  // 卖萌小动作带出来的临时表情：动作开始时换上，停留结束后回到原表情
  cuteReactTimer: 0,
  cuteReactPresetId: 'happy',
  cuteReactFree: null   // free 模式：{ eye, mouth, brow } 五官覆盖（空 = 跟随预设）
};

function getFacePreset() {
  return EXPRESSION_PRESETS.find(p => p.id === FaceState.presetId) || EXPRESSION_PRESETS[0];
}

/**
 * 反应期（戳击 / 坠落）该用哪套预设的 id。
 * 戳击走「戳击变成」，坠落走「坠落变成」，两者互不覆盖。
 */
function reactPresetId() {
  return FaceState.reactKind === 'grab' ? FaceState.grabPresetId
    : FaceState.reactKind === 'fall' ? FaceState.fallPresetId : FaceState.pokePresetId;
}

/** 当前生效的那套预设：戳击 / 揪起 / 坠落反应优先，其次是卖萌动作的临时表情，最后是用户选的表情 */
function activePresetNow() {
  if (windowFaceReaction && FaceState.reactTimer <= 0 && !entranceFace && FaceState.cuteReactTimer <= 0) return getPreset(windowFaceReaction.preset);
  if (FaceState.reactTimer > 0) return getPreset(reactPresetId());
  if (FaceState.cuteReactTimer > 0 && FaceState.source === 'generated' && !FaceState.cuteReactFree) return getPreset(FaceState.cuteReactPresetId);
  return getFacePreset();
}

/** 当前生效的眼型（含反应 / 入场 / 卖萌动作的临时表情覆盖） */
function effectiveEyeStyle() {
  if (FaceState.reactTimer > 0) return getPreset(reactPresetId()).eyes;
  if (entranceFace) return getPreset(entranceFace.preset).eyes;
  if (FaceState.cuteReactTimer > 0 && FaceState.source === 'generated') {
    if (FaceState.cuteReactFree) return FaceState.cuteReactFree.eye || FaceState.eyeStyle || getFacePreset().eyes;
    return getPreset(FaceState.cuteReactPresetId).eyes;
  }
  if (windowFaceReaction) return getPreset(windowFaceReaction.preset).eyes;
  return FaceState.eyeStyle || getFacePreset().eyes;
}

function currentFaceParams() {
  const st = {
    presetId: FaceState.presetId,
    eyeStyle: FaceState.eyeStyle,
    mouthStyle: FaceState.mouthStyle,
    browStyle: FaceState.browStyle,
    lineColor: FaceState.lineColor,
    eyeColor: FaceState.eyeColor,
    highlightColor: FaceState.highlightColor,
    followEyes: FaceState.followEyes,
    pupilScale: FaceState.pupilScale,
    highlightOn: FaceState.highlightOn,
    highlightScale: FaceState.highlightScale,
    highlightStyle: FaceState.highlightStyle,
    lashStyle: FaceState.lashStyle,
    patternStyle: FaceState.patternStyle,
    patternColor: FaceState.patternColor,
    patternAlpha: FaceState.patternAlpha,
    blushSize: FaceState.blushSize,
    accX: FaceState.accX,
    accY: FaceState.accY,
    accScale: FaceState.accScale,
    fxScale: FaceState.fxScale,
    heteroRight: FaceState.heteroRight,
    heteroOn: FaceState.heteroOn,
    tongueColor: FaceState.tongueColor,
    mouthColor: FaceState.mouthColor,
    blushColor: FaceState.blushColor,
    tearColor: FaceState.tearColor,
    angerColor: FaceState.angerColor,
    glassesColor: FaceState.glassesColor,
    glasses: FaceState.glasses,
    glassesStyle: FaceState.glassesStyle,
    blushStyle: FaceState.blushStyle,
    accessories: visibleAccInstances(),
    extras: visibleFxInstances(),
    blushScale: FaceState.blushScale,
    wideRing: FaceState.wideRing
  };
  if (FaceState.reactTimer > 0) {
    // 戳击 / 坠落反应：整张脸临时换成用户选的那套预设
    const rp = getPreset(reactPresetId());
    st.presetId = rp.id;
    st.eyeStyle = null;
    st.mouthStyle = null;
    st.browStyle = null;
    st.extras = presetFxLayout(rp.extras || [], 'PK');
  } else if (entranceFace) {
    const rp = getPreset(entranceFace.preset);
    st.presetId = rp.id;
    st.eyeStyle = st.mouthStyle = st.browStyle = null;
    const effects = entranceFace.phase === 'land' ? []
      : entranceFace.phase === 'happy' ? ['hearts']
      : entranceFace.phase === 'wink' ? ['sparkles'] : [];
    st.extras = presetFxLayout(effects, 'ENTRY');
  } else if (FaceState.cuteReactTimer > 0 && FaceState.source === 'generated') {
    if (FaceState.cuteReactFree) {
      // 自由变换：保留当前预设和其余五官，只替换这里选中的眼型 / 嘴型 / 眉毛
      const f = FaceState.cuteReactFree;
      st.eyeStyle = f.eye || st.eyeStyle;
      st.mouthStyle = f.mouth || st.mouthStyle;
      st.browStyle = f.brow || st.browStyle;
    } else {
      // 卖萌小动作发生时的临时表情：整张脸换成动作对应预设，停留结束后由 updateFaceAnimation 还原
      const cp = getPreset(FaceState.cuteReactPresetId);
      st.presetId = cp.id;
      st.eyeStyle = st.mouthStyle = st.browStyle = null;
      st.extras = presetFxLayout(cp.extras || [], 'CUTE');
    }
  } else if (windowFaceReaction) {
    st.presetId = windowFaceReaction.preset;
    st.eyeStyle = st.mouthStyle = st.browStyle = null;
    st.extras = presetFxLayout(getPreset(st.presetId).extras || [], 'WINDOW');
  }
  return st;
}

/** 重新绘制生成贴图：表情本体 / 全身花纹 / 装饰层分开三张 */
let _faceMapsRefreshQueued = false;
let _faceMapsRefreshList = null;
function queueFaceMapRefresh(textures) {
  if (!textures || !textures.length) return;
  // 攒成一次刷新：本帧里多次 redrawFace（例如边拖滑块边重画）只刷最后一批
  if (!_faceMapsRefreshList) _faceMapsRefreshList = [];
  for (const tex of textures) if (!_faceMapsRefreshList.includes(tex)) _faceMapsRefreshList.push(tex);
  if (_faceMapsRefreshQueued) return;
  _faceMapsRefreshQueued = true;
  // 放到下一帧：画稿重画本身已经在主线程上，派生图（半分辨率高度/粗糙/法线）
  // 不跟当前帧抢时间，攒成一次刷新。
  setTimeout(() => {
    _faceMapsRefreshQueued = false;
    const list = _faceMapsRefreshList || [];
    _faceMapsRefreshList = null;
    for (const tex of list) {
      try { refreshDerivedMaps(tex, { key: 'surfaceDecalMaps' }); } catch (e) {}
    }
  }, 0);
}
// 四层贴花各自的画稿签名：内容没变的层不再重画，也不重算它的 PBR 三贴图。
// 拖动 / 缩放 / 旋转小配饰只改装饰层，五官、红晕带、腮红一个字都没变 —— 之前每次
// 都把四张画布全画一遍、四套派生贴图全算一遍，戳击和拖配饰就是这么卡起来的。
const _decalLayerSigs = { face: null, band: null, deco: null, blush: null };
const gaze = { x: 0, y: 0, active: false, elapsed: 0 };
const eyeAnchor = new THREE.Vector3();
window.addEventListener('pointermove', e => {
  gaze.active = true;
  gaze.clientX = e.clientX; gaze.clientY = e.clientY;
}, { passive: true });
function releaseGaze() { gaze.active = false; }
window.addEventListener('blur', releaseGaze);
document.documentElement.addEventListener('pointerleave', releaseGaze);
window.addEventListener('pointerup', e => { if (e.pointerType === 'touch') releaseGaze(); });

// Cache the front vertex nearest the eyes in rest space, but project its
// deformed position so dragging or zooming moves the gaze origin too.
function projectEyes(mesh) {
  const { restPos, position, isBody } = mesh.geometry.attributes;
  const decal = mesh.userData.decal;
  if (decal.eyeVertex == null) {
    let best = Infinity;
    for (let i = 0; i < restPos.count; i++) {
      if (restPos.getZ(i) < 0 || (isBody && isBody.getX(i) < .5)) continue;
      const d = (restPos.getX(i) - decal.ux0) ** 2 + (restPos.getY(i) - decal.uy0) ** 2;
      if (d < best) { best = d; decal.eyeVertex = i; }
    }
  }
  if (decal.eyeVertex == null) return false;
  mesh.localToWorld(eyeAnchor.fromBufferAttribute(position, decal.eyeVertex)).project(camera);
  return Math.abs(eyeAnchor.z) <= 1;
}
function updateGaze(dt) {
  if (!FaceState.followEyes || FaceState.source !== 'generated' || !currentBody?.faceMesh ||
      !canFollowEyes(effectiveEyeStyle()) || FaceState.blinkValue > .85) return;
  gaze.elapsed += dt;
  if (gaze.elapsed < 1 / 30) return;
  const ease = 1 - Math.exp(-18 * gaze.elapsed);
  gaze.elapsed = 0;
  let x = 0, y = 0;
  if (gaze.active && projectEyes(currentBody.faceMesh)) {
    const r = renderer.domElement.getBoundingClientRect();
    const dx = gaze.clientX - r.left - (.5 + eyeAnchor.x * .5) * r.width;
    const dy = gaze.clientY - r.top - (.5 - eyeAnchor.y * .5) * r.height;
    const distance = Math.hypot(dx, dy, Math.max(40, Math.min(r.width, r.height) * .19));
    x = dx / distance; y = dy / distance;
  }
  const step = (v, target) => Math.abs(v - target) < .035 ? target : v + (target - v) * ease;
  const nextX = step(gaze.x, x), nextY = step(gaze.y, y);
  if (Math.hypot(nextX - gaze.x, nextY - gaze.y) < .015 && (x || y || (!gaze.x && !gaze.y))) return;
  gaze.x = nextX; gaze.y = nextY;
  redrawFace({ blink: FaceState.blinkValue, gazeOnly: true });
}
function decalLayerSig(params, layer, blink) {
  const st = { ...params };
  if (layer !== 'deco') delete st.accessories;
  if (layer !== 'deco' && layer !== 'band') delete st.extras;
  return (layer === 'face' ? String(blink || 0) : '') + JSON.stringify(st);
}
function redrawFace(opts = {}) {
  if (FaceState.source !== 'generated') return;
  const params = currentFaceParams();
  const blinkNow = opts.blink || 0;
  const dirty = [];
  // 四张图分别承担不同的「上下关系」（详见上面四层贴花的说明）：
  //   ① 五官    —— 最底层贴花
  //   ② 红晕带  —— 皮肤血色，画在五官**之下**
  //   ③ 装饰/特效 —— 贴上去的东西，画在五官**之上**
  //   ④ 腮红    —— 皮肤血色，画在装饰**之上**
  const sigFace = decalLayerSig(params, 'face', blinkNow) + (params.followEyes ? `:${gaze.x}:${gaze.y}` : '');
  if (sigFace !== _decalLayerSigs.face) {
    _decalLayerSigs.face = sigFace;
    renderFace(faceCanvas, params, { gazeX: gaze.x, gazeY: gaze.y, blink: blinkNow, layer: 'face', patternInFace: false, reliefCanvas: faceReliefCanvas });
    faceTexture.needsUpdate = true;
    dirty.push(faceTexture);
  }
  if (opts.gazeOnly) { queueFaceMapRefresh(dirty); return; }
  const sigBand = decalLayerSig(params, 'band', blinkNow);
  if (sigBand !== _decalLayerSigs.band) {
    _decalLayerSigs.band = sigBand;
    renderFace(bandCanvas, params, { layer: 'band', reliefCanvas: bandReliefCanvas });
    bandTexture.needsUpdate = true;
    dirty.push(bandTexture);
  }
  const sigDeco = decalLayerSig(params, 'deco', blinkNow);
  if (sigDeco !== _decalLayerSigs.deco) {
    _decalLayerSigs.deco = sigDeco;
    renderFace(decoCanvas, params, { layer: 'deco', patternInDeco: false, reliefCanvas: decoReliefCanvas });
    decoTexture.needsUpdate = true;
    dirty.push(decoTexture);
  }
  const sigBlush = decalLayerSig(params, 'blush', blinkNow);
  if (sigBlush !== _decalLayerSigs.blush) {
    _decalLayerSigs.blush = sigBlush;
    renderFace(blushCanvas, params, { layer: 'blush', reliefCanvas: blushReliefCanvas });
    blushTexture.needsUpdate = true;
    dirty.push(blushTexture);
  }
  // 表情 / 花纹变化后，只有真正重画过的层才重算它的 PBR 三贴图
  queueFaceMapRefresh(dirty);

  // 空图层就别画了：整块果冻的三角形对着一张全透明的图过一遍，纯属浪费。
  // 红晕层只在真的挂了 flush / blushy 时才有内容；腮红层看预设的红晕强度。
  const bandOn = (params.extras || []).some(it => it && (it.sid === 'flush' || it.sid === 'blushy' || it.sid === 'gloom' || it.sid === 'gloomPink'));
  const blushAmt = blushStrength(params);
  if (currentBody && currentBody.bandMesh) currentBody.bandMesh.visible = bandOn;
  if (currentBody && currentBody.blushMesh) currentBody.blushMesh.visible = blushAmt > 0.01;

  syncPrint();
  if (currentBody && currentBody.decoMesh) {
    currentBody.decoMesh.visible = FaceState.source === 'generated';
  }


  // ---- 表皮肌理（第 33 轮）：导入的法线贴图 ----
  // 这里不再生成任何像素，只决定「挂哪张图 + 挂多强」：
  //   skinKind 选一张 assets/textures/Surface_*.webp
  //   normalScale = 该图的基准坡度 × 肌理强度滑块（0.10~1.00）
  // 贴图本身的 repeat 已在加载时设好（覆盖全部表面），这里只动强度。
  const skinKind = FaceState.skinTexture || 'none';
  ensureSkinNormal(skinKind);
  if (skinKind !== 'none' && skinNormalTextures[skinKind]) {
    Config.skinTexture = skinNormalTextures[skinKind];
    const strength = FaceState.skinStrength == null ? 0.6 : FaceState.skinStrength;
    const base = SKIN_NORMAL_BASE[skinKind] == null ? 1.0 : SKIN_NORMAL_BASE[skinKind];
    // 0.10 是下限：滑块拉到最左也保留一丝可见起伏，避免「选了却像没选」
    Config.skinNormalScale = base * (0.10 + 0.90 * Math.max(0, Math.min(1, strength)));
  } else {
    Config.skinTexture = null;
    Config.skinNormalScale = 0;
  }
  // 肌理是材质属性，变化后要同步到已经建好的本体上（换色 / 换肌理都不用重建模型）
  if (currentBody) applySkinToCurrent();
  // 表情变了 → 立刻替换对应的声学参数（正在响的那句也会被实时调整）
  syncVoiceProfile();
  // 外观参数变化：先静置一小段再继续解算，避免画面立刻抖一下。
  // 自动眨眼 / 戳击反应这类「动画帧」要传 settle:false，否则每眨一次眼
  // 都会把物理冻结 1.2 秒，果冻看起来像一直在发呆。
  if (opts.settle !== false && currentBody && currentBody.settle) currentBody.settle(1.2);
}

/** 自定义法线贴图的行只有在选了「自定义」时才显示（绑定在 UI 初始化时赋值） */
let syncSkinCustomRows = () => {};

/** 肌理强度滑块只在选了肌理时才显示 */
function syncSkinStrengthRow() {
  const row = document.getElementById('skinStrengthRow');
  if (!row) return;
  const on = (FaceState.skinTexture || 'none') !== 'none';
  row.style.display = on ? '' : 'none';
}

/** 把表皮肌理（normalMap）同步到已经建好的本体材质上 */
function applySkinToCurrent() {
  if (!currentBody) return;
  const tex = Config.skinTexture || null;
  const ns = tex ? (Config.skinNormalScale == null ? 1 : Config.skinNormalScale) : 0;
  currentBody.physicsData.forEach(data => {
    const m = data.mesh.material;
    if (!m) return;
    // 贴片（表情 / 装饰）不吃肌理，只有本体有
    if (data.isFace) return;

    // ---- 为什么不再每次都给 needsUpdate ----
    // 给材质置 needsUpdate 会让渲染器把这套材质重新编译一条 WebGPU 渲染管线。
    // 拖一次「肌理强度」滑块 = 几十次赋值 = 几十条管线（实测一次滑动 +24 条），
    // 管线缓存一路涨，最后 GPU 设备被拖坏（画面上出现
    // 「createBuffer failed … mappedAtCreation == true」的红条，之后就不出画面了）。
    // 实测同一个材质的 normalScale 直接改 x / y 是**实时生效**的
    // （0 条新管线，画面确实变了），所以只有「换图」（null ↔ 贴图，会改变着色器）
    // 才需要 needsUpdate；强度只是改一个 uniform，原地改就行。
    const mapChanged = m.normalMap !== tex;
    m.normalMap = tex;
    if (!m.normalScale || typeof m.normalScale !== 'object') {
      m.normalScale = { x: ns, y: ns };
    } else {
      m.normalScale.x = ns;
      m.normalScale.y = ns;
    }
    if (mapChanged) m.needsUpdate = true;
  });
}

/**
 * 戳击 / 拍打 / 落地时的表情联动
 * @param {number} strength 0..1 以上，越大反应越久
 * @param {'poke'|'fall'} kind 决定临时换成哪套预设（戳击变成 / 坠落变成）
 */
function triggerFaceReact(strength = 1, kind = 'poke') {
  if (FaceState.source !== 'generated') return;
  // 坠落反应受开关控制：关掉就完全不触发（m08911）
  if (kind === 'fall' && !FaceState.fallReact) return;
  // 被揪起来时的表情同样受开关控制（m29031）
  if (kind === 'grab' && !FaceState.grabReact) return;
  if (entranceFace && kind === 'fall') return;
  entranceFace = null;
  // 戳击 / 揪起 / 坠落反应优先级更高：把卖萌动作的临时表情收掉，免得互相抢
  FaceState.cuteReactTimer = 0;
  FaceState.cuteReactFree = null;
  FaceState.reactKind = kind;
  FaceState.reactTimer = kind === 'poke'
    ? Math.max(0.1, Math.min(6, FaceState.pokeHold * (0.68 + 0.32 * Math.min(1.3, strength))))
    : kind === 'grab'
      // 揪着时一直保持，松手后由 finishPointerDrag 缩短收尾（见 5155 附近）
      ? 3600
      : Math.min(1.25, 0.55 + 0.32 * strength);
  // 反应开始 → 立刻换成对应那套预设的声线
  syncVoiceProfile();
  FaceState.blinkTimer = -1;
  FaceState.blinkValue = 0;
  redrawFace({ blink: 0, settle: false });
}

/** 每帧：自动眨眼 + 戳击反应恢复 */
function finishEntranceFace() {
  if (!entranceFace) return;
  entranceFace = null;
  redrawFace({ blink: 0, settle: false });
}

function updateEntranceFace(dt) {
  const entry = entranceFace;
  if (!entry) return;
  if (entry.body !== currentBody || FaceState.source !== 'generated' || currentBody.isDragging) {
    finishEntranceFace();
    return;
  }
  entry.elapsed += dt;
  if (entry.phase === 'air') {
    if (currentBody.lastLandAt > 0) {
      entry.phase = 'land'; entry.preset = 'squeeze'; entry.elapsed = 0;
      redrawFace({ blink: 0, settle: false });
    } else if (entry.elapsed > 5) {
      // Never leave a temporary face behind if the landing was interrupted.
      finishEntranceFace();
    }
  } else if (entry.phase === 'land' && entry.elapsed >= 0.42) {
    entry.phase = 'happy'; entry.preset = 'happy'; entry.elapsed = 0;
    redrawFace({ blink: 0, settle: false });
  } else if (entry.phase === 'happy' && entry.elapsed >= 1.25) {
    entry.phase = 'wink'; entry.preset = 'blink'; entry.elapsed = 0;
    redrawFace({ blink: 0, settle: false });
  } else if (entry.phase === 'wink' && entry.elapsed >= 0.65) {
    finishEntranceFace();
  }
}

function updateFaceAnimation(dt) {
  if (FaceState.source !== 'generated') return;

  if (FaceState.reactTimer > 0) {
    // 揪着不放时表情一直保持：不倒数、不自动恢复
    if (FaceState.reactKind === 'grab' && FaceState.grabReact && isDragging && grabLiftReacted) return;
    FaceState.reactTimer -= dt;
    if (FaceState.reactTimer <= 0) {
      FaceState.reactTimer = 0;
      redrawFace({ blink: 0, settle: false });
      // 反应结束 → 声线回到当前表情
      syncVoiceProfile();
    }
    return;
  }

  // 卖萌小动作带出来的临时表情：到点自己散掉，回到用户选的原表情
  if (FaceState.cuteReactTimer > 0) {
    FaceState.cuteReactTimer -= dt;
    if (FaceState.cuteReactTimer <= 0) {
      FaceState.cuteReactTimer = 0;
      FaceState.cuteReactFree = null;
      redrawFace({ blink: 0, settle: false });
      syncVoiceProfile();
    }
    return;
  }

  if (entranceFace || !FaceState.autoBlink || FACE_EYE_CLOSED.has(effectiveEyeStyle())) return;

  const dur = 0.24;
  if (FaceState.blinkTimer >= 0) {
    FaceState.blinkTimer += dt;
    const u = FaceState.blinkTimer / dur;
    if (u >= 1) {
      FaceState.blinkTimer = -1;
      FaceState.blinkValue = 0;
      FaceState.blinkWait = 1.8 + Math.random() * 4.0;
      redrawFace({ blink: 0, settle: false });
      return;
    }
    const v = Math.min(1, Math.sin(Math.PI * u) * 1.7);
    if (Math.abs(v - FaceState.blinkValue) > 0.06) {
      FaceState.blinkValue = v;
      redrawFace({ blink: v, settle: false });
    }
  } else {
    FaceState.blinkWait -= dt;
    if (FaceState.blinkWait <= 0) {
      FaceState.blinkTimer = 0;
      FaceState.blinkValue = 0;
    }
  }
}

/** 把上传的图片装进同一张画布（等比缩放居中，保留透明底） */
function applyUploadedImage(img) {
  const w = img.width || img.naturalWidth || 1;
  const h = img.height || img.naturalHeight || 1;
  const ctx = faceCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, FACE_CANVAS_SIZE, FACE_CANVAS_SIZE);
  const scale = Math.min(FACE_CANVAS_SIZE / w, FACE_CANVAS_SIZE / h);
  const dw = w * scale, dh = h * scale;
  ctx.drawImage(img, (FACE_CANVAS_SIZE - dw) / 2, (FACE_CANVAS_SIZE - dh) / 2, dw, dh);
  // 上传图没有语义分层：整张浮雕画布标成「旧算法」，高度图沿用以前的 alpha + 反亮度
  const rctx = faceReliefCanvas.getContext('2d');
  rctx.setTransform(1, 0, 0, 1, 0, 0);
  rctx.globalAlpha = 1;
  rctx.fillStyle = 'rgb(128,255,0)';
  rctx.fillRect(0, 0, FACE_CANVAS_SIZE, FACE_CANVAS_SIZE);
  // 画布内容被上传图覆盖了，得让「五官层没变就不重画」的签名失效，恢复生成五官时才会重画
  _decalLayerSigs.face = null;
  FaceState.source = 'upload';
  faceTexture.needsUpdate = true;
  queueFaceMapRefresh([faceTexture]);
  if (currentBody && currentBody.decoMesh) currentBody.decoMesh.visible = false;
}
function restoreGeneratedFace() {
  FaceState.source = 'generated';
  FaceState.blinkTimer = -1;
  FaceState.blinkValue = 0;
  redrawFace({ blink: 0 });
}

Config.faceTexture = faceTexture;
Config.decoTexture = decoTexture;
Config.patternTexture = patternTexture;

// 表皮肌理默认光滑：不挂任何法线图
Config.skinTexture = null;
Config.skinNormalScale = 0;
redrawFace({ blink: 0 });

let faceUIReady = false;
let faceStatusEl = null;
let expressionGridEl = null;
let eyeStyleSelect = null;
let mouthStyleSelect = null;
let browStyleSelect = null;

function getMaterial(colorHex = null, isToon = false) {
  if (isToon) {
    return new THREE.MeshToonNodeMaterial({
      color: colorHex || 0xffffff,
      vertexColors: !colorHex,
      clipShadows: true
    });
  } else {
    // 【第 80 轮】渲染风格扩展：写实果冻之外再给 4 种材质风格，
    // 只覆盖观感相关参数，不改几何与物理。
    const style = Config.styleType || 'realistic';
    const styleOverride = {
      glass:   { roughness: 0.02, transmission: 1.0, clearcoat: 1.0, envMapIntensity: 1.5, dispersion: 0.07, iridescence: 0.25, iridescenceIOR: 1.5, thickness: (Config.thickness || 1) * 1.3, attenuationDistance: (Config.attenuationDistance || 1) * 1.8 },
      matte:   { roughness: 0.85, transmission: 0.22, clearcoat: 0.05, sheen: 0.7, sheenRoughness: 0.8, envMapIntensity: 0.65, dispersion: 0.0, iridescence: 0.0, thickness: (Config.thickness || 1) * 0.8 },
      candy:   { roughness: 0.07, transmission: 0.42, clearcoat: 1.0, clearcoatRoughness: 0.02, envMapIntensity: 1.25, dispersion: 0.05, iridescence: 0.15, iridescenceIOR: 1.4, metalness: 0.04, thickness: (Config.thickness || 1) * 1.1 },
      crystal: { roughness: 0.12, transmission: 0.88, clearcoat: 0.9, envMapIntensity: 1.6, dispersion: 0.12, iridescence: 0.9, iridescenceIOR: 1.7, thickness: (Config.thickness || 1) * 1.5, attenuationDistance: (Config.attenuationDistance || 1) * 2.2 },
    }[style] || {};
    return ambientTransmission.material(new THREE.MeshPhysicalNodeMaterial({
      color: colorHex || 0xffffff,
      vertexColors: !colorHex,
      roughness: styleOverride.roughness ?? Config.roughness,
      metalness: styleOverride.metalness ?? Config.metalness,
      clearcoat: styleOverride.clearcoat ?? Config.clearcoat,
      clearcoatRoughness: styleOverride.clearcoatRoughness ?? 0.05,
      transmission: styleOverride.transmission ?? Config.transmission,
      thickness: styleOverride.thickness ?? Config.thickness,
      ior: Config.ior,
      // 色散：光穿过果冻时不同波长折射角不同，边缘会析出一圈彩虹。
      // 参考站（jelly.scottsun.io）的果冻材质里有 dispersion，这里补上。
      dispersion: styleOverride.dispersion ?? (Config.dispersion == null ? 0.03 : Config.dispersion),
      attenuationDistance: styleOverride.attenuationDistance ?? Config.attenuationDistance,
      attenuationColor: (Config.colorMode === 'solid' ? Config.solidColor : Config.attenuationColor).clone(),
      iridescence: styleOverride.iridescence ?? Config.iridescence,
      iridescenceIOR: styleOverride.iridescenceIOR ?? Config.iridescenceIOR,
      sheen: styleOverride.sheen ?? Config.sheen,
      sheenColor: Config.sheenColor.clone(),
      sheenRoughness: styleOverride.sheenRoughness ?? Config.sheenRoughness,
      side: THREE.FrontSide,
      clipShadows: true,
      specularIntensity: 0.85,
      // 环境反射强度：参考站给的是 1.05，果冻边缘会因此吃到一圈环境光的高光，
      // 「透 + 亮」的观感有一半来自这里。
      envMapIntensity: styleOverride.envMapIntensity ?? (Config.envMapIntensity == null ? 1.05 : Config.envMapIntensity),
      // 【第 34 轮】这里不再挂花纹贴图。
      // 花纹改由「印花层」（patternOverlay，见 buildAnimal）叠在本体表面：
      // 作为 map 用时，白色底 + 16% 花纹乘上去几乎看不出变化，颜色也会被拉淡。
      // 挂 null 之后本体只保留顶点色渐变，花纹由叠加层按画出来的颜色显示。
      // ---- 表皮肌理（第 28 轮）：真正的表面起伏 ----
      // 用 normalMap 而不是 map：map 只能把颜色乘暗（顶点色 × 贴图），
      // 画不出「凹下去的软褶」和「鼓起来的棱线」——两种肌理都要靠光照区分高低。
      // 也不用 bumpMap：three r187 的 NodeMaterial 渲染路径里根本没有它的实现。
      normalMap: Config.skinTexture || null,
      normalScale: new THREE.Vector2(
        Config.skinTexture ? (Config.skinNormalScale == null ? 1 : Config.skinNormalScale) : 1,
        Config.skinTexture ? (Config.skinNormalScale == null ? 1 : Config.skinNormalScale) : 1
      ),
    }));
  }
}

function buildAnimal(type) {
  let allGeos = [];
  const h = 3.8 * Config.heightScale;
  const R = 3.2;
  const isToon = Config.styleType === 'toon' || Config.styleType === 'toonFlat';

  const shape = Config.bodyShape || 'dome';
  const bodyGeo = new THREE.LatheGeometry(jellyProfile(shape, h), 128);
  const smoothProfileGeo = bodyGeo.clone();
  applyMoldFlutes(bodyGeo, shape, h);
  const pos = bodyGeo.attributes.position;
  const bodyCols = [];

  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i);
    let t = Math.max(0, Math.min(1, y / h));
    let mixStart = Config.gradientPos - Config.gradientRange / 2;
    let mixEnd = Config.gradientPos + Config.gradientRange / 2;
    let range = mixEnd - mixStart;
    if (range < 0.01) range = 0.01;

    let mixT = (t - mixStart) / range;
    mixT = Math.max(0, Math.min(1, mixT));
    let smoothMixT = mixT * mixT * (3 - 2 * mixT);

    let c = new THREE.Color();
    if (Config.colorMode === 'solid') c.copy(Config.solidColor);
    else c.lerpColors(Config.colorBody, Config.colorTop, smoothMixT);
    bodyCols.push(c.r, c.g, c.b);
  }
  bodyGeo.setAttribute('color', new THREE.Float32BufferAttribute(bodyCols, 3));
  allGeos.push(bodyGeo);
  // 本体几何单独留一份：贴图投影只打在本体上，耳朵永远不被装饰 / 表情层覆盖
  const bodyOnlyGeo = bodyGeo.clone();

  // ============================================================
  // 耳朵：统一由 ears.js 生成（外耳壳 / 内耳分开着色）
  //   · 外耳 = 「耳朵颜色」，内耳 = 「耳朵内侧颜色」，两色独立可调
  //   · 每只耳朵都是规整拓扑，合并后照常参与 XPBD 形变
  // ============================================================
  const earParts = buildEars(type, h, earSurfaceOffset(shape, h));
  const setEarColor = (geo, col) => {
    if (Config.colorMode === 'solid' && Config.solidEarsFollow) col = Config.solidColor;
    const count = geo.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = col.r;
      cols[i * 3 + 1] = col.g;
      cols[i * 3 + 2] = col.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  };
  earParts.outer.forEach(g => {
    const gg = g.clone();
    setEarColor(gg, Config.colorEars);
    allGeos.push(gg);
  });
  earParts.inner.forEach(g => {
    const gg = g.clone();
    setEarColor(gg, Config.colorEarInner || Config.colorEars);
    allGeos.push(gg);
  });


  const normalizedGeos = allGeos.map(geo => {
    let g = geo.clone();
    // Preserve each surface's authored UVs. Ear patches have their own UVs;
    // body-only print/decal layers use isBody to exclude them explicitly.
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      const uv = new Float32Array(count * 2);
      const WHITE_U = 2 / 512;
      for (let i = 0; i < count; i++) { uv[i * 2] = WHITE_U; uv[i * 2 + 1] = WHITE_U; }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    g.deleteAttribute('normal');
    if (!g.attributes.color) {
      const count = g.attributes.position.count;
      const cols = new Float32Array(count * 3).fill(1.0);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
    // ---- 标出「哪些顶点属于车削本体」----
    // 合并之后本体的顶点和耳朵 / 角的顶点在同一个 BufferGeometry 里，
    // 物理层分不出谁是谁。但有一处非常需要知道：单点揪起时的「轴对称恢复」
    // （softbody.body.js 的 _enforceAxisymmetry）只对本体成立 ——
    // 本体是旋成体，耳朵不是。不分青红皂白地按圈抹平，会把耳朵揉成一团皱褶
    // （正是用户截图里那片「披在脖子上的褶皱披肩」）。
    // 所以在这里给每个几何写一个 0/1 标记，合并后按标记判断。
    {
      const count = g.attributes.position.count;
      const mark = new Float32Array(count).fill(geo === bodyGeo ? 1 : 0);
      g.setAttribute('isBody', new THREE.BufferAttribute(mark, 1));
      g.setAttribute('softPart', new THREE.BufferAttribute(new Float32Array(count).fill(geo.userData.softPart || 0), 1));
      // Inner colour patches sit over a closed ear: never refract twice through them.
      const opticalPart = geo === bodyGeo ? 0 : (allGeos.indexOf(geo) <= earParts.outer.length ? geo.userData.softPart || 1 : -1);
      g.setAttribute('opticalPart', new THREE.BufferAttribute(new Float32Array(count).fill(opticalPart), 1));
    }
    g = g.toNonIndexed();
    return g;
  });

  let mergedGeo = mergeGeometries(normalizedGeos);
  if (!mergedGeo) return null;
  
  mergedGeo = mergeVertices(mergedGeo, 0.01); 
  mergedGeo.computeVertexNormals();

  let meshEntries = [];
  const bodyMat = getMaterial(null, isToon);
  // ============================================================
  // 物理轮廓：从**本体几何的真实顶点**统计「高度 → 最大半径」，
  // 不再用曲线采样，也不再用一条假的椭球公式。
  //
  // 为什么不能用曲线采样：
  //   车削曲线是从「底面圆心 (0,0)」开始的，紧跟着就是外沿 (3.2, 0)，
  //   曲线采样表里 y≈0 的半径会是 0 —— 物理网格的底盘会被算成一个点，
  //   一解算就塌。几何顶点的「每个高度的最大半径」才是真正的轮廓。
  //
  // 为什么不能用假椭球：
  //   以前 softbody.body.js 写的是 radiusAt(y)=3.2·√(1-t²)+0.16，
  //   底部比真实轮廓大 5%、顶部还有 0.71 的半径（真实是收成一点的）。
  //   物理形状 ≠ 渲染形状 → 顶点绑定天生偏 → 揪起来时外表会被拉成怪形。
  // ============================================================
  const bodyProfile = (() => {
    const attr = smoothProfileGeo.attributes.position;
    // Each lathe ring already has an exact shared height. Preserve those heights
    // instead of quantizing them into bins and extending empty bins into steps.
    const radiusByY = new Map();
    for (let i = 0; i < attr.count; i++) {
      const y = attr.getY(i);
      const r = Math.hypot(attr.getX(i), attr.getZ(i));
      // The bottom center shares a height with rim samples: keep the outer radius.
      radiusByY.set(y, Math.max(radiusByY.get(y) || 0, r));
    }
    const samples = Array.from(radiusByY, ([y, r]) => ({ y, r }))
      .sort((a, b) => a.y - b.y);
    return {
      samples,
      height: samples[samples.length - 1].y - samples[0].y,
      maxRadius: Math.max(...samples.map(s => s.r)),
    };
  })();
  smoothProfileGeo.dispose();
  meshEntries.push({ geo: mergedGeo, mat: bodyMat, isFace: false, profile: bodyProfile, softSolids: earParts.solids || [] });

  // ============================================================
  // 表情层 / 装饰层：**直接画在皮肤上**（第 70 轮）
  //
  // 为什么不再用「投影贴片」：
  //   以前表情是一块独立的平面网格，用射线打到果冻上再沿法线抬 0.035。
  //   它始终浮在皮肤外侧的半空中 —— 果冻一扭、一揪，那块网格不会跟着弯曲，
  //   于是脸上的五官和皮肤之间出现一条缝，看起来就是「缩裹悬浮在果冻上的贴纸」。
  //
  //   现在改成：网格和本体**共用同一份 BufferGeometry**（物理每帧往那一份里写顶点），
  //   材质里用片元自己的局部坐标 (x, y) 反算贴图坐标。这样贴花是「长在皮肤上的」，
  //   随形变一起弯，不存在悬浮，也不需要抬升量。
  //
  // 图层顺序（从后往前，数字是 renderOrder）：
  //   本体 → 花纹印花(1) → 红晕带(9) → 五官(10) → 装饰 / 特效(11) → 腮红(12)
  //   详见下方「四层贴花」那一段：谁盖谁完全由这个顺序决定。
  // ============================================================

  const decoOn = Boolean(Config.decoTexture || decoTexture);
  const decoTex = Config.decoTexture || decoTexture;
  // 量出「车削 UV 的 v → (高度, 半径)」查表：2D 设计稿要按它换算到身体上
  // （v 不是高度：LatheGeometry 按剖面弧长分配 v）。
  decoWrapProfile = decoOn ? buildLatheProfile(bodyOnlyGeo, 256) : null;

  let box = new THREE.Box3();
  meshEntries.forEach(e => { e.geo.computeBoundingBox(); box.union(e.geo.boundingBox); });
  const size = new THREE.Vector3(); box.getSize(size);
  // 缩放基准只取「果冻本体高度」（不带耳朵）：
  // 否则耳朵一长，整体包围盒变高 → 本体被等比缩小，耳朵看起来反而更短
  const autoScale = 3.0 / (h || 1);
  // 重采样要把表情画布坐标换算回世界坐标，这里把本体高度存下来
  decoWrapHeight = h || 3.8;

  let body = new SoftBody(meshEntries, autoScale, new THREE.Vector3(0, 0, 0));
  body.stretchScale = Config.stretchScale == null ? 0.75 : Config.stretchScale;
  body.grabMode = FaceState.grabMode || 'area';
  body.grabRadius = FaceState.grabRadius == null ? 0.95 : FaceState.grabRadius;
  if (body.setWireframe) body.setWireframe(Config.showMeshWire === true);
  // ---- 花纹印花层：把图案「印」在本体表面 ----
  // 和本体共用同一份 BufferGeometry：物理每帧把顶点写回去，印花自然跟着一起
  // 拉伸 / 回弹，不会和本体错位，也不用多存一份顶点数据。
  // 用透明混合而不是当 map 用，花纹颜色才不会被本体颜色冲淡。
  {
    const bodyEntry = body.physicsData.find(d => !d.isFace && !d.isDeco);
    if (bodyEntry && bodyEntry.mesh) {
      const overlayMat = makeLitOverlayMaterial({
        color: 0xffffff, map: patternTexture,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        side: THREE.FrontSide, clipShadows: false,
      });
      // Ear UVs belong to the ear. Body print opacity is explicitly masked,
      // rather than forcing ear UVs into one supposedly blank texture texel.
      // texture() 只有在不传显式 UV 时才应用 texture.matrix（repeat/offset），
      // 传了 uv() 会把花纹密度滑块的 repeat 绕过，所以这里用默认 UV。
      const printSample = texture(patternTexture);
      overlayMat.colorNode = printSample.rgb;
      overlayMat.normalNode = bumpMap(printSample.a, printDepth);
      overlayMat.roughnessNode = printRoughness;
      overlayMat.opacityNode = printSample.a.mul(printAmount).mul(attribute('isBody', 'float'));
      const overlay = new THREE.Mesh(bodyEntry.mesh.geometry, overlayMat);
      overlay.raycast = () => {};
      overlay.frustumCulled = false;
      overlay.renderOrder = 1;
      const styleNow = FaceState.patternStyle || 'none';
      overlay.visible = styleNow !== 'none' && FaceState.patternAlpha > 0.001;
      bodyEntry.mesh.add(overlay);
      body.patternOverlay = overlay;
    } else {
      body.patternOverlay = null;
    }
  }

  // ---- 贴花的坐标换算 ----
  // SoftBody 构造器把几何整体平移了 −center（让原点落在果冻中心），
  // 贴花材质是在着色器里用**局部坐标**算 UV 的，所以原点也要减掉 center。
  // 100 单位表情坐标 = 2×faceScale 个世界单位；表情原点在世界里是 (faceX×1.5, h×0.45 + faceY×1.5)。
  const decalOpts = {
    fw: 2.0 * Config.faceScale,
    ux0: Config.faceX * 1.5 - (body.center ? body.center.x : 0),
    uy0: h * 0.45 + Config.faceY * 1.5 - (body.center ? body.center.y : 0),
  };

  // ---- 四层贴花：红晕(9) → 五官(10) → 装饰/特效(11) → 腮红(12) ----
  // 四张网格共用本体的同一份 BufferGeometry，物理每帧写顶点，所以都随形变一起弯。
  // 谁盖谁完全由 renderOrder 决定（数字大的后画）：
  //   红晕是皮肤血色 → 压在五官下面；
  //   眼罩 / 创可贴 / 汗滴是贴上去的东西 → 压在五官上面；
  //   腮红也是皮肤血色，但它必须是最后的 —— 用户要求道具和特效都不能盖住它。
  body.faceMesh = null;
  body.decoMesh = null;
  body.bandMesh = null;
  body.blushMesh = null;
  body.decoWrapProfile = decoWrapProfile;
  {
    const bodyEntry = body.physicsData.find(d => !d.isFace && !d.isDeco);
    const faceTex = Config.faceTexture || faceTexture;
    if (bodyEntry && bodyEntry.mesh) {
      const mk = (tex, order, key) => {
        const sheet = attachSurfaceDecal(bodyEntry.mesh, tex, {
          ...decalOpts,
          renderOrder: order,
        });
        if (!sheet) return null;
        sheet.material.needsUpdate = true;
        sheet.userData.decal = { ...decalOpts, key };
        return sheet;
      };
      if (faceTex) body.faceMesh = mk(faceTex, 10, 'face');
      // 红晕带：只有真的有 flush / blushy 时才显示，否则整张空图也占一次绘制
      body.bandMesh = mk(bandTexture, 9, 'band');
      body.blushMesh = mk(blushTexture, 12, 'blush');
      if (decoOn && decoTex) {
        body.decoMesh = mk(decoTex, 11, 'deco');
        if (body.decoMesh) body.decoMesh.visible = FaceState.source === 'generated';
      }
    }
  }

  // 描边改为屏幕空间全局描边（见 outline.pass.js），这里不再给果冻单独套背面描边网格。
  // ---- 果冻内馅：纯视觉配料，不是物理球 ----
  // 每个配料按重心坐标绑定在本体四面体上，随胶体一起位移、拉伸、压缩、扭曲。
  body.fillings = null;
  try {
    body.fillings = createJellyFillings(body, {
      types: Config.fillingTypes,
      density: Config.fillingDensity,
      scale: (Config.fillingScale ?? 100) / 100,
      inertiaOn: Config.fillingInertiaOn !== false,
      inertia: (Config.fillingInertia ?? 100) / 100,
    });
  } catch (err) {
    console.warn('[fillings] create failed', err);
  }

  return body;
}

let globalOutline = null;

/** 当前是否启用全局描边（三渲二 / 三渲二平光 + 描边开关） */
function globalOutlineActive() {
  return Config.outlineEnabled && (Config.styleType === 'toon' || Config.styleType === 'toonFlat');
}

function ensureGlobalOutline() {
  if (!globalOutline) {
    globalOutline = createGlobalOutline({
      renderer,
      scene,
      camera,
      color: Config.colorOutline,
      thickness: Config.outlineThickness,
    });
  }
  return globalOutline;
}

/** 全项目统一的出图入口：全局描边开启时走 RenderPipeline，否则直接渲染 */
function renderSceneFrame() {
  if (globalOutlineActive()) {
    ensureGlobalOutline().render();
  } else {
    renderer.render(scene, camera);
  }
}

function updateOutline() {
  if (globalOutline) {
    globalOutline.setColor(Config.colorOutline);
    globalOutline.setThickness(Config.outlineThickness);
  }
}

function clearBody() {
  windowFaceReaction = null;
  plateGlue.clear();
  if (tapMeshesBody === currentBody) {
    tapMeshes.length = 0;
    tapMeshesBody = null;
  }
  arrivalGreeting = null;
  entranceEffects.clear();
  landingEffects.clear();
  wetFootprints.clear();
  cancelJellyEntrance(currentBody);
  jellyEffects.mesh.visible = false;
  grabSweatEffects.clear();
  finishEntranceFace();
  if (currentBody) {
    if (currentBody.fillings) {
      currentBody.fillings.dispose();
      currentBody.fillings = null;
    }
    scene.remove(currentBody.group);
    currentBody.group.traverse(c => { if (c.geometry) c.geometry.dispose(); });
    currentBody = null;
  }
}

/**
 * 开场镜头把「果冻入场」推迟到这里：门开了、镜头走到门口了，果冻才从上面掉下来。
 * 用户要的就是「进门之后才播入场动画」，所以启动时先把它藏在屋里，
 * 等开场镜头给信号（进了门 / 被打断）再露出来、再掉。
 */
function playDeferredEntrance() {
  if (!deferredEntrance) return;
  deferredEntrance = false;
  const b = currentBody;
  if (!b) return;
  // Prepare the real drop and its mold before revealing the body. The mold is
  // rendered in the same frame as the first visible body frame, so the arrival
  // reads as a release from the mold instead of a one-frame pop at the lift height.
  const started = startJellyEntrance(b, {
    gravity: Config.gravity,
    centerX: plate.position.x, centerZ: plate.position.z,
    reducedMotion: entranceMotionPreference.matches,
  });
  if (started) entranceEffects.start(b);
  b.group.visible = true;
  arrivalGreeting = { body: b, needsLanding: started, age: 0, landedFor: 0 };
  if (started && FaceState.source === 'generated') {
    entranceFace = { body: b, preset: 'meow', phase: 'air', elapsed: 0 };
    FaceState.reactTimer = 0;
    FaceState.blinkTimer = -1;
    FaceState.blinkValue = 0;
    redrawFace({ blink: 0, settle: false });
  }
}

function loadAnimal(type, { entrance = false } = {}) {
  clearBody();
  const b = buildAnimal(type);
  if (b) {
    currentBody = b;
    setTapMeshesBody(b);
    if (entrance) {
      const started = startJellyEntrance(b, {
        gravity: Config.gravity,
        centerX: plate.position.x, centerZ: plate.position.z,
        reducedMotion: entranceMotionPreference.matches,
      });
      if (started) entranceEffects.start(b);
      arrivalGreeting = { body: b, needsLanding: started, age: 0, landedFor: 0 };
      if (started && FaceState.source === 'generated') {
        entranceFace = { body: b, preset: 'meow', phase: 'air', elapsed: 0 };
        FaceState.reactTimer = 0;
        FaceState.blinkTimer = -1;
        FaceState.blinkValue = 0;
        redrawFace({ blink: 0, settle: false });
      }
    }
  }
}

function syncSlider(sliderId, valId, value) {
  const slider = document.getElementById(sliderId);
  const label = document.getElementById(valId);
  if (slider) slider.value = value;
  if (label) label.innerText = value;
}

function syncAllPhysicsUI() {
  document.getElementById('physicsEngine').value = Config.physicsEngine;
  syncSlider('sliderSoftness', 'valSoftness', Config.softness);
  syncSlider('sliderFriction', 'valFriction', Math.round((Config.friction == null ? 0.22 : Config.friction) * 100));
  syncSlider('sliderJellyWater', 'valJellyWater', Math.round(Config.jellyWater == null ? 50 : Config.jellyWater));
  syncSlider('sliderBounce', 'valBounce', Config.bounce);
  syncSlider('sliderStiffnessBalance', 'valStiffnessBalance', Config.stiffnessBalance);
  syncSlider('sliderCompressionResistance', 'valCompressionResistance', Config.compressionResistance ?? 65);
  syncSlider('sliderRadius', 'valRadius', Config.effectRadius);
  syncSlider('sliderPokeForce', 'valPokeForce', Math.round(Config.pokeForce * 100));
  syncSlider('sliderWaveSpeed', 'valWaveSpeed', Config.waveSpeed);
  syncSlider('sliderGlobalDeform', 'valGlobalDeform', Math.round(Config.globalDeform * 100));
  syncSlider('sliderMassScale', 'valMassScale', Math.round((Config.massScale ?? 1) * 100));
  document.getElementById('valMassScale').innerText = (Config.massScale ?? 1).toFixed(2) + '×';
  syncSlider('sliderGravity', 'valGravity', Math.round(-Config.gravity));
  syncSlider('sliderDampingRatio', 'valDampingRatio', Math.round(Config.dampingRatio * 100));
  document.getElementById('plasticMode').value = Config.plasticity ? Config.plasticMode : 'off';
  syncSlider('sliderPlasticity', 'valPlasticity', Math.round(Config.plasticity * 100));
  syncSlider('sliderPlasticRecovery', 'valPlasticRecovery', Math.round(Config.plasticRecovery * 100));
  document.getElementById('valPlasticRecovery').innerText = Config.plasticRecovery.toFixed(2);
  syncSlider('sliderStretch', 'valStretch', Math.round(Config.stretchScale * 100));
  syncSlider('sliderSoftLayerAmount', 'valSoftLayerAmount', Math.round((Config.softLayerAmount == null ? 0.55 : Config.softLayerAmount) * 100));
  syncSlider('sliderSoftLayerFraction', 'valSoftLayerFraction', Math.round((Config.softLayerFraction == null ? 0.70 : Config.softLayerFraction) * 100));
}

function syncAllMaterialUI() {
  syncSlider('sliderTransmission', 'valTransmission', Math.round(Config.transmission * 100));
  syncSlider('sliderClearcoat', 'valClearcoat', Math.round(Config.clearcoat * 100));
  syncSlider('sliderRoughness', 'valRoughness', Math.round(Config.roughness * 100));
  syncSlider('sliderMetalness', 'valMetalness', Math.round(Config.metalness * 100));
  syncSlider('sliderIOR', 'valIOR', Math.round(Config.ior * 100));
  syncSlider('sliderThickness', 'valThickness', Math.round(Config.thickness * 10));
  syncSlider('sliderAttenuationDist', 'valAttenuationDist', Math.round(Config.attenuationDistance * 10));
  syncSlider('sliderIridescence', 'valIridescence', Math.round(Config.iridescence * 100));
  syncSlider('sliderIridescenceIOR', 'valIridescenceIOR', Math.round(Config.iridescenceIOR * 100));
  syncSlider('sliderSheen', 'valSheen', Math.round(Config.sheen * 100));
  syncSlider('sliderSheenRoughness', 'valSheenRoughness', Math.round(Config.sheenRoughness * 100));
  const ca = document.getElementById('colorAttenuation');
  if (ca) ca.value = '#' + Config.attenuationColor.getHexString();
  const cs = document.getElementById('colorSheen');
  if (cs) cs.value = '#' + Config.sheenColor.getHexString();
}

function syncAllColorUI() {
  const cb = document.getElementById('colorAnimalBody');
  if (cb) cb.value = '#' + Config.colorBody.getHexString();
  const ct = document.getElementById('colorAnimalTop');
  if (ct) ct.value = '#' + Config.colorTop.getHexString();
  const ce = document.getElementById('colorAnimalEars');
  if (ce) ce.value = '#' + Config.colorEars.getHexString();
  const ca = document.getElementById('colorAttenuation');
  if (ca) ca.value = '#' + Config.attenuationColor.getHexString();
  syncSlider('sliderGradientPos', 'valGradientPos', Math.round(Config.gradientPos * 100));
  syncSlider('sliderGradientRange', 'valGradientRange', Math.round(Config.gradientRange * 100));
}

function applyPhysicsPreset(key) {
  const p = PhysicsPresets[key];
  if (!p) return;
  Config.softness = p.softness;
  Config.bounce = p.bounce;
  Config.stiffnessBalance = p.stiffnessBalance;
  Config.compressionResistance = p.compressionResistance ?? 65;
  Config.dampingRatio = p.dampingRatio;
  Config.plasticity = Math.max(0, Math.min(1, p.plasticity ?? 0));
  Config.plasticRecovery = p.plasticRecovery ?? 0;
  Config.plasticMode = key === 'dough' ? 'dough' : Config.plasticRecovery > 0 ? 'foam' : 'clay';
  Config.effectRadius = p.effectRadius;
  Config.pokeForce = p.pokeForce !== undefined ? p.pokeForce : 1.6;
  Config.waveSpeed = p.waveSpeed;
  Config.gravity = p.gravity;
  if (p.globalDeform !== undefined) Config.globalDeform = p.globalDeform;
  if (p.restitution !== undefined) Config.restitution = p.restitution;
  if (p.friction !== undefined) Config.friction = p.friction;
  // 果冻水含量（第 33 轮）：预设里每套都给了自己的稀稠，切预设时一起带过来
  if (p.jellyWater !== undefined) Config.jellyWater = p.jellyWater;
  // Keep the body-local grab limit and the UI value identical, including low-stretch soft materials.
  Config.stretchScale = Math.max(0, Math.min(1, p.stretchScale ?? 0.2));
  if (currentBody) currentBody.stretchScale = Config.stretchScale;
  Config.softLayerAmount = p.softLayerAmount ?? .55;
  Config.softLayerFraction = p.softLayerFraction ?? .70;
  currentBody?.solver?.setLayering(Config.softLayerAmount, Config.softLayerFraction);
  syncAllPhysicsUI();
  // Wake the current material without teleporting an object being held.
  if (currentBody) currentBody.wake();
}

function applyMaterialToCurrent() {
  if (!currentBody) return;
  currentBody.physicsData.forEach(data => {
    const m = data.mesh.material;
    if (m && (m.isMeshPhysicalNodeMaterial || m.isMeshPhysicalMaterial)) {
      m.roughness = Config.roughness;
      m.metalness = Config.metalness;
      m.clearcoat = Config.clearcoat;
      m.transmission = Config.transmission;
      data.mesh.castShadow = !data.isFace && !data.isDeco && Config.transmission <= 0.05;
      m.ior = Config.ior;
      m.thickness = Config.thickness;
      m.attenuationDistance = Config.attenuationDistance;
      m.attenuationColor.copy(Config.colorMode === 'solid' ? Config.solidColor : Config.attenuationColor);
      m.iridescence = Config.iridescence;
      m.iridescenceIOR = Config.iridescenceIOR;
      m.sheen = Config.sheen;
      m.sheenColor.copy(Config.sheenColor);
      m.sheenRoughness = Config.sheenRoughness;
      m.needsUpdate = true;
    }
  });
}

function applyMaterialPreset(key) {
  const m = MaterialPresets[key];
  if (!m) return;
  Config.transmission = m.transmission;
  Config.clearcoat = m.clearcoat;
  Config.roughness = m.roughness;
  Config.metalness = m.metalness;
  Config.ior = m.ior;
  Config.thickness = m.thickness;
  Config.attenuationDistance = m.attenuationDistance;
  Config.attenuationColor.copy(m.attenuationColor);
  Config.iridescence = m.iridescence || 0.0;
  Config.iridescenceIOR = m.iridescenceIOR || 1.3;
  Config.sheen = m.sheen || 0.0;
  if (m.sheenColor) Config.sheenColor.copy(m.sheenColor);
  Config.sheenRoughness = m.sheenRoughness !== undefined ? m.sheenRoughness : 0.5;
  syncAllMaterialUI();
  applyMaterialToCurrent();
}

function applyColorPreset(key) {
  const p = ColorPresets[key];
  if (!p) return;
  Config.colorBody.set(p.colorBody);
  Config.colorTop.set(p.colorTop);
  Config.colorEars.set(p.colorEars);
  Config.attenuationColor.set(p.attenuationColor);
  Config.gradientPos = p.gradientPos;
  Config.gradientRange = p.gradientRange;

  syncAllColorUI();
  loadAnimal(document.getElementById('modelSelect').value);
  applyMaterialToCurrent();
}

function bindSlider(id, valId, configKey, isRebuild = false, transform = (v) => v) {
  const slider = document.getElementById(id);
  const valLabel = document.getElementById(valId);
  if (!slider) return;
  slider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    if (valLabel) valLabel.innerText = val;
    Config[configKey] = transform(val);
    const livePhysicsKeys = ['softness', 'jellyWater', 'stiffnessBalance', 'compressionResistance',
      'dampingRatio', 'plasticity', 'plasticRecovery', 'globalDeform', 'waveSpeed', 'gravity', 'softLayerAmount', 'softLayerFraction'];
    if (currentBody && livePhysicsKeys.includes(configKey)) currentBody.wakeByContact();

    if (configKey === 'puddingScale' || configKey === 'plateScale') {
      if (configKey === 'plateScale') plate.scale.set(val / 100, 1, val / 100);
      if (currentBody) {
        currentBody.applyScaleAndHeight();
        // 尺寸变化 → 先静置 1.2 秒再解算（和装饰 / 表情的规则一致）
        if (configKey === 'puddingScale' && currentBody.settle) currentBody.settle(1.2);
      }
    } else if (isRebuild && currentBody) {
      loadAnimal(document.getElementById('modelSelect').value);
    }
  });
}

function bindMaterialSlider(id, valId, matKey, transform = v => v) {
  const slider = document.getElementById(id);
  const valLabel = document.getElementById(valId);
  if (!slider) return;
  slider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    if (valLabel) valLabel.innerText = val;
    Config[matKey] = transform(val);
    applyMaterialToCurrent();
  });
}

bindSlider('sliderPuddingScale', 'valPuddingScale', 'puddingScale', false, v => v / 100);
bindSlider('sliderHeightScale', 'valHeightScale', 'heightScale', true, v => v / 100);
bindSlider('sliderPlateScale', 'valPlateScale', 'plateScale', false, v => v / 100);

// 盘子高度：直接上下移动盘子，果冻会重新贴上去（果冻随后静置再解算）
document.getElementById('sliderPlateHeight').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  const lab = document.getElementById('valPlateHeight');
  if (lab) lab.innerText = v;
  Config.plateHeight = v / 20;           // -3 .. +6 世界单位
  plate.position.y = -1.6 + Config.plateHeight;
  if (currentBody) {
    currentBody.applyScaleAndHeight();
    if (currentBody.settle) currentBody.settle(1.2);
  }
});

// 盘子材质
document.getElementById('plateMaterialSelect').addEventListener('change', (e) => {
  Config.plateMaterial = e.target.value;
  const old = plateMat;
  plateMat = makePlateMaterial(Config.plateMaterial);
  plateAppearance.setMaterial(plateMat);
  if (old && old.dispose) old.dispose();
});

// ---- 摇晃盘子（第 34 轮）----
// 三条滑块都只改 Config，摇动本身每帧从 Config 读参数，所以拖动时立刻生效。
{
  const chk = document.getElementById('chkPlateShake');
  if (chk) {
    chk.checked = Config.plateShake === true;
    chk.addEventListener('change', (e) => {
      Config.plateShake = e.target.checked;
      if (!Config.plateShake) PlateShake.reset();
      // 打开开关的当下就要动起来：休眠中的果冻先醒过来，
      // 否则要等盘子真的挪出位移、followPlate 才把它叫醒，看起来像「开关没生效」。
      else if (currentBody) {
        currentBody.settleDelay = 0;
        currentBody.wake();
      }
    });
  }
  const bindShake = (id, valId, apply, toLabel) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      apply(v);
      const lab = document.getElementById(valId);
      if (lab) lab.innerText = toLabel ? toLabel(v) : String(v);
    });
  };
  // 振幅：0..100 → 0..0.9 世界单位（果冻半径约 3.2，0.9 已经算搂得挺狠）
  bindShake('sliderPlateShakeAmp', 'valPlateShakeAmp', v => { Config.plateShakeAmp = v / 100 * 0.9; }, v => String(v));
  // 频率：2..100 → 0.2..10 Hz
  bindShake('sliderPlateShakeFreq', 'valPlateShakeFreq', v => { Config.plateShakeFreq = v / 10; }, v => String(v));
  // 时长：3..100 → 0.3..10 秒
  bindShake('sliderPlateShakeDur', 'valPlateShakeDur', v => { Config.plateShakeDur = v / 10; }, v => String(v));
  // 「摇一下」：不管开关状态，摇一
  // 「摇一下」：不管开关状态，摇一次 Config.plateShakeDur 秒
  const btn = document.getElementById('btnPlateShake');
  if (btn) {
    btn.addEventListener('click', () => {
      PlateShake.t = Math.min(PlateShake.t, 0.18);
      PlateShake.oneShot = Math.max(0.3, Config.plateShakeDur || 2.5);
      // 【第 109 轮】休眠/静置期里点「摇一下」会明显慢半拍：
      // settle(0.35) 会把静置期抬到 0.4 秒，再叠上 0.18 秒的起振包络，
      // 用户读到的是「按下去快一秒才动」。这里不再 settle，直接醒+清静置期，
      // 盘子也在下一帧就开始走（PlateShake 会在重新启动时把相位归零）。
      if (currentBody) {
        currentBody.settleDelay = 0;
        currentBody.wake();
      }
    });
  }
}

bindSlider('sliderSoftness', 'valSoftness', 'softness');
// 果冻水含量（第 33 轮）：拖动时只改 Config，求解器每帧从 Config 读，
// 所以不需要重建网格，也不需要额外同步。
bindSlider('sliderJellyWater', 'valJellyWater', 'jellyWater');
bindSlider('sliderStiffnessBalance', 'valStiffnessBalance', 'stiffnessBalance');
bindSlider('sliderCompressionResistance', 'valCompressionResistance', 'compressionResistance');
bindSlider('sliderRadius', 'valRadius', 'effectRadius');
// 戳击范围指示环（第 65 轮）：默认关闭。以前这条环跟着鼠标一直挂在果冻表面，
// 每次戳之前都先亮一圈粉圈，看着像「画蛇添足的准星」，所以做成可选开关。
{
  const chk = document.getElementById('chkPokeRange');
  if (chk) {
    chk.checked = Config.showPokeRange === true;
    chk.addEventListener('change', (e) => {
      Config.showPokeRange = e.target.checked;
      // 关掉的瞬间就藏，不用等下一帧的鼠标移动
      if (!Config.showPokeRange) rangeRingGroup.visible = false;
    });
  }
}
bindSlider('sliderPokeForce', 'valPokeForce', 'pokeForce', false, v => v / 100); // 新增绑定
bindSlider('sliderBounce', 'valBounce', 'bounce');
// 「回弹弹性」滑块以前只Config.bounce，而求解器真正用的落地回弹系数
// 「回弹弹性」滑块以前只改 Config.bounce，而求解器真正用的落地回弹系数是
// Config.restitution（默认 0.34，被预设固定住）—— 拖这条滑块物理手感一点不变。
// 现在把它和真实回弹系数绑在一起：弹性 0 → 0.02（闷），100 → 0.80（像橡胶球）。
// 预设里已经显式给了 restitution，所以选预设时仍然以预设为准；
// 一旦用户自己拖这条滑块，就以滑块为准。
{
  const el = document.getElementById('sliderBounce');
  if (el) el.addEventListener('input', (e) => {
    const v = Math.max(0, Math.min(100, parseInt(e.target.value) || 0));
    Config.restitution = 0.02 + (v / 100) * 0.78;
  });
}
bindSlider('sliderDampingRatio', 'valDampingRatio', 'dampingRatio', false, v => v / 100);
bindSlider('sliderWaveSpeed', 'valWaveSpeed', 'waveSpeed');
bindSlider('sliderGlobalDeform', 'valGlobalDeform', 'globalDeform', false, v => v / 100);
bindSlider('sliderMassScale', 'valMassScale', 'massScale', false, v => v / 100);
document.getElementById('sliderMassScale').addEventListener('input', () => {
  document.getElementById('valMassScale').innerText = Config.massScale.toFixed(2) + '×';
});
bindSlider('sliderGravity', 'valGravity', 'gravity', false, v => -v);
const thickeningSwitch = document.getElementById('toggleShearThickening');
thickeningSwitch.checked = Config.shearThickening;
thickeningSwitch.addEventListener('change', () => {
  Config.shearThickening = thickeningSwitch.checked;
  currentBody?.wake();
});
document.getElementById('plasticMode').addEventListener('change', e => {
  if (e.target.value === 'off') Config.plasticity = 0;
  else {
    Config.plasticMode = e.target.value;
    if (!Config.plasticity) Config.plasticity = 0.75;
    Config.plasticRecovery = Config.plasticMode === 'foam' ? Config.plasticRecovery || 0.35 : 0;
  }
  document.getElementById('physicsPreset').value = '';
  syncAllPhysicsUI();
  currentBody?.wakeByContact();
});
bindSlider('sliderPlasticity', 'valPlasticity', 'plasticity', false, v => v / 100);
document.getElementById('sliderPlasticity').addEventListener('input', () => {
  document.getElementById('plasticMode').value = Config.plasticity ? Config.plasticMode : 'off';
});
bindSlider('sliderPlasticRecovery', 'valPlasticRecovery', 'plasticRecovery', false, v => v / 100);
document.getElementById('sliderPlasticRecovery').addEventListener('input', () => { document.getElementById('valPlasticRecovery').innerText = Config.plasticRecovery.toFixed(2); });
// 软硬层次感（第 28 轮新增）：拖动时实时同步进求解器，
// 不需要重建网格 —— 求解器内部会按 nodeDepth 重算每个节点的柔度倍率。
bindSlider('sliderSoftLayerAmount', 'valSoftLayerAmount', 'softLayerAmount', false, v => v / 100);
bindSlider('sliderSoftLayerFraction', 'valSoftLayerFraction', 'softLayerFraction', false, v => v / 100);
for (const id of ['sliderSoftLayerAmount', 'sliderSoftLayerFraction']) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('input', () => {
    if (currentBody && currentBody.solver && currentBody.solver.setLayering) {
      currentBody.solver.setLayering(Config.softLayerAmount, Config.softLayerFraction);
    }
  });
}

bindSlider('sliderGradientPos', 'valGradientPos', 'gradientPos', true, v => v / 100);
bindSlider('sliderGradientRange', 'valGradientRange', 'gradientRange', true, v => v / 100);
bindSlider('sliderFaceScale', 'valFaceScale', 'faceScale', true, v => v / 100);
bindSlider('sliderFaceX', 'valFaceX', 'faceX', true, v => v / 100);
bindSlider('sliderFaceY', 'valFaceY', 'faceY', true, v => v / 100);
{
  const btn = document.getElementById('resetFaceTransformBtn');
  if (btn) btn.addEventListener('click', () => {
    Config.faceScale = 3.0;
    Config.faceX = 0;
    Config.faceY = 0;
    const setVal = (id, valId, v) => {
      const el = document.getElementById(id);
      const lab = document.getElementById(valId);
      if (el) el.value = String(v);
      if (lab) lab.innerText = String(v);
    };
    setVal('sliderFaceScale', 'valFaceScale', 300);
    setVal('sliderFaceX', 'valFaceX', 0);
    setVal('sliderFaceY', 'valFaceY', 0);
    if (currentBody) loadAnimal(document.getElementById('modelSelect').value);
  });
}

bindMaterialSlider('sliderTransmission', 'valTransmission', 'transmission', v => v / 100);
bindMaterialSlider('sliderClearcoat', 'valClearcoat', 'clearcoat', v => v / 100);
bindMaterialSlider('sliderRoughness', 'valRoughness', 'roughness', v => v / 100);
bindMaterialSlider('sliderMetalness', 'valMetalness', 'metalness', v => v / 100);
bindMaterialSlider('sliderIOR', 'valIOR', 'ior', v => v / 100);
bindMaterialSlider('sliderThickness', 'valThickness', 'thickness', v => v / 10);
bindMaterialSlider('sliderAttenuationDist', 'valAttenuationDist', 'attenuationDistance', v => v / 10);
bindMaterialSlider('sliderIridescence', 'valIridescence', 'iridescence', v => v / 100);
bindMaterialSlider('sliderIridescenceIOR', 'valIridescenceIOR', 'iridescenceIOR', v => v / 100);
bindMaterialSlider('sliderSheen', 'valSheen', 'sheen', v => v / 100);
bindMaterialSlider('sliderSheenRoughness', 'valSheenRoughness', 'sheenRoughness', v => v / 100);

document.getElementById('colorAttenuation').addEventListener('input', (e) => {
  Config.attenuationColor.set(e.target.value);
  applyMaterialToCurrent();
});
document.getElementById('colorSheen').addEventListener('input', (e) => {
  Config.sheenColor.set(e.target.value);
  applyMaterialToCurrent();
});

document.getElementById('toggleOutline').addEventListener('change', (e) => {
  Config.outlineEnabled = e.target.checked;
  updateOutline();
});

document.getElementById('colorOutline').addEventListener('input', (e) => {
  Config.colorOutline.set(e.target.value);
  updateOutline();
});

document.getElementById('sliderOutlineThickness').addEventListener('input', (e) => {
  const val = parseInt(e.target.value);
  document.getElementById('valOutlineThickness').innerText = val;
  Config.outlineThickness = val;
  updateOutline();
});

document.getElementById('modelSelect').addEventListener('change', (e) => loadAnimal(e.target.value, { entrance: true }));
document.getElementById('bodyShapeSelect').addEventListener('change', (e) => {
  finishPointerDrag();
  Config.bodyShape = e.target.value;
  loadAnimal(document.getElementById('modelSelect').value);
});

// 单指行为开关：旋转 / 戳击 ↔ 移动镜头位置（放在右上角「重置果冻」下面）
document.getElementById('cameraFingerModeBtn')?.addEventListener('click', () => {
  cameraFingerPan = !cameraFingerPan;
  localStorage.setItem('pudding_cam_finger_pan', cameraFingerPan ? '1' : '0');
  applyCameraFingerMode();
});

// 重置果冻形状与位置
document.getElementById('resetJellyBtn').addEventListener('click', () => {
  arrivalGreeting = null;
  if (!currentBody) return;
  cancelJellyEntrance(currentBody);
  entranceEffects.clear();
  landingEffects.clear();
  wetFootprints.clear();
  grabSweatEffects.clear();
  finishEntranceFace();
  plateGlue.clear();
  currentBody.resetShape();
  if (FaceState.pokeReact) triggerFaceReact(0.4);
});

// 网格精细度：松手时真的重建物理网格（改完先静置 1.2 秒再解算）
document.getElementById('sliderGridDetail').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  const lab = document.getElementById('valGridDetail');
  if (lab) lab.innerText = v;
  Config.gridDetail = v / 100;
});
document.getElementById('sliderGridDetail').addEventListener('change', () => {
  if (!currentBody || !currentBody.rebuildPhysics) return;
  currentBody.rebuildPhysics(Config.gridDetail);
  if (currentBody.fillings) currentBody.fillings.rebuild(currentBody);
  if (currentBody.setWireframe) currentBody.setWireframe(Config.showMeshWire === true);
});

// ==========================================
// 音效 UI
// ==========================================
function syncSfxUI() {
  const setT = (id, on) => { const el = document.getElementById(id); if (el) el.checked = Boolean(on); };
  const setV = (id, vid, v) => {
    const el = document.getElementById(id);
    if (el) el.value = Math.round(v * 100);
    const lb = document.getElementById(vid);
    if (lb) lb.innerText = Math.round(v * 100);
  };
  setT('toggleSfxMaster', Config.sfxMaster);
  setT('toggleSfxSlap', Config.sfxSlap);
  setT('toggleSfxVoice', Config.sfxVoice);
  setT('toggleSfxIdle', Config.sfxIdle);
  setV('sliderSfxSlapVol', 'valSfxSlapVol', Config.sfxSlapVol);
  setV('sliderSfxVoiceVol', 'valSfxVoiceVol', Config.sfxVoiceVol);
  setV('sliderSfxIdleVol', 'valSfxIdleVol', Config.sfxIdleVol);
  // 【音调滑条】滑条 0..100 的位置不是「音调倍率」，而是倍率的 0..100 映射：
  //   倍率 = 0.05 + v/100*2.95，基准 1.00× 落在 v≈32 的位置。
  //   以前这里按 (sfxPitch-1)/2 换算，1.0 被算成 0 → 一进页面就显示「0」，
  //   下拉一次还真的把音调改成 0.05×（极低音）。标签直接显示倍率，读起来最直观。
  {
    const pEl = document.getElementById('sliderSfxPitch');
    if (pEl) pEl.value = Math.round(((Config.sfxPitch - 0.05) / 2.95) * 100);
    const pLb = document.getElementById('valSfxPitch');
    if (pLb) pLb.innerText = Config.sfxPitch.toFixed(2) + '×';
  }
  setV('sliderSfxVoiceDelay', 'valSfxVoiceDelay', Config.sfxVoiceDelay / 0.5);
  // ---- 待机音频 / 台词气泡 ----
  setV('sliderSfxIdleRate', 'valSfxIdleRate', Config.sfxIdleRate);
  setT('toggleSpeech', Config.speechOn);
  setV('sliderSpeechRate', 'valSpeechRate', Config.speechRate);
  setV('sliderSpeechHold', 'valSpeechHold', Config.speechHold);
  setV('sliderVoiceSpeed', 'valVoiceSpeed', Config.voiceSpeed);
}

function applySfxSettings() {
  puddingAudio.setEnabled('master', Config.sfxMaster);
  puddingAudio.setEnabled('slap', Config.sfxSlap);
  puddingAudio.setEnabled('voice', Config.sfxVoice);
  puddingAudio.setEnabled('idle', Config.sfxIdle);
  puddingAudio.setEnabled('ambient', Config.sfxAmbient);
  puddingAudio.setEnabled('window', Config.sfxWindow);
  puddingAudio.setEnabled('cute', Config.cuteMotionSfx !== 'off');
  puddingAudio.setVolume('cute', Config.cuteMotionSfxVol == null ? 0.7 : Config.cuteMotionSfxVol);
  puddingAudio.setVolume('slap', Config.sfxSlapVol);
  puddingAudio.setVolume('voice', Config.sfxVoiceVol);
  puddingAudio.setVolume('idle', Config.sfxIdleVol);
  puddingAudio.setVolume('ambient', Config.sfxAmbientVol);
  puddingAudio.setVolume('window', Config.sfxWindowVol);
  puddingAudio.setPitch(Config.sfxPitch);
  puddingAudio.setVoiceDelay(Config.sfxVoiceDelay);
  puddingAudio.setIdleRate(Config.sfxIdleRate);
  // 音效总开关关掉时，背景音乐也一起静音（音乐自己的开关状态不变）
  bgm.setMuted(!Config.sfxMaster);
}

function previewIdleEmotion() {
  if (speechState.visible || isDragging || FaceState.reactTimer > 0) return false;
  return puddingAudio.playIdleEmotion(speechCategoryNow(), Config.sfxIdleMode === 'auto' ? voiceProfileNow() : undefined, {mode:Config.sfxIdleMode});
}
function initSfxUI() {
  const idleMode=document.getElementById('idleEmotionMode');
  idleMode.value=Config.sfxIdleMode;
  idleMode.addEventListener('change',()=>{Config.sfxIdleMode=idleMode.value;});
  document.getElementById('previewIdleEmotion').addEventListener('click',previewIdleEmotion);

  const bindToggle = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.checked = Boolean(Config[key]);
    el.addEventListener('change', () => {
      Config[key] = el.checked;
      if (el.checked) puddingAudio.ensure();   // 用户在点开关 = 手势，可以解锁音频
      applySfxSettings();
      // 打开时立刻试听一下，让人知道开关有没有生效
      if (el.checked && Config.sfxMaster) {
        if (key === 'sfxSlap') puddingAudio.playSlap(0.8);
        else if (key === 'sfxVoice') puddingAudio.playVoice(voiceProfileNow(), 0.6);
        else if (key === 'sfxIdle') previewIdleEmotion();
      }
    });
  };
  bindToggle('toggleSfxMaster', 'sfxMaster');
  bindToggle('toggleSfxSlap', 'sfxSlap');
  bindToggle('toggleSfxVoice', 'sfxVoice');
  bindToggle('toggleSfxIdle', 'sfxIdle');
  bindToggle('toggleSfxAmbient', 'sfxAmbient');
  bindToggle('toggleSfxWindow', 'sfxWindow');

  const bindVol = (id, vid, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      const v = parseInt(el.value, 10);
      const lb = document.getElementById(vid);
      if (lb) lb.innerText = v;
      Config[key] = v / 100;
      applySfxSettings();
    });
  };
  bindVol('sliderSfxSlapVol', 'valSfxSlapVol', 'sfxSlapVol');
  bindVol('sliderSfxVoiceVol', 'valSfxVoiceVol', 'sfxVoiceVol');
  bindVol('sliderSfxIdleVol', 'valSfxIdleVol', 'sfxIdleVol');
  bindVol('sliderSfxAmbientVol', 'valSfxAmbientVol', 'sfxAmbientVol');
  bindVol('sliderSfxWindowVol', 'valSfxWindowVol', 'sfxWindowVol');

  // ---- 待机音频率：往左更安静，最左＝完全不叫 ----
  const irEl = document.getElementById('sliderSfxIdleRate');
  if (irEl) {
    irEl.addEventListener('input', () => {
      const v = parseInt(irEl.value, 10);
      const lb = document.getElementById('valSfxIdleRate');
      if (lb) lb.innerText = v;
      Config.sfxIdleRate = v / 100;
      // 已经在待机中的话，把下一次发声时间也一起拉短
      puddingAudio.setIdleRate(Config.sfxIdleRate);
    });
    irEl.addEventListener('change', () => {
      puddingAudio.ensure();
      puddingAudio.setIdleRate(Config.sfxIdleRate);
      if (Config.sfxIdleRate > 0.02 && Config.sfxIdle && Config.sfxMaster) {
        previewIdleEmotion();
      }
    });
  }

  // ---- 台词气泡 ----
  const spT = document.getElementById('toggleSpeech');
  if (spT) {
    spT.checked = Boolean(Config.speechOn);
    spT.addEventListener('change', () => {
      Config.speechOn = spT.checked;
      puddingAudio.ensure();
      if (spT.checked) {
        // 打开就立刻说一句，立刻能看到效果
        speechState.cooldown = 0;
        sayLine('idle', true);
      } else {
        hideSpeechBubble();
      }
    });
  }
  const spR = document.getElementById('sliderSpeechRate');
  if (spR) {
    spR.addEventListener('input', () => {
      const v = parseInt(spR.value, 10);
      const lb = document.getElementById('valSpeechRate');
      if (lb) lb.innerText = v;
      Config.speechRate = v / 100;
    });
  }
  const spH = document.getElementById('sliderSpeechHold');
  if (spH) {
    spH.addEventListener('input', () => {
      const v = parseInt(spH.value, 10);
      const lb = document.getElementById('valSpeechHold');
      if (lb) lb.innerText = v;
      Config.speechHold = v / 100;
    });
  }
  const vsEl = document.getElementById('sliderVoiceSpeed');
  if (vsEl) {
    vsEl.addEventListener('input', () => {
      const v = parseInt(vsEl.value, 10);   // 50..130 → 语速倍率 0.5..1.3
      const lb = document.getElementById('valVoiceSpeed');
      if (lb) lb.innerText = String(v);
      Config.voiceSpeed = v / 100;
      syncVoiceProfile();
    });
  }

  const dEl = document.getElementById('sliderSfxVoiceDelay');
  if (dEl) {
    dEl.addEventListener('input', () => {
      const v = parseInt(dEl.value, 10);   // 0..100 → 0..0.5 秒
      const lb = document.getElementById('valSfxVoiceDelay');
      if (lb) lb.innerText = v;
      Config.sfxVoiceDelay = (v / 100) * 0.5;
      applySfxSettings();
    });
    // 松手时试听一次，直接听出「啪 … 唔」的间隔
    dEl.addEventListener('change', () => {
      puddingAudio.ensure();
      syncVoiceProfile();
      const t0 = puddingAudio.now();
      puddingAudio.playSlap(0.85);
      puddingAudio.playVoice(voiceProfileNow(), 0.7, 'open', t0);
    });
  }

  const pEl = document.getElementById('sliderSfxPitch');
  if (pEl) {
    pEl.addEventListener('input', () => {
      const v = parseInt(pEl.value, 10);   // 0..100 → 0.05x..3.0x（32 ≈ 基准 1.00x）
      const lb = document.getElementById('valSfxPitch');
      Config.sfxPitch = 0.05 + (v / 100) * 2.95;
      if (lb) lb.innerText = Config.sfxPitch.toFixed(2) + '×';
      applySfxSettings();
    });
  }

  syncSfxUI();
  applySfxSettings();
}

// 显示物理网格线框（直观看到当前拓扑）
const toggleMeshWire = document.getElementById('toggleMeshWire');
if (toggleMeshWire) {
  toggleMeshWire.addEventListener('change', (e) => {
    Config.showMeshWire = e.target.checked;
    if (currentBody && currentBody.setWireframe) currentBody.setWireframe(Config.showMeshWire);
  });
}

// 全身 Delaunay 网格开关：切换物理拓扑（极坐标环 ↔ 全身 3D Delaunay 四面体）
// 重建物理网格后需要重新绑定渲染网格，所以直接重建整个身体（保持外观参数不变）。
const toggleDelaunayMesh = document.getElementById('toggleDelaunayMesh');
if (toggleDelaunayMesh) {
  toggleDelaunayMesh.checked = Config.meshTopology === 'delaunay';
  toggleDelaunayMesh.addEventListener('change', (e) => {
    Config.meshTopology = e.target.checked ? 'delaunay' : 'grid';
    // 重建本体：保持模型 / 配色 / 表情不变，只换物理网格
    const model = document.getElementById('modelSelect');
    loadAnimal(model ? model.value : 'codeBear');
    if (currentBody && currentBody.setWireframe) currentBody.setWireframe(Config.showMeshWire === true);
  });
}

// 显示房间 / 盘子（房间是地板 + 墙，盘子可单独隐藏）
const canvasWrapEl = document.querySelector('.canvasWrap');
let sceneBgColor = '#F8F3F5';
function applySceneBgColor(hex) {
  sceneBgColor = hex || '#F8F3F5';
  if (canvasWrapEl) canvasWrapEl.style.background = sceneBgColor;
  if (jellyExporter) jellyExporter.bgColor = sceneBgColor;
  photoFilters?.refresh();
}
const toggleRoomEl = document.getElementById('toggleRoom');
if (toggleRoomEl) {
  toggleRoomEl.addEventListener('change', (e) => {
    if (room && room.group) room.group.visible = e.target.checked;
    applyRoomLight();
  });
}
const bgColorPickerEl = document.getElementById('bgColorPicker');
if (bgColorPickerEl) {
  bgColorPickerEl.value = sceneBgColor;
  bgColorPickerEl.addEventListener('input', (e) => applySceneBgColor(e.target.value));
  bgColorPickerEl.addEventListener('change', (e) => applySceneBgColor(e.target.value));
}
const toggleFlatLightEl = document.getElementById('toggleFlatLight');
const toggleFlatKeyLightEl = document.getElementById('toggleFlatKeyLight');
function syncFlatKeyLightControl() {
  const flat = Config.flatLight === true;
  if (toggleFlatKeyLightEl) toggleFlatKeyLightEl.disabled = !flat;
  const row = document.getElementById('flatKeyLightRow');
  if (row) row.style.opacity = flat ? '' : '0.55';
}
if (toggleFlatLightEl) {
  toggleFlatLightEl.checked = Config.flatLight === true;
  toggleFlatLightEl.addEventListener('change', (e) => {
    Config.flatLight = e.target.checked;
    syncFlatKeyLightControl();
    applyFlatLightMode();
  });
}
if (toggleFlatKeyLightEl) {
  toggleFlatKeyLightEl.checked = Config.flatKeyLight !== false;
  toggleFlatKeyLightEl.addEventListener('change', (e) => {
    Config.flatKeyLight = e.target.checked;
  });
}
syncFlatKeyLightControl();
const togglePlateEl = document.getElementById('togglePlate');
if (togglePlateEl) {
  togglePlateEl.addEventListener('change', (e) => {
    plate.visible = e.target.checked;
    if (currentBody) currentBody.applyScaleAndHeight();
  });
}

// 盘子 / 地板摩擦力：直接改 Config.friction，求解器每个子步现读，拖动即生效。
// Slider units are 100 × Coulomb coefficient; 500 permits high-grip contact (mu=5).
const FRICTION_MAX = 500;
document.getElementById('sliderFriction').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  const lab = document.getElementById('valFriction');
  if (lab) lab.innerText = v;
  Config.friction = v / 100;
  // 切到自定义预设，避免滑块和预设标签对不上
  const presetSel = document.getElementById('physicsPreset');
  if (presetSel) presetSel.value = '';
});

// 拉扯形变程度
document.getElementById('sliderStretch').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  const lab = document.getElementById('valStretch');
  if (lab) lab.innerText = v;
  Config.stretchScale = v / 100;
  if (currentBody) { currentBody.stretchScale = v / 100; currentBody.wake(); }
  document.getElementById('physicsPreset').value = '';
});

// 拖拽抓取方式 / 范围
document.getElementById('grabModeSelect').addEventListener('change', (e) => {
  const mode = e.target.value;
  FaceState.grabMode = mode;
  if (currentBody) currentBody.grabMode = mode;
  const row = document.getElementById('grabRadiusRow');
  if (row) row.style.display = mode === 'area' ? '' : 'none';
});
document.getElementById('sliderGrabRadius').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  const lab = document.getElementById('valGrabRadius');
  if (lab) lab.innerText = v;
  FaceState.grabRadius = v / 100;
  if (currentBody) currentBody.grabRadius = v / 100;
});

document.getElementById('presetPhysicsState').addEventListener('change', (e) => {
  Config.isFixed = (e.target.value === 'fixed');
  if (currentBody) currentBody.zeroVelocity();
});

// 【第 65 轮】勺子拍打：开启后点按 = 拿勺背拍一整块区域
const smackModeEl = document.getElementById('smackModeSelect');
if (smackModeEl) {
  smackModeEl.value = FaceState.smackMode;
  smackModeEl.addEventListener('change', (e) => {
    FaceState.smackMode = e.target.value === 'on' ? 'on' : 'off';
    const row = document.getElementById('smackRadiusRow');
    if (row) row.style.display = FaceState.smackMode === 'on' ? '' : 'none';
  });
  const row = document.getElementById('smackRadiusRow');
  if (row) row.style.display = FaceState.smackMode === 'on' ? '' : 'none';
}
const smackRadiusEl = document.getElementById('sliderSmackRadius');
if (smackRadiusEl) {
  smackRadiusEl.addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    const lab = document.getElementById('valSmackRadius');
    if (lab) lab.innerText = v;
    FaceState.smackRadius = v / 100;
  });
}

document.getElementById('presetStyle').addEventListener('change', (e) => {
  const prevStyle = Config.styleType;
  Config.styleType = e.target.value;
  if (Config.styleType === 'toonFlat') {
    // 三渲二·平光预设：关闭光影（绿幕模式）并绑定开启描边
    Config.flatLight = true;
    Config.outlineEnabled = true;
    if (toggleFlatLightEl) toggleFlatLightEl.checked = true;
    const outlineEl = document.getElementById('toggleOutline');
    if (outlineEl) outlineEl.checked = true;
    syncFlatKeyLightControl();
  } else if (prevStyle === 'toonFlat') {
    // 离开平光预设时恢复常规光影
    Config.flatLight = false;
    if (toggleFlatLightEl) toggleFlatLightEl.checked = false;
    syncFlatKeyLightControl();
  }
  loadAnimal(document.getElementById('modelSelect').value);
  applyFlatLightMode();
  updateOutline();
});

// Keep the current node state, rest shape, grab and slider values across a switch.
document.getElementById('physicsEngine').addEventListener('change', e => {
  const engine = e.target.value === 'cannon' ? 'cannon' : 'xpbd';
  currentBody?.solver.setEngine(engine);
  Config.physicsEngine = engine;
  currentBody?.wake();
});
document.getElementById('physicsPreset').addEventListener('change', (e) => {
  if (e.target.value) applyPhysicsPreset(e.target.value);
});

document.getElementById('materialPreset').addEventListener('change', (e) => {
  if (e.target.value) applyMaterialPreset(e.target.value);
});

document.getElementById('colorPreset').addEventListener('change', (e) => {
  if (e.target.value) applyColorPreset(e.target.value);
});

function hslHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = l - c / 2;
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

{
  const btn = document.getElementById('randomColorBtn');
  if (btn) btn.addEventListener('click', () => {
    const h = Math.floor(Math.random() * 360);
    const mode = Math.floor(Math.random() * 3); // 0 同色系 / 1 邻近色 / 2 互补色
    const h2 = mode === 0 ? h : mode === 1 ? h + 28 : h + 180;
    const h3 = mode === 2 ? h + 205 : h - 22;
    const p = {
      colorBody: hslHex(h, 55 + Math.random() * 20, 88 + Math.random() * 7),
      colorTop: hslHex(h2, 60 + Math.random() * 25, 52 + Math.random() * 16),
      colorEars: hslHex(h3, 55 + Math.random() * 25, 78 + Math.random() * 10),
      attenuationColor: hslHex(h2, 55 + Math.random() * 25, 48 + Math.random() * 14),
      gradientPos: 0.35 + Math.random() * 0.3,
      gradientRange: 0.2 + Math.random() * 0.2,
    };
    Config.colorBody.set(p.colorBody);
    Config.colorTop.set(p.colorTop);
    Config.colorEars.set(p.colorEars);
    Config.attenuationColor.set(p.attenuationColor);
    Config.gradientPos = p.gradientPos;
    Config.gradientRange = p.gradientRange;
    const sel = document.getElementById('colorPreset');
    if (sel) sel.value = '';
    syncAllColorUI();
    loadAnimal(document.getElementById('modelSelect').value);
    applyMaterialToCurrent();
  });
}

// ---- 果冻内馅 UI（可多选自由搭配）----
const FILLING_KINDS = Object.keys(Config.fillingTypes);
const fillingCheckboxes = [];
for (const kind of FILLING_KINDS) {
  const chk = document.getElementById(`fillingChk_${kind}`);
  if (!chk) continue;
  chk.checked = Boolean(Config.fillingTypes[kind]);
  chk.addEventListener('change', () => {
    Config.fillingTypes[kind] = chk.checked;
    if (currentBody && currentBody.fillings) {
      currentBody.fillings.setOptions({ types: { ...Config.fillingTypes } });
    }
  });
  fillingCheckboxes.push(chk);
}
const fillingDensitySlider = document.getElementById('sliderFillingDensity');
if (fillingDensitySlider) {
  let rebTimer = 0;
  fillingDensitySlider.value = String(Config.fillingDensity);
  const valEl = document.getElementById('valFillingDensity');
  if (valEl) valEl.innerText = String(Config.fillingDensity);
  fillingDensitySlider.addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    Config.fillingDensity = v;
    if (valEl) valEl.innerText = String(v);
    clearTimeout(rebTimer);
    rebTimer = setTimeout(() => {
      if (currentBody && currentBody.fillings) currentBody.fillings.setOptions({ density: v });
    }, 120);
  });
}
const fillingSizeSlider = document.getElementById('sliderFillingSize');
if (fillingSizeSlider) {
  let rebTimer = 0;
  fillingSizeSlider.value = String(Config.fillingScale ?? 100);
  const valEl = document.getElementById('valFillingSize');
  if (valEl) valEl.innerText = String(Config.fillingScale ?? 100);
  fillingSizeSlider.addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    Config.fillingScale = v;
    if (valEl) valEl.innerText = String(v);
    clearTimeout(rebTimer);
    rebTimer = setTimeout(() => {
      if (currentBody && currentBody.fillings) currentBody.fillings.setOptions({ scale: v / 100 });
    }, 120);
  });
}
const toggleFillingInertia = document.getElementById('toggleFillingInertia');
if (toggleFillingInertia) {
  toggleFillingInertia.checked = Config.fillingInertiaOn !== false;
  toggleFillingInertia.addEventListener('change', () => {
    Config.fillingInertiaOn = toggleFillingInertia.checked;
    if (currentBody && currentBody.fillings) {
      currentBody.fillings.setOptions({ inertiaOn: Config.fillingInertiaOn });
    }
  });
}
const fillingInertiaSlider = document.getElementById('sliderFillingInertia');
if (fillingInertiaSlider) {
  fillingInertiaSlider.value = String(Config.fillingInertia ?? 100);
  const valEl = document.getElementById('valFillingInertia');
  if (valEl) valEl.innerText = String(Config.fillingInertia ?? 100);
  fillingInertiaSlider.addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    Config.fillingInertia = v;
    if (valEl) valEl.innerText = String(v);
    if (currentBody && currentBody.fillings) {
      currentBody.fillings.setOptions({ inertia: v / 100 });
    }
  });
}

// Keep gradient and solid palettes separate when switching modes.
function syncColorModeUI() {
  const solid = Config.colorMode === 'solid';
  document.getElementById('bodyColorMode').value = Config.colorMode;
  document.getElementById('solidColorControls').hidden = !solid;
  document.getElementById('solidEarsFollow').checked = Config.solidEarsFollow;
  for (const id of ['colorAnimalEars', 'colorAnimalEarsInner']) {
    document.getElementById(id).disabled = solid && Config.solidEarsFollow;
  }
  for (const id of ['colorPreset', 'colorAnimalBody', 'colorAnimalTop', 'sliderGradientPos', 'sliderGradientRange', 'randomColorBtn']) {
    document.getElementById(id).closest('.ctrl').hidden = solid;
  }
  document.getElementById('solidBodyColor').value = '#' + Config.solidColor.getHexString();
}
function refreshBodyColorMode() {
  syncColorModeUI();
  loadAnimal(document.getElementById('modelSelect').value);
  applyMaterialToCurrent();
}
document.getElementById('bodyColorMode').addEventListener('change', e => {
  Config.colorMode = e.target.value;
  refreshBodyColorMode();
});
document.getElementById('solidEarsFollow').addEventListener('change', e => {
  Config.solidEarsFollow = e.target.checked;
  refreshBodyColorMode();
});
document.getElementById('solidColorPreset').addEventListener('change', e => {
  if (!e.target.value) return;
  Config.solidColor.set(e.target.value);
  refreshBodyColorMode();
});
document.getElementById('solidBodyColor').addEventListener('input', e => {
  Config.solidColor.set(e.target.value);
  document.getElementById('solidColorPreset').value = '';
  refreshBodyColorMode();
});
document.getElementById('randomSolidColorBtn').addEventListener('click', () => {
  // Sample a broad pastel palette rather than only shuffling the eight presets.
  const previousHue = Config.solidColor.getHSL({}).h;
  const hue = (previousHue + .12 + Math.random() * .76) % 1;
  Config.solidColor.setHSL(hue, .45 + Math.random() * .3, .62 + Math.random() * .18, THREE.SRGBColorSpace);
  document.getElementById('solidColorPreset').value = '';
  refreshBodyColorMode();
});
syncColorModeUI();

document.getElementById('colorAnimalBody').addEventListener('input', (e) => {
  Config.colorBody.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});
document.getElementById('colorAnimalTop').addEventListener('input', (e) => {
  Config.colorTop.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});
document.getElementById('colorAnimalEars').addEventListener('input', (e) => {
  Config.colorEars.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});
document.getElementById('colorAnimalEarsInner').addEventListener('input', (e) => {
  Config.colorEarInner.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});

// ==========================================
// 表情系统 UI 绑定
// ==========================================
const THUMB_SIZE = 200;
const thumbCache = new Map();

function selectFacePreset(p) {
  FaceState.presetId = p.id;
}

function faceThumbnail(presetId) {
  const key = [presetId, FaceState.lineColor, FaceState.eyeColor, FaceState.highlightColor,
               FaceState.followEyes, FaceState.pupilScale, FaceState.highlightOn ? 1 : 0, FaceState.highlightScale, FaceState.highlightStyle,
               FaceState.heteroRight, FaceState.heteroOn ? 1 : 0, FaceState.tongueColor, FaceState.mouthColor,
               FaceState.blushColor, FaceState.tearColor, FaceState.angerColor,
               FaceState.glassesStyle || (FaceState.glasses ? 'round' : ''), FaceState.blushStyle, instSignature('acc'), FaceState.blushScale, FaceState.blushSize, FaceState.lashStyle, FaceState.patternStyle, FaceState.patternAlpha, FaceState.accScale, FaceState.accX, FaceState.accY, FaceState.fxScale,
               FaceState.wideRing ? 1 : 0,
               instSignature('fx')].join('|');
  const cached = thumbCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = THUMB_SIZE;
  c.height = THUMB_SIZE;
  const full = document.createElement('canvas');
  full.width = THUMB_SIZE;
  full.height = THUMB_SIZE;
  renderFace(full, {
    presetId,
    lineColor: FaceState.lineColor,
    eyeColor: FaceState.eyeColor,
    highlightColor: FaceState.highlightColor,
    followEyes: FaceState.followEyes,
    pupilScale: FaceState.pupilScale,
    highlightOn: FaceState.highlightOn,
    highlightScale: FaceState.highlightScale,
    highlightStyle: FaceState.highlightStyle,
    lashStyle: FaceState.lashStyle,
    patternStyle: FaceState.patternStyle,
    patternColor: FaceState.patternColor,
    patternAlpha: FaceState.patternAlpha,
    blushSize: FaceState.blushSize,
    accX: FaceState.accX,
    accY: FaceState.accY,
    accScale: FaceState.accScale,
    fxScale: FaceState.fxScale,
    heteroRight: FaceState.heteroRight,
    heteroOn: FaceState.heteroOn,
    tongueColor: FaceState.tongueColor,
    mouthColor: FaceState.mouthColor,
    blushColor: FaceState.blushColor,
    tearColor: FaceState.tearColor,
    angerColor: FaceState.angerColor,
    glassesColor: FaceState.glassesColor,
    glasses: FaceState.glasses,
    glassesStyle: FaceState.glassesStyle,
    blushStyle: FaceState.blushStyle,
    accessories: visibleAccInstances(),
    blushScale: FaceState.blushScale,
    wideRing: FaceState.wideRing,
    extras: visibleFxInstances()
  }, { layer: 'all' });
  // 裁切到表情本体范围，缩略图里不会显得太小
  // 关键：按原始宽高比缩放（放不下就留白），不再把裁切区拉成正方形
  const cp = FACE_THUMB_CROP;
  const sx = (cp.x0 / 100) * THUMB_SIZE;
  const sy = (cp.y0 / 100) * THUMB_SIZE;
  const sw = ((cp.x1 - cp.x0) / 100) * THUMB_SIZE;
  const sh = ((cp.y1 - cp.y0) / 100) * THUMB_SIZE;
  const ctx = c.getContext('2d');
  const scale = Math.min(THUMB_SIZE / sw, THUMB_SIZE / sh);
  const dw = sw * scale, dh = sh * scale;
  ctx.drawImage(full, sx, sy, sw, sh, (THUMB_SIZE - dw) / 2, (THUMB_SIZE - dh) / 2, dw, dh);
  const url = c.toDataURL('image/png');
  thumbCache.set(key, url);
  if (thumbCache.size > 160) thumbCache.delete(thumbCache.keys().next().value);
  return url;
}

function updateFaceStatus() {
  if (!faceStatusEl) return;
  if (FaceState.source === 'upload') {
    dynamicFaceStatusKey = 'face_status_local';
    faceStatusEl.textContent = t(dynamicFaceStatusKey);
  } else {
    faceStatusEl.textContent = t('face_status_preset') + ' · ' + localized(getFacePreset().names, currentLang);
  }
}

function markActivePreset() {
  if (!expressionGridEl) return;
  expressionGridEl.querySelectorAll('.expr-chip').forEach(chip => {
    chip.classList.toggle('active', chip.dataset.preset === FaceState.presetId);
  });
}

let expressionThumbObserver = null;
function watchExpressionThumb(img) {
  if (typeof IntersectionObserver === 'undefined') {
    img.src = faceThumbnail(img.dataset.preset);
    return;
  }
  expressionThumbObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting && entry.target.isConnected) {
      const image = entry.target;
      image.src = faceThumbnail(image.dataset.preset);
      expressionThumbObserver.unobserve(image);
    }
  }, { rootMargin: '80px' });
  expressionThumbObserver.observe(img);
}

function buildExpressionGrid() {
  if (!expressionGridEl) return;
  expressionThumbObserver?.disconnect();
  expressionGridEl.innerHTML = '';

  const makeChip = (p) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'expr-chip';
    chip.dataset.preset = p.id;
    chip.title = localized(p.names, currentLang);
    const img = document.createElement('img');
    img.alt = localized(p.names, currentLang);
    img.dataset.preset = p.id;
    img.width = img.height = 68;
    img.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="68" height="68"/%3E';
    img.decoding = 'async';
    watchExpressionThumb(img);
    const label = document.createElement('span');
    label.textContent = localized(p.names, currentLang);
    chip.append(img, label);
    chip.addEventListener('click', () => {
      ensureGeneratedFace();
      selectFacePreset(p);
      FaceState.eyeStyle = null;
      FaceState.mouthStyle = null;
      FaceState.browStyle = null;
      FaceState.fxFollow = true;
      syncVoiceProfile();
      faceStyleSelectsSync();
      markActivePreset();
      syncEffectGrid();
      applyFaceChange({ blink: 0 });
    });
    return chip;
  };

  // 分类标签页
  //
  // 【第 65 轮】分类按钮以前被裁掉、点不到，根因是它和预设格子挤在同一个
  // 滚动容器 `.expr-holder` 里：那个容器 max-height:268px、overflow-y:auto，
  // 标签栏作为它的第一个子元素，一旦内容变多就被整体往上顶出可视区，
  // 而标签栏自己又是 nowrap + overflow-x:auto —— 两头互相挤压，
  // 最终「全部 / 基础 / 开心…」这一排有一半在抽屉外面，鼠标点不到。
  // 现在把标签栏从滚动容器里拿出来，单独包一层固定的顶栏，
  // 让滚动只作用在它下面的预设格子上。
  const tabBar = document.createElement('div');
  tabBar.className = 'expr-tabs';
  tabBar.style.width = '100%';
  tabBar.style.minWidth = '0';
  const catRow = document.createElement('div');
  catRow.className = 'expr-grid';

  // 装格子的内层滚动区：只有它具备 max-height + overflow-y
  const gridScroll = document.createElement('div');
  gridScroll.className = 'expr-grid-scroll';
  gridScroll.appendChild(catRow);

  const groups = {};
  EXPRESSION_PRESETS.forEach(p => {
    const key = p.cat || 'basic';
    (groups[key] = groups[key] || []).push(p);
  });

  let active = FaceState.exprCategory || 'all';
  const cats = [{ id: 'all', names: { 'zh-CN': '全部', 'zh-TW': '全部', en: 'All' } }, ...EXPRESSION_CATEGORIES];

  const render = () => {
    expressionThumbObserver?.disconnect();
    catRow.innerHTML = '';
    const list = active === 'all' ? EXPRESSION_PRESETS : (groups[active] || []);
    list.forEach(p => catRow.appendChild(makeChip(p)));
    tabBar.querySelectorAll('.expr-tab').forEach(b => b.classList.toggle('active', b.dataset.cat === active));
    markActivePreset();
  };

  cats.forEach(c => {
    if (!groups[c.id] && c.id !== 'all') return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'expr-tab';
    b.dataset.cat = c.id;
    b.textContent = localized(c.names, currentLang);
    b.addEventListener('click', () => {
      active = c.id;
      FaceState.exprCategory = c.id;
      render();
    });
    tabBar.appendChild(b);
  });

  expressionGridEl.append(tabBar, gridScroll);
  render();
  return;

  EXPRESSION_PRESETS.forEach(p => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'expr-chip';
    chip.dataset.preset = p.id;
    chip.title = localized(p.names, currentLang);
    const img = document.createElement('img');
    img.alt = localized(p.names, currentLang);
    img.dataset.preset = p.id;
    img.width = img.height = 68;
    img.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="68" height="68"/%3E';
    img.decoding = 'async';
    watchExpressionThumb(img);
    const label = document.createElement('span');
    label.textContent = localized(p.names, currentLang);
    chip.append(img, label);
    chip.addEventListener('click', () => {
      ensureGeneratedFace();
      selectFacePreset(p);
      FaceState.eyeStyle = null;
      FaceState.mouthStyle = null;
      FaceState.browStyle = null;
      FaceState.fxFollow = true;
      faceStyleSelectsSync();
      markActivePreset();
      syncEffectGrid();
      applyFaceChange({ blink: 0 });
    });
    expressionGridEl.appendChild(chip);
  });
  markActivePreset();
}

/** 用户手动改表情参数时，自动从上传贴图切回自生成表情 */
function ensureGeneratedFace() {
  if (FaceState.source !== 'generated') {
    FaceState.source = 'generated';
    FaceState.blinkTimer = -1;
    FaceState.blinkValue = 0;
    if (currentBody && currentBody.decoMesh) currentBody.decoMesh.visible = true;
  }
}

/** 颜色变化后刷新缩略图 */
function refreshHighlightPreview() {
  const canvas = document.getElementById('highlightPreview');
  if (canvas) renderHighlightPreview(canvas, FaceState);
}

function refreshExpressionThumbs() {
  refreshHighlightPreview();
  if (!expressionGridEl) return;
  thumbCache.clear();
  expressionThumbObserver?.disconnect();
  expressionGridEl.querySelectorAll('.expr-chip').forEach(chip => {
    const img = chip.querySelector('img');
    if (img) watchExpressionThumb(img);
  });
}

function fillStyleSelect(selectEl, styles, autoKey) {
  if (!selectEl) return;
  const current = selectEl.value;
  selectEl.innerHTML = '';
  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.dataset.i18n = autoKey;
  autoOpt.textContent = t(autoKey);
  selectEl.appendChild(autoOpt);
  styles.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = localized(s.names, currentLang);
    selectEl.appendChild(opt);
  });
  if (current) selectEl.value = current;
}

function faceStyleSelectsSync() {
  if (eyeStyleSelect) eyeStyleSelect.value = FaceState.eyeStyle || '';
  if (mouthStyleSelect) mouthStyleSelect.value = FaceState.mouthStyle || '';
  if (browStyleSelect) browStyleSelect.value = FaceState.browStyle || '';
}

/** 只刷新表情状态文案（贴图内容变化不需要重建模型） */
function refreshFaceUI() {
  updateFaceStatus();
}

/** 表情贴图变化后：贴图与模型的 UV 不变，只需重绘 + 刷新文案 */
function applyFaceChange(opts = {}) {
  windowFaceReaction = null;
  entranceFace = null;
  redrawFace(opts);
  refreshFaceUI();
}

function initGlassesAndEffectUI() {
  const glassesStyleSelect = document.getElementById('glassesStyleSelect');
  if (glassesStyleSelect) {
    glassesStyleSelect.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = t('expr_glasses_none');
    glassesStyleSelect.appendChild(none);
    GLASSES_STYLES.forEach(g => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = localized(g.names, currentLang);
      glassesStyleSelect.appendChild(opt);
    });
    glassesStyleSelect.value = FaceState.glassesStyle || (FaceState.glasses ? 'round' : '');
  }

  const blushStyleSelect = document.getElementById('blushStyleSelect');
  if (blushStyleSelect) {
    blushStyleSelect.innerHTML = '';
    BLUSH_STYLES.forEach(b => {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = localized(b.names, currentLang);
      blushStyleSelect.appendChild(opt);
    });
    blushStyleSelect.value = FaceState.blushStyle || 'soft';
  }

  const lashStyleSelect = document.getElementById('lashStyleSelect');
  if (lashStyleSelect) {
    lashStyleSelect.innerHTML = '';
    LASH_STYLES.forEach(l => {
      const opt = document.createElement('option');
      opt.value = l.id;
      opt.textContent = localized(l.names, currentLang);
      lashStyleSelect.appendChild(opt);
    });
    lashStyleSelect.value = FaceState.lashStyle || 'none';
  }

  const patternSelect = document.getElementById('patternStyleSelect');
  if (patternSelect) {
    patternSelect.innerHTML = '';
    // 这里要用 pattern.wrap.js 的完整列表（含第 28 轮新增的两种「表皮肌理」），
    // 以前用的是 emotion.js 里的那份短清单（只有 10 项），新增的肌理会选不出来。
    PATTERN_LIST.forEach(p2 => {
      const opt = document.createElement('option');
      opt.value = p2.id;
      opt.textContent = localized(p2.names, currentLang);
      patternSelect.appendChild(opt);
    });
    patternSelect.value = FaceState.patternStyle || 'none';
  }

  const hlStyleSelect = document.getElementById('highlightStyleSelect');
  if (hlStyleSelect) {
    hlStyleSelect.innerHTML = '';
    HIGHLIGHT_STYLES.forEach(h => {
      const opt = document.createElement('option');
      opt.value = h.id;
      opt.textContent = localized(h.names, currentLang);
      hlStyleSelect.appendChild(opt);
    });
    hlStyleSelect.value = FaceState.highlightStyle || 'eight';
    refreshHighlightPreview();
  }

  const bindSelect = (id, key, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', (e) => {
      ensureGeneratedFace();
      FaceState[key] = e.target.value || fallback;
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    });
  };
  bindSelect('lashStyleSelect', 'lashStyle', 'none');


  const bindRange = (id, valId, apply) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      if (valId) { const lab = document.getElementById(valId); if (lab) lab.innerText = v; }
      ensureGeneratedFace();
      apply(v);
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    });
  };
  bindRange('sliderBlushSize', 'valBlushSize', v => { FaceState.blushSize = v / 100; });

  bindRange('sliderSkinStrength', 'valSkinStrength', v => { FaceState.skinStrength = v / 100; });

  // 表皮肌理选择（第 33 轮）：四个选项对应 assets/textures/ 里的三张成品法线图（外加「无」）
  const skinSel = document.getElementById('skinTextureSelect');
  if (skinSel) {
    skinSel.value = FaceState.skinTexture || 'none';
    const status = document.createElement('div');
    status.id = 'skinLoadStatus'; status.className = 'props-hint'; status.hidden = true;
    status.setAttribute('role', 'status'); status.dataset.i18n = 'skin_load_error';
    skinSel.closest('.ctrl').after(status);
    skinSel.addEventListener('change', (e) => {
      status.hidden = true;
      FaceState.skinTexture = e.target.value || 'none';
      syncSkinStrengthRow();
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    });
  }

  // ---- 自定义法线贴图（上传本地图片）----
  // 内置的几档肌理都是程序化/预置图；这里让用户上传自己的法线图。
  // 图片只在浏览器内解码成一张 Texture，不会发往任何服务器。
  // 换图会改变着色器（null ↔ texture），所以由 applySkinToCurrent 负责 needsUpdate；
  // 强度和「贴图平铺」只改 uniform / repeat，不重编译管线。
  let customSkinFileName = '';
  // 切换语言会重跑 initExpressionUI：已经建过就只同步一次显隐，
  // 否则下拉里会多出一条「自定义」、控件也会被插两遍。
  if (skinSel && document.getElementById('skinCustomWrap')) {
    syncSkinCustomRows();
  } else if (skinSel) {
    const customOption = document.createElement('option');
    customOption.value = 'custom';
    customOption.setAttribute('data-i18n', 'skin_custom');
    customOption.textContent = t('skin_custom');
    skinSel.appendChild(customOption);
    skinSel.value = FaceState.skinTexture || 'none';

    const anchor = document.getElementById('skinStrengthRow');
    const host = anchor ? anchor.parentNode : null;
    const wrap = document.createElement('div');
    wrap.id = 'skinCustomWrap';
    wrap.innerHTML = `
      <div class="ctrl" id="skinCustomRow">
        <label data-i18n="expr_skin_custom">${t('expr_skin_custom')}</label>
        <div class="skin-custom-actions">
          <button type="button" id="skinCustomPick" class="mini-btn" data-i18n="skin_custom_pick">${t('skin_custom_pick')}</button>
          <button type="button" id="skinCustomReset" class="mini-btn" data-i18n="skin_custom_reset">${t('skin_custom_reset')}</button>
        </div>
        <input type="file" id="skinCustomFile" accept="image/*" hidden>
        <small id="skinCustomName" class="skin-custom-name">${t('skin_custom_none')}</small>
      </div>
      <div class="ctrl" id="skinCustomScaleRow">
        <label data-i18n="expr_skin_scale">${t('expr_skin_scale')}</label>
        <span id="valSkinScale">1</span>
        <input type="range" id="sliderSkinScale" min="1" max="4" step="0.5" value="1">
      </div>`;
    if (host) host.insertBefore(wrap, anchor.nextSibling);

    const fileInput = wrap.querySelector('#skinCustomFile');
    const nameEl = wrap.querySelector('#skinCustomName');
    const scaleEl = wrap.querySelector('#sliderSkinScale');
    const scaleVal = wrap.querySelector('#valSkinScale');

    const skinScaleValue = () => (FaceState.skinScale == null ? 1 : FaceState.skinScale);
    const applyScale = () => {
      const tex = skinNormalTextures.custom;
      if (!tex) return;
      const s = skinScaleValue();
      tex.repeat.set(SKIN_REPEAT.x * s, SKIN_REPEAT.y * s);
      tex.needsUpdate = true;
    };
    const syncCustomRows = () => {
      const on = (FaceState.skinTexture || 'none') === 'custom';
      wrap.style.display = on ? '' : 'none';
      const scaleRow = wrap.querySelector('#skinCustomScaleRow');
      if (scaleRow) scaleRow.style.display = skinNormalTextures.custom ? '' : 'none';
    };
    syncSkinCustomRows = syncCustomRows;

    const installCustomTexture = (image) => {
      const tex = linearMipmap(new THREE.Texture(image));
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = maxAnisotropy();
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      skinNormalTextures.custom?.dispose();
      skinNormalTextures.custom = tex;
      SKIN_NORMAL_BASE.custom = 1.0;
      applyScale();
      FaceState.skinTexture = 'custom';
      if (skinSel) skinSel.value = 'custom';
      syncSkinStrengthRow();
      syncCustomRows();
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    };

    wrap.querySelector('#skinCustomPick').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      customSkinFileName = file.name || '';
      nameEl.textContent = customSkinFileName || t('skin_custom_none');
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => installCustomTexture(img);
        img.onerror = () => { nameEl.textContent = t('skin_custom_none'); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
      fileInput.value = '';
    });
    wrap.querySelector('#skinCustomReset').addEventListener('click', () => {
      skinNormalTextures.custom?.dispose();
      delete skinNormalTextures.custom;
      customSkinFileName = '';
      nameEl.textContent = t('skin_custom_none');
      if ((FaceState.skinTexture || 'none') === 'custom') {
        FaceState.skinTexture = 'none';
        if (skinSel) skinSel.value = 'none';
      }
      syncSkinStrengthRow();
      syncCustomRows();
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    });
    scaleEl.addEventListener('input', (e) => {
      FaceState.skinScale = Math.max(1, Math.min(4, parseFloat(e.target.value) || 1));
      scaleVal.textContent = String(FaceState.skinScale);
      applyScale();
    });
    scaleVal.textContent = String(skinScaleValue());
    scaleEl.value = String(skinScaleValue());
    skinSel.addEventListener('change', () => {
      syncCustomRows();
      // 选了「自定义」但还没传图：直接把文件选择器递到用户手上
      if ((FaceState.skinTexture || 'none') === 'custom' && !skinNormalTextures.custom) fileInput.click();
    });
    syncCustomRows();
  }

  const pokePresetSelect = document.getElementById('pokePresetSelect');
  if (pokePresetSelect) {
    pokePresetSelect.innerHTML = '';
    EXPRESSION_PRESETS.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = localized(p.names, currentLang);
      pokePresetSelect.appendChild(opt);
    });
    pokePresetSelect.value = FaceState.pokePresetId;
  }

  // 表情停留滑块：初值写回 UI（换了语言 / 重开面板时保持上次的值）
  const pokeHoldSliderInit = document.getElementById('sliderPokeHold');
  if (pokeHoldSliderInit) {
    pokeHoldSliderInit.value = String(Math.round(FaceState.pokeHold * 100));
    const lb = document.getElementById('valPokeHold');
    if (lb) lb.innerText = FaceState.pokeHold.toFixed(2);
  }

  // 坠落变成：和「戳击变成」同一张预设表
  const fallPresetSelect = document.getElementById('fallPresetSelect');
  if (fallPresetSelect) {
    fallPresetSelect.innerHTML = '';
    EXPRESSION_PRESETS.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = localized(p.names, currentLang);
      fallPresetSelect.appendChild(opt);
    });
    fallPresetSelect.value = FaceState.fallPresetId;
  }

  // 被揪起来时的表情：同一张预设表 + 独立开关
  const grabPresetSelect = document.getElementById('grabPresetSelect');
  if (grabPresetSelect) {
    grabPresetSelect.innerHTML = '';
    EXPRESSION_PRESETS.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = localized(p.names, currentLang);
      grabPresetSelect.appendChild(opt);
    });
    grabPresetSelect.value = FaceState.grabPresetId;
  }
  const grabReactToggleInit = document.getElementById('toggleGrabReact');
  if (grabReactToggleInit) grabReactToggleInit.checked = FaceState.grabReact;

  buildEffectGrid();
  buildAccessoryGrid();
  syncSkinStrengthRow();
}

// ==========================================
// 配饰 / 特效：每个实例一个 ID，一个 ID 一组滑块
// ==========================================
const ACC_STYLE_MAP = new Map(ACCESSORY_STYLES.map(a => [a.id, a]));
const FX_STYLE_MAP = new Map(EXTRA_STYLES.map(e => [e.id, e]));

/** 该配饰 / 特效可以用颜色改写调色板上的哪些位置 */
const ITEM_TINT_KEYS = {
  bunnyClip: ['blush'], berryPin: ['mouth'], macaronPin: ['tear'],
  crownPin: ['blush'], fishPin: ['tear'], mushroomPin: ['mouth'], butterflyPin: ['blush'],
  boltFx: ['mouth'], snowFx: ['tear'], fireFx: ['mouth'], orbitFx: ['blush'],
  wishTrail: ['tear'], wingHeart: ['mouth'], sugarPaws: ['blush'],
  bow: ['blush'], flower: ['blush', 'mouth'], star: ['eye', 'highlight'],
  drop: ['tear'], sprout: ['blush'], cherry: ['blush'], ribbon: ['blush'],
  eyepatch: ['eye'],
  anger: ['anger'], sweat: ['tear'], tears: ['tear'], sparkles: ['highlight'],
  hearts: ['mouth'], zzz: ['ink'], question: ['ink'], flush: ['blush'],
  notes: ['mouth'], dizzy: ['highlight'], exclaim: ['anger'], dots3: ['ink'],
  blushy: ['blush'], steam: ['blush'], shine: ['highlight'],
  gloom: [], gloomPink: ['blush'], snot: ['tear'],
  moonPin: ['highlight'], candyPin: ['blush'], leafClip: ['tear'],
  bubbles: ['tear'], petals: ['blush'], confetti: ['mouth', 'highlight', 'tear'],
};

function styleName(kind, sid) {
  const it = kind === 'acc' ? ACC_STYLE_MAP.get(sid) : FX_STYLE_MAP.get(sid);
  return it ? localized(it.names, currentLang) : sid;
}

function instanceStore(kind) {
  return kind === 'acc' ? FaceState.accInstances : FaceState.fxInstances;
}

/** 创建一个带唯一 ID 的实例（A1 / A2 … F1 / F2 …） */
function createInstance(kind, sid, seed) {
  const seqKey = kind === 'acc' ? 'accSeq' : 'fxSeq';
  FaceState[seqKey] = (FaceState[seqKey] || 0) + 1;
  return Object.assign({
    uid: (kind === 'acc' ? 'A' : 'F') + FaceState[seqKey],
    sid,
    on: true,
    x: 0, y: 0, scale: 1, rot: 0, color: null,
  }, seed || {});
}

/** 真正画出来的实例（关掉的跳过） */
function visibleAccInstances() {
  return FaceState.accInstances.filter(it => it.on);
}

/** 特效：默认跟随表情预设，一旦自定义就用实例列表 */
function visibleFxInstances() {
  if (FaceState.fxFollow) {
    return presetFxLayout(getFacePreset().extras || [], 'P');
  }
  return FaceState.fxInstances.filter(it => it.on);
}

/**
 * 预设自带的特效怎么摆：
 *   以前所有特效都堆在表情中心，选到「5 个特效」的预设时它们正好叠成一坨；
 *   只沿圆弧摊又会让图标飘出脸外（贴图边界之外就看不见了）。
 *   现在用固定插槽：1 个放正上方，2 个左右分，
 *   3 个排成浅拱，4 个再摊宽一点。
 *   flush / blushy 是横贯整张脸的红晕条，本身就该居中，因此固定在中心，
 *   同时把其它图标整体上移一档，避免压到条子上。
 * 这些坐标已逐一核算过：不压眼睛、不压嘴、不出画布、预设里现存的组合也互不重叠。
 *
 * 用函数声明而不是 const 箭头函数：模块加载早期（第一帧之前）就会重画一次表情，
 * 那时 const 还没初始化，调用会撞上「暂时性死区」报错。
 */
function presetFxLayout(extras, prefix) {
  // 每个特效的固定位置。
  //
  // 【第 69 轮 · 按「身体可达区域」重排】
  //   用 __diag_reach.html 把 resampleDecalToWrap 的映射反过来跑，得到果冻表面
  //   在表情画布上真正占据的范围：y∈[15,79]，且顶部收窄
  //   （y=16 只剩 x 33..66；y=24 → 17..82；y=32 → 8..91；y≥44 才铺满全宽）。
  //   y<15、y>79 没有任何面片，画在那里 3D 里直接消失。
  //   旧表把 steam / hearts / notes / dots3 放在 y≈68~71，落进下巴以下的白色下腹，
  //   看着像贴在下半身 —— 这就是用户说的「摆放位置不妥当」。
  //   新表：头顶一行 / 太阳穴一行 / 眼侧一行 / 颧骨上方一行 / 下颚两角 / 正中下方，
  //   逐行错开、横向间距 ≥14，并整体避开眼睛框与腮红带。
  //   ★ 这份表与 emotion.js 的 presetFxLayoutLocal 里的 FX_POS 必须逐项一致，
  //     改一处必须同时改另一处，否则「画脸」和「摆位置」会各说各话。
  const FX_POS = {
    wishTrail: [0, -16], wingHeart: [0, -15], sugarPaws: [-9, -16],
    boltFx: [26, -19], snowFx: [-24, -19], fireFx: [-25, -19], orbitFx: [0, -17],
    // ---- 右上偏内（另带缩放 / 旋转，见 FX_EXTRA）----
    exclaim:  [21, -21],
    zzz:      [12, -13],
    // ---- 左上 ----
    dizzy:    [-26, -18],
    // ---- 右太阳穴 / 左太阳穴 ----
    question: [33, -11],     // 右
    anger:    [-33, -11],    // 左
    // ---- 右脸外侧 / 左脸外侧 ----
    sweat:    [38, -1],      // 右
    tears:    [-38, -1],     // 左
    // ---- 右脸偏上 ----
    shine:    [28, -19],
    // ---- 左脸偏下 ----
    sparkles: [-34, 7],      // 左
    // ---- 右 / 左 ----
    steam:    [26, -16],     // 右
    dots3:    [-26, -13],    // 左
    // ---- 左 / 右 ----
    hearts:   [-24, -15],    // 左
    notes:    [24, -15],     // 右
    snot:     [0, -2.7],     // 鼻尖正中
    bubbles:  [-26, -18],
    petals:   [24, -15],
    confetti: [-24, -15],
  };
  // Zzz 缩小到 0.72 并逆时针转 0.28 弧度后整串落在右太阳穴内侧，耳朵盖不住。
  const FX_EXTRA = {
    zzz: { scale: 0.72, rot: -16 },
  };
  const placed = [];
  return extras.map((sid, k) => {
    // 红晕 / 阴影条横贯整张脸，固定在中心；其余绕脸外圈摊开
    const band = sid === 'flush' || sid === 'blushy' || sid === 'gloom' || sid === 'gloomPink';
    const ex = FX_EXTRA[sid];
    let x = 0, y = 0;
    if (!band) {
      const spot = FX_POS[sid] || [0, 22];
      x = spot[0]; y = spot[1];
      // 【第 70 轮 · 自动避让】同一侧的两个图标（如「闪亮 + 爱心」、「汗滴 + 晕圈」）
      //   挤在一起会糊成一团。这里量一下与已摆好的图标的间距，小于 13 就水平翻到
      //   另一侧；翻过去仍然太近就往上挪一格。
      let guard = 0;
      while (guard++ < 8) {
        const near = placed.find(p2 => Math.hypot(p2.x - x, p2.y - y) < 13);
        if (!near) break;
        const flipped = -x;
        if (flipped !== x && Math.abs(flipped) <= 34
            && !placed.some(p2 => Math.hypot(p2.x - flipped, p2.y - y) < 13)) {
          x = flipped;
        } else {
          y -= 8;
        }
      }
      placed.push({ x, y });
    }
    return {
      uid: prefix + (k + 1), sid, on: true,
      x, y,
      scale: ex ? ex.scale : 1,
      rot: ex ? ex.rot : 0,
      color: null, centered: true,
    };
  });
}

/** 把当前预设特效「接管」成可编辑实例 */
function ownEffects() {
  if (!FaceState.fxFollow) return;
  FaceState.fxFollow = false;
  const keep = new Map(FaceState.fxInstances.map(it => [it.sid, it]));
  // 接管时沿用预设的分散布局，否则所有特效会一起塌到中心重叠成一坨
  const layout = presetFxLayout(getFacePreset().extras || [], 'F');
  FaceState.fxInstances = layout.map(it => {
    const old = keep.get(it.sid);
    if (old) { old.on = true; return old; }
    // uid 交给 createInstance 生成，只借用预设的位置 / 缩放
    return createInstance('fx', it.sid, { x: it.x, y: it.y, scale: it.scale, centered: true });
  });
  const maxSeq = FaceState.fxInstances.reduce((m, it) => {
    const num = parseInt(String(it.uid).replace(/\D/g, ''), 10);
    return Number.isFinite(num) ? Math.max(m, num) : m;
  }, 0);
  FaceState.fxSeq = Math.max(FaceState.fxSeq || 0, maxSeq);
}

/** 加一个同类实例；返回新实例 */
function addInstance(kind, sid) {
  if (kind === 'fx') ownEffects();
  const charm = kind === 'acc' && ACCESSORY_STYLES.find(ac => ac.id === sid && ac.tint);
  const it = createInstance(kind, sid, charm ? {x: FaceState.accInstances.length % 2 ? -15 : 15, y: -14} : null);
  instanceStore(kind).push(it);
  selectedUid[kind] = it.uid;
  return it;
}

function findInstance(kind, uid) {
  return instanceStore(kind).find(it => it.uid === uid) || null;
}

function removeInstance(kind, uid) {
  const store = instanceStore(kind);
  const k = store.findIndex(it => it.uid === uid);
  if (k >= 0) store.splice(k, 1);
  if (selectedUid[kind] === uid) selectedUid[kind] = store.length ? store[0].uid : null;
}

function clearInstances(kind) {
  if (kind === 'fx') {
    FaceState.fxInstances = [];
    FaceState.fxFollow = false;
  } else {
    FaceState.accInstances = [];
  }
  selectedUid[kind] = null;
}

function countByStyle(kind, sid) {
  if (kind === 'fx' && FaceState.fxFollow) {
    return (getFacePreset().extras || []).filter(x => x === sid).length;
  }
  return instanceStore(kind).filter(it => it.on && it.sid === sid).length;
}

/** 缩略图缓存用的签名 */
function instSignature(kind) {
  const list = kind === 'acc' ? visibleAccInstances() : visibleFxInstances();
  return list.map(it => [it.sid, it.x, it.y, it.scale, it.rot || 0, it.color || ''].join(':')).join('+') || '-';
}

const ACC_TINT_COLORS = ['#F7A8C0', '#F6C9A8', '#F7E7A0', '#A8DCC0', '#A8C6F7', '#C9A8F7', '#FFFFFF'];

let accDrawerTab = 'acc';
const selectedUid = { acc: null, fx: null };

function refreshFaceAfterItemChange() {
  ensureGeneratedFace();
  redrawFace({ blink: FaceState.blinkValue });
  refreshExpressionThumbs();
}

/** 音符特效出现时哼一段随机曲调（只在用户手动添加音符时触发一次） */
let lastHumAt = 0;
function maybeHumWithNotes() {
  const visible = visibleFxInstances().filter(it => it.on && it.sid === 'notes');
  if (!visible.length) return;
  const now = performance.now();
  if (now - lastHumAt < 2600) return;
  lastHumAt = now;
  puddingAudio.ensure();
  if (!puddingAudio.enabled.voice) return;
  puddingAudio.setProfile(voiceProfileNow());
  puddingAudio.playHumm(voiceProfileNow());
}

/** 抽屉：上半是「已创建实例的 ID 列表」，下半是选中 ID 的编辑卡 */
function renderAccDrawer() {
  const body = document.getElementById('accDrawerBody');
  if (!body) return;
  body.innerHTML = '';
  const kind = accDrawerTab;
  const isAcc = kind === 'acc';

  // 跟随预设时的说明条
  if (!isAcc && FaceState.fxFollow) {
    const note = document.createElement('div');
    note.className = 'drawer-note';
    const txt = document.createElement('span');
    txt.textContent = t('expr_fx_follow');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'drawer-mini-btn';
    btn.textContent = t('expr_fx_takeover');
    btn.addEventListener('click', () => {
      ownEffects();
      redrawFace({ blink: FaceState.blinkValue });
      renderAccDrawer();
      syncEffectGrid();
    });
    note.append(txt, btn);
    body.appendChild(note);
  }

  const store = instanceStore(kind);
  const list = isAcc ? visibleAccInstances() : (FaceState.fxFollow ? visibleFxInstances() : store.filter(it => it.on));

  if (!list.length) {
    selectedUid[kind] = null;
  } else if (!list.some(it => it.uid === selectedUid[kind])) {
    selectedUid[kind] = list[0].uid;
  }

  // ---- ID 列表 ----
  const idRow = document.createElement('div');
  idRow.className = 'drawer-ids';
  if (!list.length && !(kind === 'fx' && FaceState.fxFollow)) {
    const empty = document.createElement('span');
    empty.className = 'drawer-empty';
    empty.textContent = t('expr_no_item');
    idRow.appendChild(empty);
  }
  list.forEach(it => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'drawer-id' + (selectedUid[kind] === it.uid ? ' active' : '');
    chip.textContent = '#' + it.uid;
    chip.title = styleName(kind, it.sid);
    chip.addEventListener('click', () => {
      selectedUid[kind] = it.uid;
      renderAccDrawer();
    });
    idRow.appendChild(chip);
  });
  body.appendChild(idRow);

  // ---- 跟随预设时只展示 ID，不提供编辑（点上面按钮可接管） ----
  if (!isAcc && FaceState.fxFollow) {
    if (!list.length) {
      const hint = document.createElement('div');
      hint.className = 'drawer-empty';
      hint.textContent = t('expr_fx_follow_empty');
      body.appendChild(hint);
    }
    renderClearRow(body, kind);
    return;
  }

  // ---- 选中实例的编辑卡 ----
  const sel = findInstance(kind, selectedUid[kind]);
  if (!sel) { renderClearRow(body, kind); return; }

  const card = document.createElement('div');
  card.className = 'drawer-card';

  const head = document.createElement('div');
  head.className = 'drawer-card-head';
  const dotEl = document.createElement('i');
  dotEl.className = 'fa-solid fa-wand-magic-sparkles';
  const title = document.createElement('span');
  title.textContent = `${t('expr_editing')} #${sel.uid} · ${styleName(kind, sel.sid)}`;
  head.append(dotEl, title);
  card.appendChild(head);

  // 类型
  card.appendChild(makeSelectRow(t('expr_type'), isAcc ? ACCESSORY_STYLES : EXTRA_STYLES, sel.sid, (v) => {
    sel.sid = v;
    sel.color = null;
    refreshFaceAfterItemChange();
    renderAccDrawer();
    if (isAcc) buildAccessoryGrid(); else syncEffectGrid();
  }));

  // 一组滑块：大小 / 左右 / 上下
  const sliders = document.createElement('div');
  sliders.className = 'drawer-sliders';
  sliders.appendChild(makeSliderRow(t('expr_slot_size'), sel.scale * 100, 20, 300, 5,
    (v) => { sel.scale = v / 100; refreshFaceAfterItemChange(); }, (v) => v));
  // 上下左右可调范围放大 150%：±1500 → ±3750（±15 → ±37.5 单位）
  sliders.appendChild(makeSliderRow(t('expr_slot_x'), Math.round(sel.x * 100), -3750, 3750, 25,
    (v) => { sel.x = v / 100; refreshFaceAfterItemChange(); }, (v) => v));
  sliders.appendChild(makeSliderRow(t('expr_slot_y'), Math.round(sel.y * 100), -3750, 3750, 25,
    (v) => { sel.y = v / 100; refreshFaceAfterItemChange(); }, (v) => v));
  // 以图案中心为轴心的旋转角度（-180 ~ 180 度）
  sliders.appendChild(makeSliderRow(t('expr_slot_rot'), Math.round(sel.rot || 0), -180, 180, 1,
    (v) => { sel.rot = v; refreshFaceAfterItemChange(); }, (v) => v + '°'));
  card.appendChild(sliders);

  // 颜色
  if (ITEM_TINT_KEYS[sel.sid] || (isAcc && ACCESSORY_STYLES.some(ac => ac.id === sel.sid && ac.tint))) {
    const row = document.createElement('div');
    row.className = 'drawer-row';
    const lb = document.createElement('label');
    lb.textContent = t('expr_slot_color');
    const wrap = document.createElement('div');
    wrap.className = 'drawer-swatches';
    const mkSw = (col, isAuto) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'drawer-sw' + ((isAuto ? !sel.color : sel.color === col) ? ' active' : '');
      if (isAuto) {
        b.classList.add('auto');
        b.textContent = 'A';
        b.title = t('expr_color_auto');
      } else {
        b.style.background = col;
      }
      b.addEventListener('click', () => {
        sel.color = isAuto ? null : col;
        refreshFaceAfterItemChange();
        renderAccDrawer();
      });
      return b;
    };
    wrap.appendChild(mkSw(null, true));
    ACC_TINT_COLORS.forEach(col => wrap.appendChild(mkSw(col, false)));
    row.append(lb, wrap);
    card.appendChild(row);
  }

  // 删除该装饰
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'drawer-del';
  del.innerHTML = `<i class="fa-solid fa-trash-can"></i> ${t('expr_del_item')}`;
  del.addEventListener('click', () => {
    if (FaceState.fxFollow && !isAcc) ownEffects();
    removeInstance(kind, sel.uid);
    refreshFaceAfterItemChange();
    renderAccDrawer();
    if (isAcc) buildAccessoryGrid(); else syncEffectGrid();
  });
  card.appendChild(del);
  body.appendChild(card);
  renderClearRow(body, kind);
}

function renderClearRow(body, kind) {
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'drawer-clear';
  clear.textContent = t('expr_clear_all');
  clear.addEventListener('click', () => {
    clearInstances(kind);
    refreshFaceAfterItemChange();
    renderAccDrawer();
    if (kind === 'acc') buildAccessoryGrid(); else syncEffectGrid();
  });
  body.appendChild(clear);
}

function makeSelectRow(labelText, catalog, value, onChange) {
  const row = document.createElement('div');
  row.className = 'drawer-row';
  const lb = document.createElement('label');
  lb.textContent = labelText;
  const se = document.createElement('select');
  catalog.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = localized(c.names, currentLang);
    se.appendChild(opt);
  });
  se.value = value;
  se.addEventListener('change', () => onChange(se.value));
  row.append(lb, se);
  return row;
}

function makeSliderRow(labelText, value, min, max, step, onInput, fmt) {
  const row = document.createElement('div');
  row.className = 'drawer-row';
  const lb = document.createElement('label');
  lb.textContent = labelText;
  const rg = document.createElement('input');
  rg.type = 'range';
  rg.min = min; rg.max = max; rg.step = step; rg.value = value;
  const vv = document.createElement('span');
  vv.className = 'drawer-val';
  const show = (v) => { vv.textContent = fmt ? fmt(v) : String(v); };
  show(parseFloat(rg.value));
  rg.addEventListener('input', () => {
    const v = parseFloat(rg.value);
    show(v);
    onInput(v);
  });
  row.append(lb, rg, vv);
  return row;
}

function initAccDrawer() {
  const btn = document.getElementById('accDrawerBtn');
  const drawer = document.getElementById('accDrawer');
  const close = document.getElementById('accDrawerClose');
  if (!btn || !drawer) return;

  // 【第 65 轮】抽屉改成「左侧停靠」：原来它浮在视口正中，
  // 一打开就正对果冻，边调参数边看效果等于看不见。
  // 现在靠左停靠，右侧的预览区同步向右让位（见 style.css 的 .wrap.drawer-open）。
  const layoutEl = document.querySelector('.wrap');
  const open = () => {
    renderAccDrawer();
    drawer.classList.add('docked', 'open');
    if (layoutEl) layoutEl.classList.add('drawer-open');
    resizeToContainer();
  };
  const shut = () => {
    drawer.classList.remove('open');
    if (layoutEl) layoutEl.classList.remove('drawer-open');
    // 等 CSS 过渡（0.22s）跑完再量一次尺寸，否则量到的是「还没让位」的旧宽度
    window.setTimeout(resizeToContainer, 260);
  };

  // 抽屉是 position:fixed，但面板里有 transform 祖先会把它变成「相对面板」，
  // 直接挂到 body 上才能真正居中在视口里
  if (drawer.parentElement !== document.body) document.body.appendChild(drawer);

  btn.addEventListener('click', open);
  if (close) close.addEventListener('click', shut);
  drawer.addEventListener('click', (e) => { if (e.target === drawer) shut(); });

  drawer.querySelectorAll('.drawer-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      accDrawerTab = tab.dataset.tab;
      drawer.querySelectorAll('.drawer-tab').forEach(x => x.classList.toggle('active', x === tab));
      renderAccDrawer();
    });
  });
}

const itemThumbnails = new Map();
function itemThumbnail(kind, id) {
  const key = kind + ':' + id;
  if (!itemThumbnails.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 88;
    canvas.setAttribute('aria-hidden', 'true');
    drawItemThumbnail(canvas, kind, id);
    itemThumbnails.set(key, canvas);
  }
  return itemThumbnails.get(key);
}

/** 配饰面板：点一下 = 新建一个带 ID 的实例 */
function buildAccessoryGrid() {
  const host = document.getElementById('accessoryGrid');
  if (!host) return;
  host.innerHTML = '';
  // Keep the new charms first, with no category breaks.
  ACCESSORY_STYLES.filter(ac => ac.tint).forEach(addChip);
  ACCESSORY_STYLES.filter(ac => !ac.tint).forEach(addChip);
  function addChip(ac) {
    const n = countByStyle('acc', ac.id);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'expr-chip expr-chip-mini' + (n > 0 ? ' active' : '');
    chip.title = localized(ac.names, currentLang);
    chip.dataset.accessory = ac.id;
    chip.append(itemThumbnail('acc', ac.id));
    const label = document.createElement('span');
    label.textContent = localized(ac.names, currentLang) + (n > 0 ? ` ×${n}` : '');
    chip.append(label);
    chip.addEventListener('click', () => {
      ensureGeneratedFace();
      addInstance('acc', ac.id);
      buildAccessoryGrid();
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
      if (document.getElementById('accDrawer')?.classList.contains('open')) renderAccDrawer();
    });
    host.appendChild(chip);
  }
}

function buildEffectGrid() {
  const host = document.getElementById('effectGrid');
  if (!host) return;
  host.innerHTML = '';
  EXTRA_STYLES.forEach(ex => {
    const n = countByStyle('fx', ex.id);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'expr-chip expr-chip-mini' + (n > 0 ? ' active' : '');
    chip.title = localized(ex.names, currentLang);
    chip.dataset.effect = ex.id;
    chip.append(itemThumbnail('fx', ex.id));
    const label = document.createElement('span');
    label.textContent = localized(ex.names, currentLang) + (n > 0 ? ` ×${n}` : '');
    chip.append(label);
    chip.addEventListener('click', () => {
      ensureGeneratedFace();
      addInstance('fx', ex.id);
      buildEffectGrid();
      if (ex.id === 'notes') maybeHumWithNotes();
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
      if (document.getElementById('accDrawer')?.classList.contains('open')) renderAccDrawer();
    });
    host.appendChild(chip);
  });
}

/** 切换预设后，特效恢复「跟随预设」并刷新高亮 */
function syncEffectGrid() {
  const host = document.getElementById('effectGrid');
  if (!host) return;
  host.querySelectorAll('.expr-chip-mini').forEach(chip => {
    const n = countByStyle('fx', chip.dataset.effect);
    const label = chip.querySelector('span');
    const ex = EXTRA_STYLES.find(x => x.id === chip.dataset.effect);
    if (label && ex) label.textContent = localized(ex.names, currentLang) + (n > 0 ? ` ×${n}` : '');
    chip.classList.toggle('active', n > 0);
  });
}

function initExpressionUI() {
  // Bind once, not on every language change. Prints never replace uploaded faces.
  const style = document.getElementById('patternStyleSelect');
  const color = document.getElementById('colorPattern');
  const amount = document.getElementById('sliderPatternAlpha');
  const density = document.getElementById('sliderPatternDensity');
  function updatePrintControls() {
    style.value = FaceState.patternStyle;
    color.value = FaceState.patternColor;
    amount.value = Math.round(FaceState.patternAlpha * 100);
    density.value = FaceState.patternScale;
    document.getElementById('valPatternAlpha').textContent = amount.value;
    document.getElementById('valPatternDensity').textContent = density.value;
    syncPrint();
  }
  style.onchange = () => { FaceState.patternStyle = style.value; updatePrintControls(); refreshExpressionThumbs(); };
  color.oninput = () => { FaceState.patternColor = color.value; updatePrintControls(); };
  amount.oninput = () => { FaceState.patternAlpha = amount.valueAsNumber / 100; updatePrintControls(); };
  density.oninput = () => { FaceState.patternScale = density.valueAsNumber; updatePrintControls(); };
  document.getElementById('resetJellyPrint').onclick = () => {
    Object.assign(FaceState, printDefaults);
    updatePrintControls();
    refreshExpressionThumbs();
  };
  expressionGridEl = document.getElementById('expressionGrid');
  eyeStyleSelect = document.getElementById('eyeStyleSelect');
  mouthStyleSelect = document.getElementById('mouthStyleSelect');
  browStyleSelect = document.getElementById('browStyleSelect');
  faceStatusEl = document.getElementById('faceUploadStatus');

  fillStyleSelect(eyeStyleSelect, EYE_STYLES, 'expr_auto_eye');
  fillStyleSelect(mouthStyleSelect, MOUTH_STYLES, 'expr_auto_mouth');
  fillStyleSelect(browStyleSelect, BROW_STYLES, 'expr_auto_brow');
  initGlassesAndEffectUI();
  initAccDrawer();
  faceStyleSelectsSync();
  buildExpressionGrid();
  faceUIReady = true;

  if (eyeStyleSelect) eyeStyleSelect.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.eyeStyle = e.target.value || null;
    applyFaceChange({ blink: 0 });
  });
  if (mouthStyleSelect) mouthStyleSelect.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.mouthStyle = e.target.value || null;
    applyFaceChange({ blink: 0 });
  });
  if (browStyleSelect) browStyleSelect.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.browStyle = e.target.value || null;
    applyFaceChange({ blink: 0 });
  });

  const randomBtn = document.getElementById('randomExpressionBtn');
  if (randomBtn) randomBtn.addEventListener('click', () => {
    ensureGeneratedFace();
    const p = EXPRESSION_PRESETS[Math.floor(Math.random() * EXPRESSION_PRESETS.length)];
    selectFacePreset(p);
    FaceState.eyeStyle = null;
    FaceState.mouthStyle = null;
    FaceState.browStyle = null;
    FaceState.fxFollow = true;
    faceStyleSelectsSync();
    markActivePreset();
    syncEffectGrid();
    applyFaceChange({ blink: 0 });
  });

  const randomMixBtn = document.getElementById('randomExpressionMixBtn');
  if (randomMixBtn) randomMixBtn.addEventListener('click', () => {
    ensureGeneratedFace();
    const pickId = (arr) => arr[Math.floor(Math.random() * arr.length)].id;
    const p = EXPRESSION_PRESETS[Math.floor(Math.random() * EXPRESSION_PRESETS.length)];
    selectFacePreset(p);
    FaceState.eyeStyle = pickId(EYE_STYLES);
    FaceState.mouthStyle = pickId(MOUTH_STYLES);
    FaceState.browStyle = pickId(BROW_STYLES);
    FaceState.blushStyle = pickId(BLUSH_STYLES);
    FaceState.lashStyle = pickId(LASH_STYLES);
    FaceState.blushSize = 0.5 + Math.random() * 1.5;
    // 随机 0~2 个特效，沿用预设布局自动避开重叠
    const fxAll = EXTRA_STYLES.map(ex => ex.id);
    for (let i = fxAll.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fxAll[i], fxAll[j]] = [fxAll[j], fxAll[i]];
    }
    const pickedFx = fxAll.slice(0, Math.floor(Math.random() * 3));
    FaceState.fxFollow = false;
    FaceState.fxInstances = presetFxLayout(pickedFx, 'R').map(it => createInstance('fx', it.sid, {
      x: it.x, y: it.y, scale: it.scale, rot: it.rot, centered: true,
    }));
    selectedUid.fx = FaceState.fxInstances[0]?.uid || null;
    // 同步下拉框和滑块
    faceStyleSelectsSync();
    const bs = document.getElementById('blushStyleSelect');
    if (bs) bs.value = FaceState.blushStyle;
    const ls = document.getElementById('lashStyleSelect');
    if (ls) ls.value = FaceState.lashStyle;
    const bz = document.getElementById('sliderBlushSize');
    if (bz) {
      const v = Math.round(FaceState.blushSize * 100);
      bz.value = String(v);
      const bl = document.getElementById('valBlushSize');
      if (bl) bl.innerText = String(v);
    }
    if (pickedFx.includes('notes')) maybeHumWithNotes();
    markActivePreset();
    syncEffectGrid();
    applyFaceChange({ blink: 0 });
    refreshExpressionThumbs();
    if (document.getElementById('accDrawer')?.classList.contains('open')) renderAccDrawer();
  });

  const randomFxBtn = document.getElementById('randomFxBtn');
  if (randomFxBtn) randomFxBtn.addEventListener('click', () => {
    ensureGeneratedFace();
    const all = EXTRA_STYLES.map(ex => ex.id);
    const pool = all.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const count = 1 + Math.floor(Math.random() * 2);
    const picked = pool.slice(0, Math.min(count, pool.length));
    FaceState.fxFollow = false;
    const layout = presetFxLayout(picked, 'R');
    FaceState.fxInstances = layout.map(it => createInstance('fx', it.sid, {
      x: it.x, y: it.y, scale: it.scale, rot: it.rot, centered: true,
    }));
    selectedUid.fx = FaceState.fxInstances[0]?.uid || null;
    if (picked.includes('notes')) maybeHumWithNotes();
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
    syncEffectGrid();
    if (document.getElementById('accDrawer')?.classList.contains('open')) renderAccDrawer();
  });

  const randomAccBtn = document.getElementById('randomAccBtn');
  if (randomAccBtn) randomAccBtn.addEventListener('click', () => {
    ensureGeneratedFace();
    const rand = (a, b) => a + Math.random() * (b - a);
    const side = () => (Math.random() < 0.5 ? -1 : 1);
    const zones = [
      { zone: 'top', ids: ['bow', 'sprout', 'ribbon', 'cloud'], x: () => rand(-3, 3), y: () => rand(-19, -14), s: [0.9, 1.1], r: [-10, 10] },
      { zone: 'topSide', ids: ['flower', 'cherry', 'bell'], x: () => side() * rand(11, 16), y: () => rand(-18, -12), s: [0.85, 1.05], r: [-20, 20] },
      { zone: 'temple', ids: ['star'], x: () => side() * rand(14, 18), y: () => rand(-10, -5), s: [0.65, 0.85], r: [-20, 20] },
      { zone: 'eye', ids: ['drop', 'eyepatch'], x: () => side() * rand(16, 22), y: () => rand(-1, 4), s: [0.85, 1.05], r: [-8, 8] },
      { zone: 'cheek', ids: ['bandaid', 'gauze', 'medpatch'], x: () => side() * rand(20, 25), y: () => rand(8, 13), s: [0.85, 1.1], r: [-30, 30] },
    ];
    for (let i = zones.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [zones[i], zones[j]] = [zones[j], zones[i]];
    }
    const count = 1 + Math.floor(Math.random() * 2);
    const chosen = zones.slice(0, Math.min(count, zones.length));
    FaceState.accInstances = chosen.map(z => {
      const sid = z.ids[Math.floor(Math.random() * z.ids.length)];
      return createInstance('acc', sid, {
        x: z.x(), y: z.y(),
        scale: rand(z.s[0], z.s[1]),
        rot: rand(z.r[0], z.r[1]) * Math.PI / 180,
      });
    });
    selectedUid.acc = FaceState.accInstances[0]?.uid || null;
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
    buildAccessoryGrid();
    if (document.getElementById('accDrawer')?.classList.contains('open')) renderAccDrawer();
  });

  const bindFaceColor = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', (e) => {
      ensureGeneratedFace();
      FaceState[key] = e.target.value;
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
      refreshFaceUI();
    });
  };
  bindFaceColor('colorFaceLine', 'lineColor');
  bindFaceColor('colorFaceEye', 'eyeColor');
  bindFaceColor('colorFaceHighlight', 'highlightColor');
  bindFaceColor('colorFaceTongue', 'tongueColor');
  bindFaceColor('colorFaceHeteroR', 'heteroRight');

  document.getElementById('randomEyeColor').onclick = () => {
    ensureGeneratedFace();
    const hue = Math.random() * 360;
    const saturation = 48 + Math.random() * 30;
    const lightness = 29 + Math.random() * 17;
    FaceState.eyeColor = hslHex(hue, saturation, lightness);
    if (FaceState.heteroOn) {
      // Separate hues by at least 90 degrees but match their brightness.
      FaceState.heteroRight = hslHex(hue + 90 + Math.random() * 180,
        saturation + Math.random() * 10 - 5, lightness + Math.random() * 8 - 4);
    } else if ((FaceState.eyeStyle || getFacePreset().eyes) === 'hetero') {
      // This preset explicitly paints the second colour even with the switch off.
      FaceState.heteroRight = FaceState.eyeColor;
    }
    document.getElementById('colorFaceEye').value = FaceState.eyeColor;
    document.getElementById('colorFaceHeteroR').value = FaceState.heteroRight;
    redrawFace({ blink: FaceState.blinkValue, settle: false });
    refreshExpressionThumbs();
    refreshFaceUI();
  };
  const heteroToggle = document.getElementById('toggleHetero');
  if (heteroToggle) heteroToggle.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.heteroOn = e.target.checked;
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
  });
  bindFaceColor('colorFaceMouth', 'mouthColor');
  bindFaceColor('colorFaceBlush', 'blushColor');
  bindFaceColor('colorFaceGlasses', 'glassesColor');
  bindFaceColor('colorFaceTear', 'tearColor');
  bindFaceColor('colorFaceAnger', 'angerColor');

  const followToggle = document.getElementById('toggleFollowEyes');
  const pupilRow = document.getElementById('pupilScaleRow');
  const pupilSlider = document.getElementById('sliderPupilScale');
  const pupilValue = document.getElementById('valPupilScale');
  followToggle.checked = FaceState.followEyes;
  pupilRow.style.display = FaceState.followEyes ? '' : 'none';
  pupilSlider.value = Math.round(FaceState.pupilScale * 100);
  pupilValue.textContent = pupilSlider.value + '%';
  pupilSlider.addEventListener('input', () => {
    FaceState.pupilScale = pupilSlider.valueAsNumber / 100;
    pupilValue.textContent = pupilSlider.value + '%';
    redrawFace({ blink: FaceState.blinkValue, gazeOnly: true });
  });
  pupilSlider.addEventListener('change', () => refreshExpressionThumbs());
  followToggle.addEventListener('change', () => {
    ensureGeneratedFace();
    FaceState.followEyes = followToggle.checked;
    pupilRow.style.display = FaceState.followEyes ? '' : 'none';
    gaze.x = gaze.y = 0;
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
    refreshFaceUI();
  });

  const hlToggle = document.getElementById('toggleHighlight');
  if (hlToggle) hlToggle.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.highlightOn = e.target.checked;
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
    refreshFaceUI();
  });

  const wideRingToggle = document.getElementById('toggleWideRing');
  if (wideRingToggle) {
    wideRingToggle.checked = Boolean(FaceState.wideRing);
    wideRingToggle.addEventListener('change', (e) => {
      ensureGeneratedFace();
      FaceState.wideRing = e.target.checked;
      redrawFace({ blink: FaceState.blinkValue });
      refreshExpressionThumbs();
    });
  }

  const hlSlider = document.getElementById('sliderHighlightScale');
  if (hlSlider) hlSlider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    const label = document.getElementById('valHighlightScale');
    if (label) label.innerText = val;
    ensureGeneratedFace();
    FaceState.highlightScale = val / 100;
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
  });

  const glassesStyleSelect = document.getElementById('glassesStyleSelect');
  if (glassesStyleSelect) glassesStyleSelect.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.glassesStyle = e.target.value || null;
    FaceState.glasses = Boolean(FaceState.glassesStyle);
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
    refreshFaceUI();
  });

  const blushStyleSelect = document.getElementById('blushStyleSelect');
  if (blushStyleSelect) {
    blushStyleSelect.innerHTML = '';
    BLUSH_STYLES.forEach(b => {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = localized(b.names, currentLang);
      blushStyleSelect.appendChild(opt);
    });
    blushStyleSelect.value = FaceState.blushStyle || 'soft';
  }

  const hlStyleEl = document.getElementById('highlightStyleSelect');
  if (hlStyleEl) hlStyleEl.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.highlightStyle = e.target.value || 'eight';
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
  });

  const pokePresetSelect = document.getElementById('pokePresetSelect');
  if (pokePresetSelect) pokePresetSelect.addEventListener('change', (e) => {
    FaceState.pokePresetId = e.target.value || 'surprised';
  });

  const fallPresetSelect = document.getElementById('fallPresetSelect');
  if (fallPresetSelect) fallPresetSelect.addEventListener('change', (e) => {
    FaceState.fallPresetId = e.target.value || 'dumbfounded';
  });

  const fallReactToggle = document.getElementById('toggleFallReact');
  if (fallReactToggle) fallReactToggle.addEventListener('change', (e) => {
    FaceState.fallReact = e.target.checked;
    // 关掉时如果正好在一次坠落反应里，立刻恢复本来的脸
    if (!e.target.checked && FaceState.reactKind === 'fall') {
      FaceState.reactTimer = 0;
      redrawFace({ blink: 0 });
    }
  });

  const blushStyleSelectEl = document.getElementById('blushStyleSelect');
  if (blushStyleSelectEl) blushStyleSelectEl.addEventListener('change', (e) => {
    ensureGeneratedFace();
    FaceState.blushStyle = e.target.value || 'soft';
    redrawFace({ blink: FaceState.blinkValue });
    refreshExpressionThumbs();
  });

  const blushSlider = document.getElementById('sliderBlushScale');
  if (blushSlider) {
    blushSlider.addEventListener('input', (e) => {
      const val = parseInt(e.target.value);
      document.getElementById('valBlushScale').innerText = val;
      ensureGeneratedFace();
      FaceState.blushScale = val / 100;
      applyFaceChange({ blink: FaceState.blinkValue });
    });
  }

  const autoBlinkToggle = document.getElementById('toggleAutoBlink');
  if (autoBlinkToggle) autoBlinkToggle.addEventListener('change', (e) => {
    FaceState.autoBlink = e.target.checked;
    if (!e.target.checked) {
      FaceState.blinkTimer = -1;
      FaceState.blinkValue = 0;
      redrawFace({ blink: 0 });
    }
  });

  // 卖萌小动作：默认关；打开后由主循环定时发一次很轻的接触脉冲
  const cuteMotionToggle = document.getElementById('toggleCuteMotion');
  if (cuteMotionToggle) {
    cuteMotionToggle.checked = Config.cuteMotion === true;
    cuteMotionToggle.addEventListener('change', (e) => {
      Config.cuteMotion = e.target.checked;
      if (e.target.checked) cuteMotionTimer = 1.2;
    });
  }
  const cuteStyleSelect = document.getElementById('cuteMotionStyleSelect');
  if (cuteStyleSelect) {
    cuteStyleSelect.value = Config.cuteMotionStyle || 'auto';
    cuteStyleSelect.addEventListener('change', (e) => {
      Config.cuteMotionStyle = e.target.value || 'auto';
    });
  }
  const cuteAmpSlider = document.getElementById('sliderCuteAmp');
  if (cuteAmpSlider) {
    const val = document.getElementById('valCuteAmp');
    const sync = () => {
      Config.cuteMotionAmp = Math.max(0.4, Math.min(1.6, parseFloat(cuteAmpSlider.value) || 1));
      if (val) val.textContent = String(Math.round(Config.cuteMotionAmp * 100));
    };
    cuteAmpSlider.value = String(Config.cuteMotionAmp);
    sync();
    cuteAmpSlider.addEventListener('input', sync);
  }
  const cuteFreqSlider = document.getElementById('sliderCuteFreq');
  if (cuteFreqSlider) {
    const val = document.getElementById('valCuteFreq');
    const sync = () => {
      Config.cuteMotionFreq = Math.max(0.5, Math.min(2, parseFloat(cuteFreqSlider.value) || 1));
      if (val) val.textContent = String(Math.round(Config.cuteMotionFreq * 100));
    };
    cuteFreqSlider.value = String(Config.cuteMotionFreq);
    sync();
    cuteFreqSlider.addEventListener('input', sync);
  }
  // 卖萌小动作 · 表情切换
  const cuteExprSelect = document.getElementById('cuteMotionExprSelect');
  if (cuteExprSelect) {
    cuteExprSelect.addEventListener('change', (e) => {
      Config.cuteMotionExpr = e.target.value || 'off';
      // 切换模式时把正在展示的临时表情收掉，避免旧模式的表情残留
      if (FaceState.cuteReactTimer > 0) {
        FaceState.cuteReactTimer = 0;
        FaceState.cuteReactFree = null;
        redrawFace({ blink: 0, settle: false });
      }
      refreshCuteMotionUI();
    });
  }
  const cuteExprHoldSlider = document.getElementById('sliderCuteExprHold');
  if (cuteExprHoldSlider) {
    const val = document.getElementById('valCuteExprHold');
    const sync = () => {
      Config.cuteMotionExprHold = Math.max(0.3, Math.min(5, parseFloat(cuteExprHoldSlider.value) || 1.5));
      if (val) val.textContent = `${Config.cuteMotionExprHold.toFixed(1)}s`;
    };
    cuteExprHoldSlider.value = String(Config.cuteMotionExprHold);
    sync();
    cuteExprHoldSlider.addEventListener('input', sync);
  }
  // 卖萌小动作 · 音效
  const cuteSfxSelect = document.getElementById('cuteMotionSfxSelect');
  if (cuteSfxSelect) {
    cuteSfxSelect.addEventListener('change', (e) => {
      Config.cuteMotionSfx = e.target.value || 'auto';
      applySfxSettings();
      // 选择时试听一下（用户手势正好解锁音频）
      if (Config.cuteMotionSfx !== 'off' && Config.cuteMotionSfx !== 'auto' && Config.cuteMotionSfx !== 'random') {
        puddingAudio.ensure();
        puddingAudio.playCuteSfx(Config.cuteMotionSfx, 0.75);
      }
    });
  }
  const cuteSfxVolSlider = document.getElementById('sliderCuteSfxVol');
  if (cuteSfxVolSlider) {
    const val = document.getElementById('valCuteSfxVol');
    const sync = () => {
      Config.cuteMotionSfxVol = Math.max(0, Math.min(1, (parseInt(cuteSfxVolSlider.value, 10) || 0) / 100));
      if (val) val.textContent = String(Math.round(Config.cuteMotionSfxVol * 100));
      applySfxSettings();
    };
    cuteSfxVolSlider.value = String(Math.round((Config.cuteMotionSfxVol == null ? 0.7 : Config.cuteMotionSfxVol) * 100));
    if (val) val.textContent = cuteSfxVolSlider.value;
    cuteSfxVolSlider.addEventListener('input', sync);
  }
  refreshCuteMotionUI();

  const pokeReactToggle = document.getElementById('togglePokeReact');
  if (pokeReactToggle) pokeReactToggle.addEventListener('change', (e) => {
    FaceState.pokeReact = e.target.checked;
    if (!e.target.checked && FaceState.reactKind === 'poke') {
      FaceState.reactTimer = 0;
      redrawFace({ blink: 0 });
    }
  });

  // 被揪起来（拎离盘子）时的表情：开关 + 预设
  const grabReactToggle = document.getElementById('toggleGrabReact');
  if (grabReactToggle) grabReactToggle.addEventListener('change', (e) => {
    FaceState.grabReact = e.target.checked;
    if (!e.target.checked && FaceState.reactKind === 'grab') {
      FaceState.reactTimer = 0;
      redrawFace({ blink: 0 });
    }
  });

  const grabPresetSelectEl = document.getElementById('grabPresetSelect');
  if (grabPresetSelectEl) grabPresetSelectEl.addEventListener('change', (e) => {
    FaceState.grabPresetId = e.target.value;
  });

  const pokeHoldSlider = document.getElementById('sliderPokeHold');
  if (pokeHoldSlider) {
    pokeHoldSlider.addEventListener('input', (e) => {
      // 滑块 10..300 → 0.1..3.0 秒
      FaceState.pokeHold = Math.max(0.1, Math.min(3.0, parseInt(e.target.value, 10) / 100));
      const lb = document.getElementById('valPokeHold');
      if (lb) lb.innerText = FaceState.pokeHold.toFixed(2);
    });
  }

  const resetBtn = document.getElementById('faceResetBtn');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    restoreGeneratedFace();
    refreshFaceUI();
  });

  const faceUpload = document.getElementById('faceUpload');
  if (faceUpload) faceUpload.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      applyUploadedImage(img);
      refreshFaceUI();
      faceUpload.value = '';
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      alert(t('face_status_none'));
      faceUpload.value = '';
    };
    img.src = url;
  });
}

document.getElementById('langSelect').addEventListener('change', (e) => {
  updateLanguage(e.target.value);
});

// ==========================================
// 场景道具面板：左侧点一下加入 / 列表中删除 / 选中缩放 / 参与软体碰撞
// ==========================================
let selectedPropId = null;

// 道具管理器：自己受重力，会滚，会和盘子 / 彼此 / 果冻软体碰撞
const sceneProps = new PropsScene({
  scene,
  getBody: () => currentBody,
  Config,
  // 果冻表面高度（世界坐标）：道具的「不许掉穿」底线用它兜住。
  // 按当前果冻真实轮廓（physProfile，与渲染出来的是同一条车削曲线）算，
  // 任何物理拓扑、任何下落速度都不会从圆顶上穿过去。
  getBodySurfaceY: (wx, wz) => {
    const body = currentBody;
    if (!body || !body.physProfile) return -Infinity;
    const prof = body.physProfile;
    const samples = prof.samples;
    if (!samples || !samples.length) return -Infinity;
    const g = body.group;
    const sx = Math.abs(g.scale.x) || 1;
    const sy = Math.abs(g.scale.y) || 1;
    const lx = (wx - g.position.x) / sx;
    const lz = (wz - g.position.z) / sx;
    const r = Math.hypot(lx, lz);
    // 轮廓表是「按半径的竖直剖面」：取半径 ≥ r 的最高点，就是该处表面的高度
    let bestY = -Infinity;
    for (let k = 0; k < samples.length; k++) {
      const smp = samples[k];
      if (smp.r >= r && smp.y > bestY) bestY = smp.y;
    }
    if (!(bestY > -Infinity)) return -Infinity;
    const y = g.position.y + bestY * sy;
    // 果冻整体被压扁/拉长时，底面以下不算表面
    return y;
  },
  getPlate: () => ({
    y: plate ? plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2 : 0,
    radius: plate ? PLATE_RADIUS * plate.scale.x : PLATE_RADIUS,
  }),
  // 道具站在真正的地板上（不是盘子顶面）
  getFloorY: () => ROOM.floorY,
  getBounds: () => ROOM_BOUNDS,
  // 房间家具已经是静态球体碰撞；装饰关掉时返回空数组，道具就能自由穿过那片空位。
  getDecor: () => (room.group.visible && roomDecor.group.visible ? roomDecor.obstacles : []),
  // 道具落地音：**不再借用果冻的拍打声**。
  // 果冻拍打声是软体被拍出来的（带体腔共鸣），道具掉在地上是硬物轻碰，
  // 两者混用听起来就是「道具在地上啪一下，像果冻被拍」。
  // 另外加节流：同一个道具短时间内只响一次，避免滚动时每帧触发、无限刷。
  onImpact: (prop, impact) => {
    if (impact < 1.2) return;                       // 阈值抬高，轻碰不响
    const now = performance.now();
    const last = prop.__lastSfxAt || 0;
    if (now - last < 260) return;                   // 同一道具 260ms 内只响一次
    prop.__lastSfxAt = now;
    puddingAudio.ensure();
    const v = Math.min(0.55, 0.12 + impact * 0.12);
    // 只播「道具落地」这一种音（硬物轻碰），绝不借用果冻的拍打声
    if (typeof puddingAudio.playPropLand === 'function') puddingAudio.playPropLand(v);
  },
});

/** 道具列表（左侧「场景中的道具」，点 × 删除） */
function refreshPropList() {
  const host = document.getElementById('propList');
  if (!host) return;
  host.innerHTML = '';
  if (!sceneProps.list.length) {
    const empty = document.createElement('span');
    empty.className = 'drawer-empty';
    empty.textContent = t('props_empty');
    host.appendChild(empty);
    return;
  }
  sceneProps.list.forEach(inst => {
    const st = propStyle(inst.kind);
    const chip = document.createElement('span');
    chip.className = 'prop-item' + (selectedPropId === inst.id ? ' active' : '');
    chip.title = localized(st.names, currentLang) + ' · ' + inst.id;
    const dot = document.createElement('i');
    dot.className = 'prop-dot';
    dot.style.background = st.color;
    const label = document.createElement('span');
    label.textContent = inst.id + ' ' + localized(st.names, currentLang);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'prop-del';
    del.innerHTML = '×';
    del.title = t('props_delete');
    del.addEventListener('click', (ev) => {
      ev.stopPropagation();
      sceneProps.remove(inst.id);
      if (selectedPropId === inst.id) selectedPropId = null;
      refreshPropList();
      refreshPropGrid();
    });
    chip.addEventListener('click', () => {
      selectedPropId = inst.id;
      refreshPropList();
    });
    chip.append(dot, label, del);
    host.appendChild(chip);
  });
}

/** 道具目录（左侧「点一下加入场景」，已有数量标在名字后面） */
function refreshPropGrid() {
  const host = document.getElementById('propGrid');
  if (!host) return;
  host.innerHTML = '';
  PROP_STYLES.forEach(st => {
    const n = sceneProps.list.filter(p => p.kind === st.id).length;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'expr-chip expr-chip-mini' + (n > 0 ? ' active' : '');
    chip.title = localized(st.names, currentLang);
    chip.dataset.prop = st.id;
    const label = document.createElement('span');
    label.textContent = localized(st.names, currentLang) + (n > 0 ? ` ×${n}` : '');
    chip.append(label);
    chip.addEventListener('click', () => {
      const inst = sceneProps.add(st.id, { scale: Config.propScale });
      selectedPropId = inst.id;
      refreshPropGrid();
      refreshPropList();
      puddingAudio.ensure();
      puddingAudio.playGrab(0.35);
    });
    host.appendChild(chip);
  });
}

function initPropsUI() {
  refreshPropGrid();
  refreshPropList();

  const clearBtn = document.getElementById('propClearBtn');
  if (clearBtn) clearBtn.addEventListener('click', () => {
    sceneProps.clear();
    selectedPropId = null;
    refreshPropGrid();
    refreshPropList();
  });

  const scaleEl = document.getElementById('sliderPropScale');
  if (scaleEl) {
    const valEl = document.getElementById('valPropScale');
    if (valEl) valEl.innerText = Math.round((Config.propScale || 1) * 100);
    scaleEl.value = Math.round((Config.propScale || 1) * 100);
    scaleEl.addEventListener('input', () => {
      const v = parseInt(scaleEl.value, 10);
      if (valEl) valEl.innerText = v;
      Config.propScale = v / 100;
      // 已经加进去的道具一起缩放（选中那个优先，否则全部）
      const targets = selectedPropId
        ? sceneProps.list.filter(p => p.id === selectedPropId)
        : sceneProps.list;
      targets.forEach(p => sceneProps.setScale(p.id, Config.propScale));
    });
  }

  const collideEl = document.getElementById('togglePropCollide');
  if (collideEl) {
    collideEl.checked = Config.propCollide !== false;
    collideEl.addEventListener('change', (e) => {
      Config.propCollide = e.target.checked;
    });
  }
}

// ==========================================
// 房间灯光面板：开关 / 亮度 / X Y Z（三轴双向，负坐标也允许）
// ==========================================
function initLightUI() {
  const toggle = document.getElementById('toggleRoomLight');
  if (toggle) {
    toggle.checked = LIGHT_STATE.on !== false;
    toggle.addEventListener('change', (e) => {
      LIGHT_STATE.on = e.target.checked;
      applyRoomLight();
    });
  }

  const bindAxis = (id, valId, key, decimals = 1) => {
    const el = document.getElementById(id);
    if (!el) return;
    const lab = document.getElementById(valId);
    const sync = () => {
      const v = Number(el.value) / 10;
      LIGHT_STATE[key] = v;
      if (lab) lab.innerText = v.toFixed(decimals);
      applyRoomLight();
    };
    el.value = Math.round((LIGHT_STATE[key] || 0) * 10);
    if (lab) lab.innerText = (LIGHT_STATE[key] || 0).toFixed(decimals);
    el.addEventListener('input', sync);
  };
  // X / Z 允许 ±12；Y 允许 -2 ~ +12（灯可以吊到地板以下，也允许提得很高）
  bindAxis('sliderLightX', 'valLightX', 'x');
  bindAxis('sliderLightY', 'valLightY', 'y');
  bindAxis('sliderLightZ', 'valLightZ', 'z');

  const resetBtn = document.getElementById('resetLightBtn');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    LIGHT_STATE.x = 0;
    LIGHT_STATE.y = 7.4;
    LIGHT_STATE.z = 1.4;
    const setAxis = (id, valId, v) => {
      const el = document.getElementById(id);
      const lab = document.getElementById(valId);
      if (el) el.value = String(Math.round(v * 10));
      if (lab) lab.innerText = v.toFixed(1);
    };
    setAxis('sliderLightX', 'valLightX', LIGHT_STATE.x);
    setAxis('sliderLightY', 'valLightY', LIGHT_STATE.y);
    setAxis('sliderLightZ', 'valLightZ', LIGHT_STATE.z);
    applyRoomLight();
  });

  const inten = document.getElementById('sliderLightIntensity');
  if (inten) {
    const lab = document.getElementById('valLightIntensity');
    inten.value = Math.round(LIGHT_STATE.intensity);
    if (lab) lab.innerText = String(Math.round(LIGHT_STATE.intensity));
    inten.addEventListener('input', () => {
      LIGHT_STATE.intensity = Number(inten.value);
      if (lab) lab.innerText = String(Math.round(LIGHT_STATE.intensity));
      applyRoomLight();
    });
  }

  // 色温：2200K（烛光暖橙）→ 6500K（冷白）。
  // 注意它改的是「灯光颜色」而不是贴图；房间的贴图压暗系数不变。
  const tempEl = document.getElementById('sliderLightTemperature');
  if (tempEl) {
    const lab = document.getElementById('valLightTemperature');
    const paint = () => {
      if (lab) lab.innerText = `${Math.round(LIGHT_STATE.temperature)} K`;
    };
    tempEl.value = Math.round(LIGHT_STATE.temperature || 3800);
    paint();
    tempEl.addEventListener('input', () => {
      LIGHT_STATE.temperature = Number(tempEl.value) || 3800;
      paint();
      applyRoomLight();
    });
  }

  // 房间装饰开关：关掉后把装饰从软体障碍里摘掉（果冻就不再被挡住）
  const decorToggle = document.getElementById('toggleRoomDecor');
  if (decorToggle) {
    decorToggle.checked = true;
    roomDecor.setVisible(true);
    decorToggle.addEventListener('change', () => {
      const on = decorToggle.checked;
      roomDecor.setVisible(on);
      BodyEnv.decorObstacles = on ? roomDecor.obstacles : [];
    });
  }

  applyRoomLight();
}

// ==========================================
// 窗外场景：预设下拉 + 气候开关 + 浓度
//   · 预设 = 天空配色 + 天象（星星/月亮/极光/雾/闪电）+ 近景甜点世界染色
//   · 天气粒子在 scene.weather.js 里，换天气不用重建几何
// ==========================================
function applyWindowIllumination() {
  const id = WINDOW_SCENE_STATE.presetId;
  const night = id === 'moonMochi' || id === 'auroraPudding';
  // 灯光不跟着房间显隐走：隐藏房间只是去掉背景，果冻受光保持不变；
  // 关闭光影（绿幕模式）时才把窗光整组关掉。
  windowLighting.apply(id, { roomVisible: !Config.flatLight });
  roomHemi.groundColor.set(night ? '#4e526b' : '#b5a2a8');
}

/** 绿幕 / 纯色素材模式：关掉方向光、点光与阴影，只用均匀环境光照亮果冻 */
function applyFlatLightMode() {
  const flat = Config.flatLight === true;
  renderer.shadowMap.enabled = !flat;
  windowLighting.light.castShadow = !flat;
  renderer.shadowMap.needsUpdate = true;
  scene.traverse((o) => {
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) if (m) m.needsUpdate = true;
  });
  applyWindowIllumination();
}

/** 窗帘不是只有一块布：拉上时窗光、室内反照和天光一起退，房间才会真的暗下来 */
function applyCurtainCoverLight(cover) {
  const c = Math.max(0, Math.min(1, cover));
  windowLighting.setCurtainCover(c);
  ambientLight.intensity = WINDOW_AMBIENT_BASE.ambient * (1 - 0.10 * c);
  roomHemi.intensity = WINDOW_AMBIENT_BASE.hemi * (1 - 0.12 * c);
}

function applyWindowScene(id) {
  const preset = findScenePreset(id);
  WINDOW_SCENE_STATE.presetId = preset.id;
  const night = preset.id === 'moonMochi' || preset.id === 'auroraPudding';
  const dim = preset.id === 'rainTruffle';
  applyWindowIllumination();
  room.setWindowScene(preset, {
    weatherOn: WINDOW_SCENE_STATE.weatherOn,
    intensity: WINDOW_SCENE_STATE.intensity,
    // 玻璃反射：白天偏冷、看得到天光；夜里房间灯是主光，倒影更暖更清楚。
    glassReflection: night ? 0.27 : dim ? 0.20 : 0.14,
    glassTint: (night ? roomLampLight.color : windowLighting.light.color).getHex(),
  });
  const sel = document.getElementById('windowPresetSelect');
  if (sel && sel.value !== preset.id) sel.value = preset.id;
}

function initWindowSceneUI() {
  const sel = document.getElementById('windowPresetSelect');
  if (sel) {
    sel.value = WINDOW_SCENE_STATE.presetId;
    sel.addEventListener('change', () => applyWindowScene(sel.value));
  }

  const toggle = document.getElementById('toggleWindowWeather');
  if (toggle) {
    toggle.checked = WINDOW_SCENE_STATE.weatherOn;
    toggle.addEventListener('change', () => {
      WINDOW_SCENE_STATE.weatherOn = toggle.checked;
      applyWindowScene(WINDOW_SCENE_STATE.presetId);
    });
  }

  const slider = document.getElementById('sliderWindowWeather');
  if (slider) {
    const lab = document.getElementById('valWindowWeather');
    slider.value = Math.round(WINDOW_SCENE_STATE.intensity * 100);
    if (lab) lab.innerText = slider.value;
    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      WINDOW_SCENE_STATE.intensity = v / 100;
      if (lab) lab.innerText = String(v);
      // 只改浓度：不重画天空，滑杆拖动才跟手
      room.setWindowWeatherIntensity(WINDOW_SCENE_STATE.intensity);
    });
  }

  // 窗帘开关：勾上 = 拉上（合拢），取消 = 拉开。动画在 curtains.update 里做。
  const curtainToggle = document.getElementById('toggleCurtains');
  if (curtainToggle) {
    curtainToggle.checked = false;
    curtainToggle.addEventListener('change', () => {
      curtains.setClosed(curtainToggle.checked);
      puddingAudio.playCurtain(curtainToggle.checked);
    });
  }

  applyWindowScene(WINDOW_SCENE_STATE.presetId);
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane();
const dragOffset = new THREE.Vector3();
let isDragging = false;

function updateRangeIndicator() {
  // 指示环默认关（Config.showPokeRange）：关了就直接不画，也不做那一次射线检测——
  // 每帧对着果冻 raycast 一遍是白花的开销。
  if (!Config.showPokeRange || isDragging || !currentBody) {
    rangeRingGroup.visible = false;
    return;
  }
  const allMeshes = [];
  currentBody.physicsData.forEach(d => {
    if (!d.mesh.material.map) allMeshes.push(d.mesh);
  });
  
  const intersects = raycaster.intersectObjects(allMeshes, false);
  if (intersects.length === 0) { rangeRingGroup.visible = false; return; }

  const hit = intersects[0];
  if (hit.face) {
    _ringNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
    _ringQuat.setFromUnitVectors(_zAxis, _ringNormal);
    rangeRingGroup.quaternion.copy(_ringQuat);
  } else {
    _ringNormal.set(0, 1, 0);
  }
  const localRadius = (Config.effectRadius / 100) * 8.0;
  const worldRadius = localRadius * currentBody.group.scale.x;

  rangeRingGroup.position.copy(hit.point).addScaledVector(_ringNormal, 0.03 * currentBody.group.scale.x);
  rangeRingGroup.scale.setScalar(worldRadius);
  rangeRingGroup.visible = true;
}

/**
 * 当前真正画在脸上的眼 / 嘴 / 眉（含戳击反应、入场、卖萌动作的临时覆盖）。
 * 台词、语音、颜文字都按这一套「实际五官」来选，而不是只看预设 id。
 */
function effectiveFaceStylesNow() {
  const preset = getFacePreset() || {};
  let eye = FaceState.eyeStyle || preset.eyes || '';
  let mouth = FaceState.mouthStyle || preset.mouth || '';
  let brow = FaceState.browStyle || preset.brows || preset.brow || '';
  if (FaceState.reactTimer > 0) {
    const rp = getPreset(reactPresetId());
    eye = rp.eyes || ''; mouth = rp.mouth || ''; brow = rp.brows || rp.brow || '';
  } else if (entranceFace) {
    const ep = getPreset(entranceFace.preset);
    eye = ep.eyes || ''; mouth = ep.mouth || ''; brow = ep.brows || ep.brow || '';
  } else if (FaceState.cuteReactTimer > 0 && FaceState.source === 'generated') {
    if (FaceState.cuteReactFree) {
      const f = FaceState.cuteReactFree;
      eye = f.eye || eye; mouth = f.mouth || mouth; brow = f.brow || brow;
    } else {
      const cp = getPreset(FaceState.cuteReactPresetId);
      eye = cp.eyes || ''; mouth = cp.mouth || ''; brow = cp.brows || cp.brow || '';
    }
  } else if (windowFaceReaction) {
    const wp = getPreset(windowFaceReaction.preset);
    eye = wp.eyes || ''; mouth = wp.mouth || ''; brow = wp.brows || '';
  }
  return { eye, mouth, brow };
}

/** 眼 / 嘴 / 眉各自的情绪打分表（多标签累加，避免只看单个 id 猜错） */
const FACE_MOOD_TABLES = {
  eye: {
    soft: { basic: 2, happy: 1 }, sparkle: { happy: 2, love: 1 }, bubble: { happy: 2 },
    swirl: { fun: 2, shock: 1 }, star: { happy: 2 }, heart: { love: 3 }, hetero: { love: 2 },
    x: { fun: 2 }, chevron: { angry: 3 }, squeeze: { fun: 2 }, wide: { shock: 2 },
    wideAngry: { angry: 2, shock: 1 }, wideSad: { sad: 2, shock: 1 }, wideCry: { sad: 3, shock: 1 },
    half: { basic: 1, love: 1 }, droopy: { sad: 2 }, teary: { sad: 2, love: 1 },
    dot: { basic: 2 }, up: { basic: 2 }, side: { fun: 1, basic: 1 }, arc: { happy: 2 },
    arcStar: { happy: 3 }, cryArc: { sad: 3 }, sleepArc: { basic: 2 }, wink: { fun: 3 },
    blade: { fun: 2, angry: 1 }, sadInk: { sad: 2 }, ring: { shock: 2 }, flat: { basic: 2 },
    slash: { angry: 1, basic: 1 }, blank: { basic: 2 },
  },
  mouth: {
    w: { basic: 1 }, wOpen: { basic: 1, happy: 1 }, v: { basic: 1, love: 1 },
    smile: { basic: 2, happy: 1 }, open: { happy: 2 }, openTongue: { happy: 2, fun: 1 },
    tongue: { fun: 3 }, blep: { fun: 3 }, o: { shock: 1, basic: 1 }, bigO: { shock: 3 },
    tinyO: { shock: 1, basic: 1 }, caret: { basic: 1, angry: 1 }, flat: { basic: 2 },
    wavy: { sad: 1, fun: 1 }, frown: { sad: 2, angry: 1 }, puff: { fun: 2, angry: 1 },
    smirk: { fun: 2 }, teeth: { angry: 1, happy: 1, fun: 1 }, dot: { basic: 2 },
    wavyOpen: { sad: 2, fun: 1 }, pout: { fun: 2, sad: 1 },
  },
  brow: {
    sad: { sad: 2 }, sadOne: { sad: 2 }, angry: { angry: 3 }, oneAngry: { angry: 3 },
    firm: { angry: 1, basic: 1 }, raised: { shock: 1, basic: 1 }, high: { shock: 1, basic: 1 },
    arch: { shock: 1, basic: 1 }, peak: { shock: 1, basic: 1 }, outerUp: { shock: 1, basic: 1 },
    innerUp: { shock: 1, basic: 1 }, wavy: { sad: 1 },
  },
};
const FACE_MOOD_PRIORITY = ['love', 'sad', 'angry', 'shock', 'fun', 'happy', 'basic'];
const MOOD_VOICE_KEYS = { basic: 'smile', happy: 'happy', fun: 'tease', love: 'love', sad: 'sad', angry: 'angry', shock: 'shock' };

function styleCatOf(list, id) {
  const s = list.find(x => x.id === id);
  return s && s.cat ? s.cat : '';
}

/** 当前五官搭配出来的情绪大类（台词 / 语音 / 颜文字共用） */
function expressionMoodNow() {
  const { eye, mouth, brow } = effectiveFaceStylesNow();
  if (!eye && !mouth && !brow) return '';
  const scores = {};
  const add = (table, id, mult, list) => {
    const row = table[id];
    if (row) for (const k in row) scores[k] = (scores[k] || 0) + row[k] * mult;
    const explicit = styleCatOf(list, id);
    if (explicit) scores[explicit] = (scores[explicit] || 0) + 2 * mult;
  };
  add(FACE_MOOD_TABLES.eye, eye, 1.0, EYE_STYLES);
  add(FACE_MOOD_TABLES.mouth, mouth, 0.85, MOUTH_STYLES);
  add(FACE_MOOD_TABLES.brow, brow, 0.9, BROW_STYLES);

  // 红晕很重 = 害羞 / 心动
  const blushAmt = blushStrength(FaceState);
  if (blushAmt >= 0.9) scores.love = (scores.love || 0) + 3.0;
  else if (blushAmt >= 0.8) scores.love = (scores.love || 0) + 0.8;

  // 当前挂着的特效也参与判断（爱心 / 眼泪 / 怒气 / 音符 / 闪光）
  const fx = new Set(visibleFxInstances().map(it => it.sid));
  if (fx.has('hearts')) scores.love = (scores.love || 0) + 2.0;
  if (fx.has('flush') || fx.has('blushy') || fx.has('gloomPink')) scores.love = (scores.love || 0) + 1.0;
  if (fx.has('tears') || fx.has('snot')) scores.sad = (scores.sad || 0) + 1.5;
  if (fx.has('anger') || fx.has('steam')) scores.angry = (scores.angry || 0) + 1.5;
  if (fx.has('notes')) scores.fun = (scores.fun || 0) + 1.0;
  if (fx.has('sparkles') || fx.has('shine')) scores.happy = (scores.happy || 0) + 0.8;

  // 五官互相打架时的经典混搭规则
  const eyeShock = /^(wide|wideAngry|wideSad|wideCry|ring)$/.test(eye);
  const eyeSad = /^(teary|sadInk|droopy|cryArc|wideSad|wideCry)$/.test(eye);
  const mouthHappy = /^(smile|open|openTongue|teeth)$/.test(mouth);
  if (eyeSad && /^(angry|oneAngry)$/.test(brow)) return 'angry';
  if (eyeSad && (fx.has('tears') || /^(sad|sadOne)$/.test(brow) || eye === 'wideCry')) return 'sad';
  if (eyeShock && mouthHappy) return 'shock';
  if (/^(heart|hetero)$/.test(eye) && !/^(sad|sadOne|angry|oneAngry)$/.test(brow)) return 'love';
  if (/^(angry|oneAngry)$/.test(brow) && !mouthHappy && !/^(tongue|blep|smirk|puff)$/.test(mouth) && !eyeSad && !eyeShock) return 'angry';
  if (/^(sad|sadOne)$/.test(brow) && !mouthHappy && !eyeShock && /^(soft|half|dot|up|side|blank|flat)$/.test(eye)) return 'sad';

  let best = '', bestScore = 0;
  for (const k of FACE_MOOD_PRIORITY) {
    const v = scores[k] || 0;
    if (v > bestScore + 1e-6) { best = k; bestScore = v; }
  }
  return best;
}

/** 当前五官是否和当前预设自带的那套一致（一致才直接用预设的语音 / 颜文字） */
function facePartsMatchPresetNow(preset) {
  const parts = effectiveFaceStylesNow();
  const p = preset || {};
  return parts.eye === (p.eyes || '') && parts.mouth === (p.mouth || '')
    && parts.brow === (p.brows || p.brow || '');
}

/** 当前应该用的语音参数：五官和预设一致时用预设自己的音色，混搭时按实际五官情绪选 */
function voiceProfileNow() {
  const preset = activePresetNow();
  let key = '';
  if (preset && facePartsMatchPresetNow(preset) && preset.id && VOICE_PROFILES[preset.id]) {
    key = preset.id;
  } else {
    const parts = effectiveFaceStylesNow();
    const mood = expressionMoodNow();
    if (parts.eye === 'wideCry' && mood === 'sad') key = 'cryShock';
    else if (parts.eye === 'wideSad' && mood === 'sad') key = 'cryTremble';
    else if (parts.eye === 'wideAngry' && mood === 'angry') key = 'cryAngry';
    else if (parts.eye === 'heart' && mood === 'love') key = 'kiss';
    else if (parts.eye === 'teary' && mood === 'sad') key = 'puppy';
    else if (parts.eye === 'star' && mood === 'happy') key = 'star';
    else if (parts.eye === 'wide' && mood === 'shock') key = 'surprised';
    else if (parts.eye === 'ring' && mood === 'shock') key = 'shock';
    else key = MOOD_VOICE_KEYS[mood] || (preset && preset.id) || '';
  }
  let profile;
  if (key && VOICE_PROFILES[key]) {
    profile = Object.assign({ extra: null }, VOICE_PROFILES[key]);
  } else {
    const cat = (preset && preset.cat) || 'basic';
    profile = Object.assign({ extra: null }, VOICE_DEFAULTS[cat] || VOICE_DEFAULTS.basic);
  }
  // 说话语速滑块的倍率（默认 0.8，比原来的语速慢一些）
  const sp = (Number.isFinite(Config.voiceSpeed) && Config.voiceSpeed > 0) ? Config.voiceSpeed : 1;
  profile.rate = (profile.rate == null ? 1 : profile.rate) * sp;
  return profile;
}

/** 把当前表情的语音参数同步给音频引擎（表情一变就调） */
function syncVoiceProfile() {
  puddingAudio.setProfile(voiceProfileNow());
}

// ==========================================
// 台词气泡
//   · 默认开启（Config.speechOn = true）
// · 开启后：待机自言自语 / 揪起 / 戳一下各会出现一句台词
// · 台词从当前表情所属情绪（preset.cat）的 40 句库里挑
// 所以「笑的果子冻说的是开心的话，难过的果子冻说的是丧的话」
// · 同一句话在很短时间里不会被重复挑
// ==========================================
const SPEECH_KIND_COOLDOWN = { idle: 9.0, grab: 2.2, poke: 1.6, slap: 2.0, arrival: 8.0, window: 2.0 };
const SPEECH_RECENT_KEEP = 8;

const speechBubbleEl = document.getElementById('speechBubble');
const speechTextEl = document.getElementById('speechText');
const speechState = {
  recent: [],         // 最近说过的台词，避免马上重复
  lastAt: { idle: -1e9, grab: -1e9, poke: -1e9, slap: -1e9, arrival: -1e9, window: -1e9 },
  holdUntil: 0,       // 气泡该什么时候消失（performance.now 基准）
  cooldown: 3.0,      // 待机自动说话的倒计时（开场先歇三秒再说）
  visible: false,
  lastKaomoji: '',    // 上一句尾部的颜文字，避免连着两次抽到同一张
};

/** 当前三处五官（眼睛 / 嘴巴 / 眉毛）各自属于哪种情绪大类 */
function facePartCatsNow() {
  const { eye, mouth, brow } = effectiveFaceStylesNow();
  return {
    eye, mouth, brow,
    eyeCat: styleCatOf(EYE_STYLES, eye),
    mouthCat: styleCatOf(MOUTH_STYLES, mouth),
    browCat: styleCatOf(BROW_STYLES, brow),
  };
}

/** 混搭表情的语气：直接由当前五官搭配算出来 */
function expressionFlavorNow() {
  return expressionMoodNow();
}

/** 当前表情属于哪个情绪大类：优先按当前五官搭配，其次才退回预设分类 / 预设 id */
function speechCategoryNow() {
  const exact = activePresetNow();
  if (exact && facePartsMatchPresetNow(exact) && SPEECH_CATEGORIES.includes(exact.cat)) return exact.cat;
  const mood = expressionMoodNow();
  if (mood && SPEECH_CATEGORIES.indexOf(mood) >= 0) return mood;
  const preset = activePresetNow() || {};
  const cat = preset.cat;
  if (cat && SPEECH_CATEGORIES.indexOf(cat) >= 0) return cat;
  // 兜底：按表情 id 猜一
  const id = String(preset.id || '');
  if (/angry|temper|rage|sulk|flustered/.test(id)) return 'angry';
  if (/love|shy|smitten|gentle|hetero/.test(id)) return 'love';
  if (/sad|cry|sob|melt|wronged|beg|dejected/.test(id)) return 'sad';
  if (/shock|gasp|panic|surprised|dumbfounded|oops/.test(id)) return 'shock';
  if (/happy|beam|grin|laugh|proud|star|bubble|chuckle/.test(id)) return 'happy';
  if (/fun|tease|smug|wink|blep|tongue|cross|blink|awkward|tehepero/.test(id)) return 'fun';
  return 'basic';
}

/** 挑一句台词（同一条在最近 8 句里不会被重复） */
function pickSpeechLine(cat, kind, context = null) {
  const presetId = matchingSpeechFace(cat);
  const base = kind === 'window' ? windowReactionPool(currentLang, cat, context?.style) : kind === 'arrival' ? arrivalGreetingPool(currentLang) : speechPool(currentLang, cat, kind);
  const pool = kind === 'arrival' || kind === 'window' ? base : [...(base || []), ...extraSpeechPool(currentLang, cat, kind, presetId)];
  if (!pool || !pool.length) return null;
  const textOf = entry => typeof entry === 'string' ? entry : entry.text;
  const fresh = pool.filter(entry => !speechState.recent.includes(textOf(entry)));
  const usable = fresh.length ? fresh : pool;
  const line = usable[Math.floor(Math.random() * usable.length)];
  speechState.recent.push(textOf(line));
  if (speechState.recent.length > SPEECH_RECENT_KEEP) speechState.recent.shift();
  return line;
}

/** 气泡跟着果冻走：把果冻头顶投到屏幕上 */
const _speechAnchor = new THREE.Vector3();
function positionSpeechBubble() {
  if (!speechBubbleEl || !speechState.visible) return;
  if (currentBody) {
    _speechAnchor.copy(currentBody.group.position);
    _speechAnchor.y += (currentBody.bodyRadius || 3.2) * 0.62;
  } else {
    _speechAnchor.set(0, 2.4, 0);
  }
  _speechAnchor.project(camera);
  const rect = renderer.domElement.getBoundingClientRect();
  const wrapRect = speechBubbleEl.parentElement.getBoundingClientRect();
  const x = (_speechAnchor.x * 0.5 + 0.5) * rect.width + (rect.left - wrapRect.left);
  const y = (-_speechAnchor.y * 0.5 + 0.5) * rect.height + (rect.top - wrapRect.top);
  speechBubbleEl.style.left = `${Math.round(x)}px`;
  speechBubbleEl.style.top = `${Math.round(y)}px`;
  // 果冻跑到屏幕外（或摄像机背对它）就先藏起
  const onScreen = _speechAnchor.z < 1
    && x > -240 && x < wrapRect.width + 240
    && y > -240 && y < wrapRect.height + 240;
  speechBubbleEl.style.opacity = onScreen ? '' : '0';
}

/**
 * 把台词气泡画到导出的画布上（JPG / GIF 用，见 exporter.js 的 `overlay`）。
 *
 * 为什么必须在这里手画一遍：气泡是网页元素，不在 3D 画布的那张像素里，
 * 导出时只抓画布就永远抓不到它。但也不能「把 DOM 导成图」——
 * 那需要额外库，而且每次导出还要等异步上传。这里按气泡自己的
 * 计算样式（字体、圆角、描边、内边距）在 2D 画布上重画一遍，
 * 位置直接用 `getBoundingClientRect()`，所以和屏幕上完全对得上，
 * 哪怕是动画中途、气泡正在弹出来也照样是当时那个大小。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w 目标画布宽（像素）
 * @param {number} h 目标画布高（像素）
 */
function drawSpeechOverlay(ctx, w, h) {
  if (!Config.speechOn || !speechState.visible) return;
  if (!speechBubbleEl || !speechTextEl) return;
  const line = speechTextEl.textContent;
  if (!line) return;
  const cs = getComputedStyle(speechBubbleEl);
  // 正在退场 / 被判定为屏幕外时不画，否则导出图里会多出一句「幽灵台词」
  const op = parseFloat(cs.opacity || '1');
  if (!(op >= 0.02)) return;

  const box = speechBubbleEl.getBoundingClientRect();
  const cvRect = renderer.domElement.getBoundingClientRect();
  if (!box.width || !box.height || !cvRect.width) return;
  // 画布像素 / CSS 像素 的换算：GIF 会缩放，所以不能写死 1
  const k = w / cvRect.width;
  const x = (box.left - cvRect.left) * k;
  const y = (box.top - cvRect.top) * k;
  const bw = box.width * k;
  const bh = box.height * k;

  const padX = parseFloat(cs.paddingLeft) * k;
  const padY = parseFloat(cs.paddingTop) * k;
  const radius = parseFloat(cs.borderTopLeftRadius) * k;
  const borderW = (parseFloat(cs.borderTopWidth) || 0) * k;
  const borderColor = cs.borderTopColor || 'rgba(58,46,46,0.82)';
  const bg = cs.backgroundColor || 'rgba(255,253,251,0.96)';
  const font = `${cs.fontWeight} ${parseFloat(cs.fontSize) * k}px ${cs.fontFamily}`;
  const lineH = (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5) * k;
  const textColor = cs.color || '#3a2e2e';

  ctx.save();
  ctx.globalAlpha *= op;

  // ---- 气泡本体：投影 + 圆角矩形 + 描边 ----
  ctx.shadowColor = 'rgba(90,60,70,0.18)';
  ctx.shadowBlur = 18 * k;
  ctx.shadowOffsetY = 6 * k;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, bw, bh, radius);
  else ctx.rect(x, y, bw, bh);
  ctx.fillStyle = bg;
  ctx.fill();
  // 描边不要跟着投影一起糊：关掉阴影再描
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (borderW > 0) {
    ctx.lineWidth = borderW;
    ctx.strokeStyle = borderColor;
    ctx.stroke();
  }

  // ---- 小尾巴：气泡底边正中向下伸出的一个小尖 ----
  // 忠实还原页面写法：`bottom:-9px` 的 14px 方块转 45°，只带右、下两条描边，
  // 上半截菱形被它自己的底色盖住气泡底边那一段，于是只剩「底边开口 + 一条 V」。
  // 直接按菱形描满一圈，就会在气泡中间多出一个方块（上一版画错的样子）。
  {
    const s = 14 * k;                 // 方块边长
    // 绝对定位的偏移量从气泡的**内边距盒**算起，所以要先减掉边框宽度
    const padBoxBottom = y + bh - borderW;
    const cx = x + bw / 2;
    const cy = padBoxBottom + 9 * k - s / 2;   // 方块中心 = 底部 -9px 处再往上半个边长
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    ctx.beginPath();
    ctx.rect(-s / 2, -s / 2, s, s);
    ctx.fillStyle = bg;                       // 盖住气泡底边那一段描边
    ctx.fill();
    if (borderW > 0) {
      // 只描右、下两条边：转过来正好是菱形的右下两条斜边
      ctx.beginPath();
      ctx.moveTo(s / 2, -s / 2);
      ctx.lineTo(s / 2, s / 2);
      ctx.lineTo(-s / 2, s / 2);
      ctx.lineWidth = borderW;
      ctx.strokeStyle = borderColor;
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- 文字：按气泡的内宽自己折行（CJK 逐字可断，拉丁词整词可断）----
  ctx.font = font;
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const innerW = Math.max(1, bw - padX * 2);
  // 句尾那张颜文字当作一个整体：句子照常折行，脸要么贴在最后一行末尾，
  // 要么整张挪到下一行 —— 不能像逐字折行那样被劈成「（づ。」+「◕‿◕)づ」。
  let kaoTail = '';
  for (const k of KAOMOJI_ALL) {
    if (line.length > k.length && line.endsWith(k)) { kaoTail = k; break; }
  }
  const bodyText = kaoTail ? line.slice(0, line.length - kaoTail.length).replace(/\s+$/, '') : line;
  const tokens = bodyText.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+|\s+/g) || [bodyText];
  const rows = [];
  let cur = '';
  for (const tk of tokens) {
    const cand = cur + tk;
    if (ctx.measureText(cand).width <= innerW || !cur) cur = cand;
    else { rows.push(cur.replace(/\s+$/,'')); cur = tk.replace(/^\s+/,''); }
  }
  if (cur) rows.push(cur);
  if (kaoTail) {
    const joined = rows.length ? rows[rows.length - 1] + ' ' + kaoTail : kaoTail;
    if (rows.length && ctx.measureText(joined).width <= innerW) rows[rows.length - 1] = joined;
    else rows.push(kaoTail);
  }
  const blockH = rows.length * lineH;
  const startY = y + bh / 2 - blockH / 2 + lineH / 2;
  for (let i = 0; i < rows.length; i++) {
    ctx.fillText(rows[i], x + bw / 2, startY + i * lineH);
  }
  ctx.restore();
}


// ==========================================
// 台词末尾的颜文字（第 68 轮：按「表情 id」精确匹配 + 情绪大类兜底）
//   整表统一软萌甜系：圆笔画的 ω / ᴗ / ◡、♡、✧；
//   不用韩文字母、阿拉伯字母、泰文字母（气泡字体里容易缺字变豆腐块）。
// ==========================================
const KAOMOJI_BY_FACE = {
  smile:      ['(｡･ω･｡)ﾉ♡', '( ˘ω˘ )', "⌯'ㅅ'⌯", '(๑•ᴗ•๑)', '˶ᵔ ᵕ ᵔ˶', '(´｡• ᵕ •｡`)'],
  happy:      ['(๑>ᴗ<๑)', '(≧◡≦)✧', '૮ ˶ᵔ ᵕ ᵔ˶ ა', '(◍•ᴗ•◍)♡', '⸜(｡˃ ᵕ ˂ )⸝♡', '˶˃ ᵕ ˂˶'],
  laugh:      ['(≧▽≦)', 'ﾉ(≧∀≦)ﾉ', '˃̶͈̀ ᗜ ˂̶͈́', '(๑>◡<๑)♡', "⸜(๑'ᵕ'๑)⸝", '(≧∇≦)♡'],
  wink:       ['(｡•̀ᴗ-)✧', '˶ᵔ ᵕ ᵔ˶✧', '(｡>ᴗ<｡)〜☆', '՞⩌⌯⩌՞', '⌯˃~˂⌯', 'ᐝ(◍•ᴗ•◍)'],
  shy:        ['(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(*/ω＼*)', '(๑•́ ₃ •̀๑)', '⸝⸝ᐢ. .ᐢ⸝⸝', '˶’ᵕ’˶', 'ƪ(˘⌣˘)ʃ'],
  sad:        ['(｡•́︿•̀｡)', '(｡╯︵╰｡)', '(｡•́︿•̀｡)', '(´-ω-`)', '(｡•́ ₃ •̀｡)', '˃̶͈̀﹏˂̶͈́'],
  cry:        ['(╥﹏╥)', '(இ﹏இ)', '(｡╯︵╰｡)', '｡ﾟ(ﾟ´ω`ﾟ)ﾟ｡', '(｡•́︿•̀｡)ゞ'],
  angry: ["(｀へ´)", "(｡•̀﹏•́｡)♨", "(＃￣ω￣)", "(๑•̀-•́๑)♨", "ヽ(｀Д´)ﾉ"],
  squeeze:    ['(＞﹏＜)', '(๑•́ω•̀๑)', '⸝⸝⸝ ╸▵╺⸝⸝⸝', '(＞人＜;)', '(＞﹏＜)♡'],
  puff: ["(｡•ˇ₃ˇ•｡)", "(￣ε￣)", "(๑•̀ ₃ •́๑)"],
  surprised:  ['(๑°o°๑)', '(ﾟoﾟ)', '⦁o⦁', '(・o・)', '՞•･•՞'],
  scared:     ['(｡•́︿•̀｡)', '(｡>﹏<｡)', '╸▵╺', '˶⦁ ༝ ⦁˶', '(｡•́︿•̀｡)'],
  sleepy:     ['( ˘ω˘ ) zzZ', '(－ω－)', 'ᴗ.ᴗᶻ', '( ˘ω˘ )〜', '⌯･˕･⌯ಣ'],
  love:       ['(♡˙︶˙♡)', '(づ｡◕‿‿◕｡)づ', 'ʚ •͈˽•͈ ɞ', '૮ ˘ ᵕ ˘ ა♡', '˶՞ ɞ̴.ɞ̴՞˶', 'ෆ ̫ ෆ'],
  star:       ['✧(≧◡≦)✧', '(◍•ᴗ•◍)✧', '✧(๑>ᴗ<๑)✧', '⸜(｡˃ ᵕ ˂ )⸝✧', '⋆｡°✩૮ ˶ᵔ ᵕ ᵔ˶ ა'],
  bubble:     ['(◍•ᴗ•◍)', '(｡•ᴗ•｡)♡', '๐•ᴗ•๐', '⦁o⦁', '⌯⁍̴̛ᴗ⁍̴̛⌯'],
  smug:       ['(￣▽￣)ゞ', '(￣ω￣)', '(⌯^o^⌯)', 'ᗜ - ᗜ', '(￣▽￣)☆'],
  blank:      ['(・_・)', '(´･_･`)', '- ˕ -', 'ㅍ_ㅍ', '⦁֊⦁'],
  curious: ["(・ω・)?", "(・_・)?", "(｡•ᴗ•｡)?"],
  blep: ["(・ڡ・)", "(๑>؂<๑)", "(≧ڡ≦)"],
  gentle:     ['(｡･ω･｡)ﾉ♡', '( ˘⌣˘)♡', '₍ᐢ..ᐢ₎ᐝ', '˶ᵔ ᵕ ᵔ˶', 'ʃ♡ƪ'],
  dizzy:      ['(@_@)', '(◎_◎)', '⌯o-o⌯', '꒪¯꒳¯꒪', '(×_×)♨'],
  dejected:   ['(｡•́︿•̀｡)', '(´-ω-`)', '(｡╯︵╰｡)', '(｡•́︿•̀｡)', '- ˕ -'],
  flustered: ["(⁄ ⁄>﹏<⁄ ⁄)♨", "(＃｀へ´)", "(｡•̀﹏•́｡)♨"],
  temper: ["(╬｀ε´)", "(＃｀д´)", "(｀へ´)"],
  tongue: ["(๑´ڡ`๑)", "(・ڡ・)", "(๑>؂<๑)"],
  hetero:     ['(◕‿◕)♡', '(｡•ᴗ•｡)♡', '˶⦁ ༝ ⦁˶', '⌯⁍̴̛ᴗ⁍̴̛⌯', '(◍•ᴗ•◍)'],
  tehepero:   ['(ﾉ´ヮ`)ﾉ', '(｡>ᴗ<｡)〜♡', '૮>ᴗ<ა', '꒰⑉･-･⑉ა', '(๑>ᴗ<๑)〜☆'],
  shock:      ['(⊙o⊙)', '(๑°o°๑)', '⦁o⦁', '(ﾟoﾟ)', '⦁ . ⦁ .ᐟ'],
  wronged:    ['(｡╯︵╰｡)', '(｡•́︿•̀｡)♡', '(｡•́︿•̀｡)', '˃̶͈̀﹏˂̶͈́', '(╥﹏╥)'],
  proud:      ['✧(￣▽￣)✧', '(๑>◡<๑)✧', '⩌⩊⩌✧', '˶ᵔ ᵕ ᵔ˶✧', '(￣▽￣)ゞ'],
  awkward:    ['(￣▽￣;)', '(・_・;)', '⁃̀⩊⁃́', '˶’ᵕ’˶;', '(￣ω￣;)'],
  cross:      ['(×﹏×)', '(×_×)', '⦁ x ⦁', '(＞人＜;)', '(×﹏×)♡'],
  dozing:     ['(－ω－) zzZ', '( ˘ω˘ )', 'ᴗ.ᴗᶻ', '⌯･˕･⌯ಣ', '(－ω－)〜'],
  beg:        ['(｡•́︿•̀｡)ﾉ', '(｡╯︵╰｡)♡', '(இ﹏இ)', '₍ᐢ..ᐢ₎ᐝ♡', '(๑•́ ₃ •̀๑)'],
  smugface:   ['(￣ω￣)〜♡', '( ˘ ³˘)', '˶ᵔ ᵕ ᵔ˶〜', '⌯˃~˂⌯', '(￣▽￣)〜☆'],
  beam:       ['✧(≧▽≦)✧', '(๑>ᴗ<๑)♡', '⸜(｡˃ ᵕ ˂ )⸝♡', '⁺◟( • ω • )◞⁺', '(≧◡≦)♡'],
  grin:       ['(≧∇≦)', '(≧◡≦)♡', '˶˃ ᵕ ˂˶', 'ᐝ(｡>ᴗ<｡)ᐝ', '(๑>◡<๑)♡'],
  chuckle:    ['( ´ ▽ ` )♪', '(￣▽￣)♪', '˶ᵔ ᵕ ᵔ˶♪', "⌯'ㅅ'⌯♪", '(｡>ᴗ<｡)♪'],
  meow:       ['(=^･ω･^=)', '(ΦωΦ)♡', 'ฅ՞••՞ฅ', 'ʚ •͈˽•͈ ɞ', '(=^･ω･^=)♡'],
  blink:      ['(｡•̀ᴗ-)✧', '⌯˃~˂⌯', '(｡>ᴗ<｡)✧', 'ᐝ(◍•ᴗ•◍)', '(◍•ᴗ•◍)✧'],
  sulk: ["(￣^￣)", "(｀ε´)", "(｡•ˇ‸ˇ•｡)"],
  rage: ["(╬ Ò﹏Ó)", "(╬ಠ益ಠ)", "ヽ(｀Д´)ﾉ"],
  melt:       ['(﹏﹏)', '(´-ω-`)♡', '(｡•́︿•̀｡)', '- ˕ - ♡', '(｡•́︿•̀｡)〜'],
  sob:        ['(╥﹏╥)', '(｡╯︵╰｡)', '(இ﹏இ)', '｡ﾟ(ﾟ´ω`ﾟ)ﾟ｡', '(╥﹏╥)ゞ'],
  smitten:    ['(♡ω♡)', '(♡˙︶˙♡)', 'ʚ •͈˽•͈ ɞ', '˶՞ ɞ̴.ɞ̴՞˶', '(づ｡◕‿‿◕｡)づ'],
  dumbfounded:['(・o・)', '(⊙□⊙)', '⦁ . ⦁', '(ﾟoﾟ)', '(・o・)!!'],
  gasp:       ['(ﾟoﾟ)', '(๑°o°๑)', '⦁o⦁ .ᐟ', '(・o・)!!', '⦁ . ⦁'],
  panic: ["(ﾟДﾟ;)", "Σ(°△°|||)", "(＞﹏＜;)"],
  tease:      ['(｡>ᴗ<｡)〜☆', '⌯˃~˂⌯', '˶ᵔ ᵕ ᵔ˶〜', '૮>ᴗ<ა〜', '(｡•̀ᴗ-)〜♡'],
  yawn:       ['(－ω－) zzZ', '( ˘ω˘ )〜', 'ᴗ.ᴗᶻ', '⌯･˕･⌯ಣ', '(－ω－)〜'],
  oops:       ['(￣▽￣;)', '(・_・)', '(＞人＜;)', '˶’ᵕ’ᵕ˶', '(￣ω￣;)'],
  smirkpro:   ['(￣▽￣)☆', '( ˘ ³˘)✧', '⌯˃~˂⌯✧', 'ᗜ - ᗜ', '(￣ω￣)〜♡'],
};
// 没写专属条目的表情（例如自建的组合脸）退回情绪大类
const KAOMOJI_BY_CAT = {
  basic: ["(・ω・)", "(｡･ω･｡)", "( ˙꒳˙ )", "(｡･_･｡)"],
  happy: ['(๑>ᴗ<๑)', '(≧◡≦)✧', '૮ ˶ᵔ ᵕ ᵔ˶ ა', '(◍•ᴗ•◍)♡', '⸜(｡˃ ᵕ ˂ )⸝♡', '⁺◟( • ω • )◞⁺'],
  fun:   ['(ﾉ´ヮ`)ﾉ', '(๑>◡<๑)', '⌯˃~˂⌯', '૮>ᴗ<ა', '(｡•̀ᴗ-)✧', 'ᐝ(◍•ᴗ•◍)'],
  love:  ['(♡˙︶˙♡)', '(づ｡◕‿‿◕｡)づ', 'ʚ •͈˽•͈ ɞ', '(♡ω♡)', '˶՞ ɞ̴.ɞ̴՞˶', '૮ ˘ ᵕ ˘ ა♡'],
  sad:   ['(｡•́︿•̀｡)', '(｡╯︵╰｡)', '(｡•́︿•̀｡)', '(╥﹏╥)', '(´-ω-`)', '(இ﹏இ)'],
  angry: ["(｀へ´)", "(｡•̀﹏•́｡)♨", "(＃￣ω￣)", "(๑•̀-•́๑)♨", "ヽ(｀Д´)ﾉ"],
  shock: ['(๑°o°๑)', '(⊙o⊙)', '⦁o⦁', '(ﾟoﾟ)', '(・o・)', '⦁ . ⦁ .ᐟ'],
};
// 所有颜文字摊平成一个集合：导出截图时要认出句子末尾那张脸，避免折行时把它劈开
const KAOMOJI_ALL = [...new Set([
  ...Object.values(KAOMOJI_BY_FACE).flat(),
  ...Object.values(KAOMOJI_BY_CAT).flat(),
  ...Object.values(EXTRA_KAOMOJI_BY_FACE).flat(),
  ...Object.values(EXTRA_KAOMOJI_BY_CAT).flat(),
  ...ARRIVAL_KAOMOJI,
])];

// Only use preset-specific lines and faces while the visible expression matches.
function matchingSpeechFace(cat) {
  const p = activePresetNow();
  return p && p.cat === cat && facePartsMatchPresetNow(p) ? p.id : '';
}
function chooseKaomoji(cat, picked, last) {
  if (typeof picked !== 'string' && picked.kaomoji) return picked.kaomoji;
  const id = matchingSpeechFace(cat);
  const specific = [...(KAOMOJI_BY_FACE[id] || []), ...(EXTRA_KAOMOJI_BY_FACE[id] || [])];
  const group = KAOMOJI_BY_CAT[cat] ? cat : 'basic';
  const general = [...KAOMOJI_BY_CAT[group], ...(EXTRA_KAOMOJI_BY_CAT[group] || [])];
  const broad = ['happy','laugh','beam','grin','love','smitten','angry','rage','temper','sad','cry','sob','surprised','shock','gasp','tease'];
  const pool = !specific.length ? general : broad.includes(id) ? [...specific, ...general] : specific;
  const fresh = pool.filter(k => k !== last);
  const choices = fresh.length ? fresh : pool;
  return choices[Math.floor(Math.random() * choices.length)];
}

/** 台词是纯文本（含颜文字），塞进 innerHTML 前只转义 HTML 特殊字符 */
function escapeSpeechText(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * 说一句话
 *   kind  — 'idle' 待机自言自语 / 'grab' 被揪起来 / 'poke' 被戳一下
 *   force — 忽略冷却（用户主动操作时用）
 */
function sayLine(kind, force = false, context = null) {
  if (!currentBody?.group.visible || deferredEntrance) return false;
  // User interactions take priority even when their own speech is on cooldown.
  if (kind === 'grab' || kind === 'poke' || kind === 'slap') {
    arrivalGreeting = null;
    if (windowFaceReaction) { windowFaceReaction = null; redrawFace({blink:0}); }
  }
  if (!Config.speechOn) return false;
  if (!speechBubbleEl || !speechTextEl) return false;
  const now = performance.now();
  const cd = SPEECH_KIND_COOLDOWN[kind] || 1.5;
  if (!force && now - speechState.lastAt[kind] < cd * 1000) return false;
  speechState.lastAt[kind] = now;

  const cat = context?.cat || speechCategoryNow();
  const picked = pickSpeechLine(cat, kind, context);
  if (!picked) return false;
  const line = typeof picked === 'string' ? picked : picked.text;

  // 【第 67 轮·过渡动画】
  // 已经在显示时换一句台词：直接改文字会「凭空变掉」，眼睛抓不住发生了什么。
  // 先摘掉 show（气泡带着退场曲线收回去）再立刻加回来，同时打一次 bump，
  // 就会看到「缩一下 → 弹回来」，等于给换台词这件事一个交代。
  // 首次出现不加 bump：那时气泡本来就在从 0.86 放大到 1，再叠一次会抖。
  const wasShown = speechBubbleEl.classList.contains('show');
  const face = chooseKaomoji(cat, picked, speechState.lastKaomoji);
  speechState.lastKaomoji = face;
  // 颜文字用 nowrap 的 span 包起来：气泡变窄时整张脸一起挪到下一行，
  // 不会被折成「（づ。」+「 (◕‿◕)づ」两半。
  speechTextEl.innerHTML = `${escapeSpeechText(line)} <span class="speech-kao">${escapeSpeechText(face)}</span>`;
  if (wasShown) {
    speechBubbleEl.classList.remove('bump');
    // 强制读一次布局，让上面那次 remove 立刻生效，否则连续两帧改 class 不会触发动画
    void speechBubbleEl.offsetWidth;
    speechBubbleEl.classList.add('bump');
  }
  speechBubbleEl.classList.add('show');
  speechState.visible = true;
  positionSpeechBubble();

  // 让声音跟着念出来：音色用「当前情绪」那一套，音调自然是这个果冻。
  syncVoiceProfile();
  const spoken = puddingAudio.speakLine(line, voiceProfileNow(), { gain: 0.9 });
  // 气泡停留：念完再留一会儿。滑块 0 = 读完就走，1 = 多留四秒
  const extra = 0.2 + Config.speechHold * 3.8;
  const holdBase = Math.max(1.2, Math.min(6.0, spoken + extra));
  speechState.holdUntil = now + holdBase * 1000;
  return true;
}

function refreshWindowFaceChoices() {
  const select = document.getElementById('windowFacePreset');
  if (!select) return;
  const style=document.getElementById('windowSceneStyle').value;
  select.replaceChildren();
  const auto=document.createElement('option');auto.value='';auto.textContent=t('window_face_auto');select.append(auto);
  for(const category of EXPRESSION_CATEGORIES) {
    const group=document.createElement('optgroup');group.label=localized(category.names,currentLang);
    for(const preset of EXPRESSION_PRESETS.filter(p=>p.cat===category.id)) {
      const option=document.createElement('option');option.value=preset.id;
      option.textContent=localized(preset.names,currentLang);group.append(option);
    }
    select.append(group);
  }
  select.value=Config.windowFacePresets[style] || '';
  select.disabled=!Config.windowFaceReact;
  refreshEmojiSelects();
}
refreshWindowFaceChoices();
document.getElementById('windowSceneStyle').addEventListener('change',refreshWindowFaceChoices);
document.getElementById('windowFacePreset').addEventListener('change',e=>{
  Config.windowFacePresets[document.getElementById('windowSceneStyle').value]=e.target.value;
  windowFaceReaction=null;redrawFace({blink:0});
});

/** One response per successful show launch, never per firework burst. */
function reactToWindowShow(style) {
  if (!WINDOW_SCENE_STYLES.includes(style)) return false;
  if (!currentBody?.group.visible || deferredEntrance || document.hidden || isDragging || arrivalGreeting) return false;
  if (windowFaceReaction) { windowFaceReaction = null; redrawFace({blink:0}); }
  const customId = Config.windowFacePresets[style];
  const custom = Config.windowFaceReact && FaceState.source === 'generated'
    ? EXPRESSION_PRESETS.find(p => p.id === customId) : null;
  const cat = custom && SPEECH_CATEGORIES.includes(custom.cat) ? custom.cat : speechCategoryNow();
  // Do not interrupt a grab/poke voice already being displayed.
  const interactionBusy = FaceState.reactTimer > 0 || FaceState.cuteReactTimer > 0 || !!entranceFace;
  const spoke = Config.windowSpeechReact && !interactionBusy && sayLine('window', true, {style, cat});
  if (spoke) speechState.cooldown = Math.max(speechState.cooldown, 8);
  if (Config.windowFaceReact && !interactionBusy && FaceState.source === 'generated') {
    const ids = custom ? [custom.id] : (WINDOW_REACTION_PRESETS[cat]?.[style] || []);
    if (ids.length) {
      windowFaceReaction = { body: currentBody, preset: ids[Math.floor(Math.random()*ids.length)], remaining: 2.4 };
      redrawFace({blink:0});
    }
  }
  return !!spoke;
}
function updateWindowReaction(dt) {
  if (!windowFaceReaction) return;
  windowFaceReaction.remaining -= dt;
  if (!Config.windowFaceReact || currentBody !== windowFaceReaction.body || !currentBody?.group.visible || document.hidden || isDragging ||
      FaceState.reactTimer > 0 || FaceState.cuteReactTimer > 0 || windowFaceReaction.remaining <= 0) {
    windowFaceReaction = null;
    redrawFace({blink:0});
  }
}
for (const [id,key] of [['toggleWindowSpeechReact','windowSpeechReact'],['toggleWindowFaceReact','windowFaceReact']]) {
  document.getElementById(id).addEventListener('change', e => {
    Config[key] = e.target.checked;
    if (key === 'windowFaceReact') {
      refreshWindowFaceChoices();
      if (!Config[key]) { windowFaceReaction=null; redrawFace({blink:0}); }
    }
  });
}

/** An entrance greets once, 0.9 seconds after contact; normal rebuilds never arm it. */
function updateArrivalGreeting(dt) {
  const entry = arrivalGreeting;
  if (!entry) return;
  if (!Config.speechOn || entry.body !== currentBody || isDragging || entry.body.isDragging) {
    arrivalGreeting = null;
    return;
  }
  entry.age += dt;
  // Reduced motion skips the drop, but keeps the greeting after a short rest.
  // Also tolerate a preference change while a normal entrance is in progress.
  if (entry.needsLanding && entranceMotionPreference.matches) entry.needsLanding = false;
  if (entry.needsLanding && !(entry.body.lastLandAt > 0)) {
    // A disabled solver or changed gravity must not leave idle speech blocked.
    if (entry.age > 8) arrivalGreeting = null;
    return;
  }
  entry.landedFor += dt;
  if (entry.landedFor < 0.9) return;
  arrivalGreeting = null;
  // Each new arrival owns one hello, even if the previous model just greeted.
  if (sayLine('arrival', true)) speechState.cooldown = Math.max(speechState.cooldown, 8);
}

/** 每帧：气泡的跟随 + 自动消失 + 待机自言自语计时 */
function updateSpeech(dt, busy) {  if (!Config.speechOn || !currentBody?.group.visible || deferredEntrance) {
    if (speechState.visible) hideSpeechBubble();
    return;
  }
  if (speechState.visible) {
    positionSpeechBubble();
    if (performance.now() > speechState.holdUntil) hideSpeechBubble();
  }

  // Arrival owns the first line; do not let idle speech replace a visible line.
  if (arrivalGreeting || speechState.visible) return;

  // 待机自言自语：频率滑块 0 = 永不主动开口；1 = 大约 6~12 秒一
  const rate = Math.max(0, Math.min(1, Config.speechRate));
  if (rate <= 0.02) {
    speechState.cooldown = 0;
    return;
  }
  if (busy) { speechState.cooldown = Math.max(speechState.cooldown, 2.0); return; }
  speechState.cooldown -= dt;
  if (speechState.cooldown <= 0) {
    if (sayLine('idle')) {
      const base = 6 + Math.random() * 7;
      speechState.cooldown = base + (1 - rate) * 26;    // 频率越低，间隔越
    } else {
      speechState.cooldown = 1.5;
    }
  }
}

// ---- 卖萌小动作：定时给果冻一次很小的接触脉冲，全部交给现有物理去解 ----
// 这样动作天然被拉扯、被盘子接住，不会出现「另起一套动画」的悬浮感。
const CUTE_MOTION_KINDS = [
  'bounce', 'sway', 'hop', 'slump', 'shake', 'squash',
  'nuzzle', 'poke', 'boop', 'spin', 'wiggle', 'jiggle',
  'stretch', 'wobble', 'ripple', 'spring', 'nod', 'shiver',
  'breathe', 'tickle', 'drum', 'twist', 'swirl', 'pop',
];
let cuteMotionTimer = 1.6;
let cuteMotionCount = 0;
let cuteMotionSide = 1;
let cuteSquashRelease = 0;   // >0 表示「压扁」已触发，倒计时结束后突然松开
let cuteSquashAmp = 1;
let cuteReleaseCooldown = 0;
let cuteLastKind = '';
// 自动松开只在「相对平时静止形状真的被压扁了」时才触发：
// 特别软 / 含水量高的果冻，光靠重力就会比建模原始形状矮一截，
// 以前拿原始形状当基准，静止时也被当成压扁 → 每 1.6 秒弹一次、落地又触发，死循环。
let _cuteRatioBase = 1;          // 当前身体静止时的 y 跨度比例（自适应学习）
let _cuteRatioBaseBody = null;
let _cuteSquashHold = 0;         // 低于静止基准的持续时间，过滤落地瞬间的抖动
let _cuteSettleTimer = 0;        // 比例稳定多久了，稳定足够久才更新基准
const cuteStepQueue = [];    // 多段动作：{ t, px,py,pz, nx,ny,nz, strength, ix,iy,iz, radiusFrac }
const _cutePoint = new THREE.Vector3();
const _cuteNormal = new THREE.Vector3();
const _cuteImpulse = new THREE.Vector3();

function pickCuteMotionKind() {
  const style = Config.cuteMotionStyle || 'auto';
  if (style !== 'auto') return CUTE_MOTION_KINDS.includes(style) ? style : 'bounce';
  // 跟着当前表情的情绪挑动作池：不再每个情绪只固定一个动作，避免看腻。
  const cat = speechCategoryNow();
  let pool;
  if (cat === 'happy') pool = ['bounce', 'hop', 'pop', 'jiggle', 'spring'];
  else if (cat === 'fun') pool = ['wiggle', 'bounce', 'ripple', 'tickle', 'twist'];
  else if (cat === 'love') pool = ['sway', 'nuzzle', 'squash', 'wiggle', 'breathe'];
  else if (cat === 'sad') pool = ['slump', 'squash', 'breathe', 'nuzzle'];
  else if (cat === 'angry') pool = ['shake', 'drum', 'shiver', 'twist'];
  else if (cat === 'shock') pool = ['hop', 'pop', 'jiggle', 'spring'];
  else pool = ['bounce', 'slump', 'sway', 'squash', 'jiggle'];
  let kind = pool[Math.floor(Math.random() * pool.length)];
  if (kind === cuteLastKind && pool.length > 1) kind = pool[(pool.indexOf(kind) + 1) % pool.length];
  cuteLastKind = kind;
  return kind;
}

// 动作 → 表情 的几套预设搭配：动作发生时临时换上，停留结束自动回到用户原来选的表情。
// custom 模式则按 Config.cuteExprCustom 里用户逐条搭配的来（某条空着 = 保持原表情）。
const CUTE_EXPR_SOFT = {
  bounce: 'happy', sway: 'gentle', hop: 'chuckle', slump: 'dejected', shake: 'sulk', squash: 'squeeze',
  nuzzle: 'shy', poke: 'surprised', boop: 'shy', spin: 'laugh', wiggle: 'tehepero', jiggle: 'happy',
  stretch: 'yawn', wobble: 'wink', ripple: 'bubble', spring: 'beam', nod: 'smile', shiver: 'scared',
  breathe: 'dozing', tickle: 'laugh', drum: 'puff', twist: 'wink', swirl: 'star', pop: 'surprised',
};
const CUTE_EXPR_DRAMA = {
  bounce: 'beam', sway: 'love', hop: 'laugh', slump: 'melt', shake: 'rage', squash: 'squeeze',
  nuzzle: 'smitten', poke: 'dumbfounded', boop: 'shy', spin: 'dizzy', wiggle: 'tehepero', jiggle: 'gasp',
  stretch: 'yawn', wobble: 'panic', ripple: 'bubble', spring: 'shock', nod: 'smug', shiver: 'scared',
  breathe: 'dozing', tickle: 'laugh', drum: 'temper', twist: 'smug', swirl: 'star', pop: 'gasp',
};
const CUTE_EXPR_RANDOM_POOL = [
  'happy', 'laugh', 'wink', 'shy', 'love', 'star', 'blep', 'tehepero', 'puff', 'surprised',
  'smug', 'curious', 'dizzy', 'sleepy', 'yawn', 'squeeze', 'beam', 'grin', 'chuckle', 'tongue',
  'meow', 'gasp', 'smirkpro', 'gentle', 'proud', 'beg', 'sulk', 'rage', 'panic', 'oops',
];
// 动作 → 音效：auto 模式下每种动作默认配的那一种
const CUTE_SFX_AUTO = {
  bounce: 'bubble', sway: 'bell', hop: 'boing', slump: 'squish', shake: 'squish', squash: 'pop',
  nuzzle: 'twinkle', poke: 'bubble', boop: 'pop', spin: 'chime', wiggle: 'marimba', jiggle: 'bubble',
  stretch: 'harp', wobble: 'bell', ripple: 'splash', spring: 'boing', nod: 'woodblock', shiver: 'squish',
  breathe: 'purr', tickle: 'twinkle', drum: 'drum', twist: 'clink', swirl: 'chime', pop: 'pop',
};
const CUTE_SFX_TIMBRES = [
  'bubble', 'bell', 'squish', 'chime', 'drum', 'pop', 'boing', 'twinkle',
  'marimba', 'harp', 'blip', 'splash', 'clink', 'whoosh', 'woodblock', 'frog', 'kiss', 'purr',
];

/** 按当前「动作→表情」设置，算出某个动作该临时换成哪套表情；空字符串表示不换 */
function resolveCuteExprPreset(kind) {
  const mode = Config.cuteMotionExpr || 'off';
  if (mode === 'off') return '';
  if (mode === 'custom') return (Config.cuteExprCustom && Config.cuteExprCustom[kind]) || '';
  if (mode === 'random') {
    const pool = CUTE_EXPR_RANDOM_POOL;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  const table = mode === 'drama' ? CUTE_EXPR_DRAMA : CUTE_EXPR_SOFT;
  return table[kind] || '';
}

/** 卖萌小动作开始时调用：临时换上一张搭配好的表情，停留结束后自动还原 */
function triggerCuteReact(kind) {
  if (FaceState.source !== 'generated') return false;
  // 戳击 / 揪起 / 坠落反应和入场表情优先，不跟它们抢
  if (FaceState.reactTimer > 0 || entranceFace) return false;
  const hold = Math.max(0.2, Math.min(6, Number.isFinite(Config.cuteMotionExprHold) ? Config.cuteMotionExprHold : 1.5));
  // 自由变换模式：不换整张预设，只临时替换选中的五官（眼型 / 嘴型 / 眉毛）
  if ((Config.cuteMotionExpr || 'off') === 'free') {
    const f = Config.cuteExprFree || {};
    const free = { eye: f.eye || '', mouth: f.mouth || '', brow: f.brow || '' };
    if (!free.eye && !free.mouth && !free.brow) return false;
    const same = FaceState.cuteReactFree
      && FaceState.cuteReactFree.eye === free.eye
      && FaceState.cuteReactFree.mouth === free.mouth
      && FaceState.cuteReactFree.brow === free.brow;
    if (FaceState.cuteReactTimer > 0 && same) {
      FaceState.cuteReactTimer = hold;
      return true;
    }
    FaceState.cuteReactPresetId = '';
    FaceState.cuteReactFree = free;
    FaceState.cuteReactTimer = hold;
    FaceState.blinkTimer = -1;
    FaceState.blinkValue = 0;
    syncVoiceProfile();
    redrawFace({ blink: 0, settle: false });
    return true;
  }
  const presetId = resolveCuteExprPreset(kind);
  if (!presetId || !EXPRESSION_PRESETS.some(p => p.id === presetId)) return false;
  // 连续抽到同一张脸：只续时间，不重画，避免特效闪一下
  if (FaceState.cuteReactTimer > 0 && FaceState.cuteReactPresetId === presetId && !FaceState.cuteReactFree) {
    FaceState.cuteReactTimer = hold;
    return true;
  }
  FaceState.cuteReactPresetId = presetId;
  FaceState.cuteReactFree = null;
  FaceState.cuteReactTimer = hold;
  FaceState.blinkTimer = -1;
  FaceState.blinkValue = 0;
  syncVoiceProfile();
  redrawFace({ blink: 0, settle: false });
  return true;
}

/** 卖萌小动作开始时调用：按设置播放对应的那一种轻音效 */
function playCuteMotionSfx(kind) {
  const mode = Config.cuteMotionSfx || 'auto';
  if (mode === 'off') return false;
  let timbre;
  if (mode === 'auto') timbre = CUTE_SFX_AUTO[kind] || 'bubble';
  else if (mode === 'random') timbre = CUTE_SFX_TIMBRES[Math.floor(Math.random() * CUTE_SFX_TIMBRES.length)];
  else timbre = mode;
  const intensity = Math.max(0.35, Math.min(1, (Config.cuteMotionAmp || 1) * 0.75));
  try { return puddingAudio.playCuteSfx(timbre, intensity); } catch (e) { return false; }
}

function cueCuteStep(t, px, py, pz, nx, ny, nz, strength, ix = 0, iy = 0, iz = 0, radiusFrac = 0.62) {
  cuteStepQueue.push({ t, px, py, pz, nx, ny, nz, strength, ix, iy, iz, radiusFrac });
}
function applyCuteStep(st, amp) {
  if (!currentBody || !currentBody.hit || !currentBody.solver) return;
  const R = currentBody.bodyRadius || 3.2;
  currentBody.group.updateWorldMatrix(true, false);
  _cutePoint.set(st.px, st.py, st.pz).applyMatrix4(currentBody.group.matrixWorld);
  _cuteNormal.set(st.nx, st.ny, st.nz).transformDirection(currentBody.group.matrixWorld).normalize();
  if (st.ix || st.iy || st.iz) {
    _cuteImpulse.set(st.ix, st.iy, st.iz);
    const mag = _cuteImpulse.length();
    if (mag > 1e-6) {
      _cuteImpulse.transformDirection(currentBody.group.matrixWorld).multiplyScalar(mag * amp);
      currentBody.solver.addImpulse(_cuteImpulse.x, _cuteImpulse.y, _cuteImpulse.z, 1);
    }
  }
  currentBody.hit(_cutePoint, { worldNormal: _cuteNormal, strength: st.strength * amp, radius: R * st.radiusFrac });
}
function cueSquashRelease(amp) {
  // 压扁结束后的自动松开：向上整体冲量 + 顶部接触脉冲
  if (cuteSquashRelease > 0) return;
  cuteSquashRelease = 0.34;
  cuteSquashAmp = amp;
}
let _cuteSquashBody = null, _cuteRestSpan = 1;
function cuteSquashRatio() {
  const b = currentBody;
  if (!b || !b.solver || !b.phys || !b.phys.surfaceIndices || !b.phys.bodyNodeCount) return 1;
  const ids = b.phys.surfaceIndices, bodyCount = b.phys.bodyNodeCount;
  if (_cuteSquashBody !== b) {
    _cuteSquashBody = b;
    _cuteRatioBase = 1;
    _cuteRatioBaseBody = b;
    _cuteSquashHold = 0;
    _cuteSettleTimer = 0;
    const rest = b.solver.restPos;
    let lo = Infinity, hi = -Infinity;
    for (const id of ids) { if (id >= bodyCount) continue; const y = rest[id * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
    _cuteRestSpan = Math.max(0.2, hi - lo);
  }
  const x = b.solver.x;
  let lo = Infinity, hi = -Infinity;
  for (const id of ids) { if (id >= bodyCount) continue; const y = x[id * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
  return (hi - lo) / _cuteRestSpan;
}
function updateCuteMotion(dt) {
  if (!Config.cuteMotion || !currentBody || !currentBody.hit) {
    cuteMotionTimer = 1.6; cuteSquashRelease = 0; cuteStepQueue.length = 0; return;
  }
  // 用户正在拖 / 正在做戳击反应 / 开场镜头还在演：不抢戏
  if (isDragging || currentBody.isDragging || FaceState.reactTimer > 0) return;
  const amp = Math.max(0.4, Math.min(1.6, Config.cuteMotionAmp || 1));
  const freq = Math.max(0.5, Math.min(2, Config.cuteMotionFreq || 1));
  // 多段动作的后续节拍（摇摆、颤抖、打转等）
  for (let i = cuteStepQueue.length - 1; i >= 0; i--) {
    const st = cuteStepQueue[i];
    st.t -= dt;
    if (st.t <= 0) { cuteStepQueue.splice(i, 1); applyCuteStep(st, amp); }
  }
  // 「被压扁又突然松开」的第二段：压扁结束后给一个向上的整体冲量 + 顶部接触脉冲，
  // 让果冻自己弹回去。同样只往现有求解器加能量，不另起一套物理。
  if (cuteSquashRelease > 0) {
    cuteSquashRelease -= dt;
    if (cuteSquashRelease <= 0) {
      const relAmp = cuteSquashAmp || amp;
      const R2 = currentBody.bodyRadius || 3.2;
      currentBody.solver.addImpulse(0, (13 + Math.random() * 4) * relAmp, 0, 1);
      currentBody.group.updateWorldMatrix(true, false);
      _cutePoint.set(0, R2 * 0.04, 0);
      _cuteNormal.set(0, 1, 0);
      _cutePoint.applyMatrix4(currentBody.group.matrixWorld);
      _cuteNormal.transformDirection(currentBody.group.matrixWorld).normalize();
      currentBody.hit(_cutePoint, { worldNormal: _cuteNormal, strength: 105 * relAmp, radius: R2 * 0.8 });
      _cuteSquashHold = 0;
      _cuteSettleTimer = 0;
    }
  }
  // 被真压扁（戳下去、拍扁、摔扁）时自动安排一次松开，不必等动作轮盘抽到「压扁」。
  // 基准是「当前静止形状」而不是建模原始形状：软果冻靠重力塌下来不算压扁，
  // 也不会因此自己蹦起来进入死循环。必须相对基准压下去一截、并保持一小会儿才松开。
  if (cuteReleaseCooldown > 0) cuteReleaseCooldown -= dt;
  if (cuteSquashRelease <= 0 && cuteStepQueue.length === 0) {
    const ratio = cuteSquashRatio();
    // 学习静止基准：比例稳定一段时间后更新（软果冻塌下来的样子就是它的“平时”）。
    if (_cuteRatioBaseBody !== currentBody) { _cuteRatioBase = ratio; _cuteRatioBaseBody = currentBody; _cuteSettleTimer = 0; }
    if (Math.abs(ratio - _cuteRatioBase) < 0.02) {
      _cuteSettleTimer += dt;
      if (_cuteSettleTimer > 0.6) _cuteRatioBase = _cuteRatioBase * 0.7 + ratio * 0.3;
    } else {
      _cuteSettleTimer = 0;
    }
    const squashed = ratio < _cuteRatioBase * 0.9 && ratio < 0.9;
    if (squashed) _cuteSquashHold += dt; else _cuteSquashHold = 0;
    if (cuteReleaseCooldown <= 0 && squashed && _cuteSquashHold > 0.12) {
      const depth = Math.max(0.35, Math.min(1, (_cuteRatioBase - ratio) / Math.max(0.08, _cuteRatioBase * 0.18)));
      cueSquashRelease(amp * depth);
      cuteReleaseCooldown = 2.4;
      _cuteSquashHold = 0;
    }
  }
  cuteMotionTimer -= dt;
  if (cuteMotionTimer > 0) return;
  const R = currentBody.bodyRadius || 3.2;
  const kind = pickCuteMotionKind();
  // 动作开始的同时：临时换表情 + 播轻音效（两者都受各自设置控制）
  triggerCuteReact(kind);
  playCuteMotionSfx(kind);
  const s = (cuteMotionSide = -cuteMotionSide);
  let next = 2.6 + Math.random() * 2.4;
  const r = Math.random();
  // 每个动作都以「果冻局部坐标」描述：先排队，再在到期时转成世界脉冲，保证动作受物理约束。
  switch (kind) {
    case 'bounce':   // 头顶轻轻一弹
      cueCuteStep(0, 0, R * 0.94, 0, 0, 1, 0, 92 + r * 18, 0, 10, 0);
      next = 2.6 + Math.random() * 2.4; break;
    case 'sway':     // 左右慢慢摇
      cueCuteStep(0, s * R * 0.92, R * 0.18, 0, s, 0, 0, 80 + r * 16, s * 8, 0, 0);
      next = 2.8 + Math.random() * 2.0; break;
    case 'hop':      // 蹦一下：更短间隔、稍大一点
      cueCuteStep(0, 0, R * 0.92, 0, 0, 1, 0, 132 + r * 24, 0, 16, 0);
      next = 1.8 + Math.random() * 1.2; break;
    case 'slump':    // 软软地往下塌一下
      cueCuteStep(0, 0, R * 0.96, 0, 0, 1, 0, 62 + r * 16, 0, -5, 0);
      next = 3.4 + Math.random() * 2.6; break;
    case 'shake':    // 生气：左右快速各晃一下
      cueCuteStep(0, s * R * 0.90, R * 0.22, 0, s, 0, 0, 96 + r * 18, s * 8, 0, 0);
      next = 1.5 + Math.random() * 1.0; break;
    case 'squash':   // 被压扁又突然松开：先向下压，0.34 秒后弹起
      cueCuteStep(0, 0, R * 0.98, 0, 0, -1, 0, 210 + r * 40, 0, -5, 0);
      cueSquashRelease(amp);
      next = 2.6 + Math.random() * 2.0; break;
    case 'nuzzle':   // 左右蹭蹭
      cueCuteStep(0, s * R * 0.82, R * 0.36, R * 0.35, s * 0.85, -0.1, 0.5, 74 + r * 12, s * 4, 0, 0);
      cueCuteStep(0.20, -s * R * 0.82, R * 0.36, R * 0.35, -s * 0.85, -0.1, 0.5, 66 + r * 10, -s * 4, 0, 0);
      next = 2.2 + Math.random() * 1.4; break;
    case 'poke':     // 轻戳一下
      cueCuteStep(0, 0, R * 0.95, 0, 0, 1, 0, 150 + r * 20, 0, 3, 0);
      next = 2.2 + Math.random() * 1.4; break;
    case 'boop':     // 从正面顶顶
      cueCuteStep(0, 0, R * 0.15, R * 0.88, 0, 0, 1, 110 + r * 20, 0, 0, 5);
      next = 2.4 + Math.random() * 1.4; break;
    case 'spin':     // 原地转圈
      cueCuteStep(0.00, R * 0.82, R * 0.42, 0, 0, 0, 1, 66 + r * 10, 0, 0, 3);
      cueCuteStep(0.14, 0, R * 0.42, R * 0.82, -1, 0, 0, 66 + r * 10, -3, 0, 0);
      cueCuteStep(0.28, -R * 0.82, R * 0.42, 0, 0, 0, -1, 66 + r * 10, 0, 0, -3);
      next = 3.0 + Math.random() * 1.4; break;
    case 'wiggle':   // 扭一扭
      cueCuteStep(0, s * R * 0.88, R * 0.24, R * 0.35, s * 0.8, 0, 0.6, 82 + r * 12, s * 5, 0, 2);
      cueCuteStep(0.20, -s * R * 0.88, R * 0.24, R * 0.35, -s * 0.8, 0, 0.6, 78 + r * 12, -s * 5, 0, 2);
      next = 1.6 + Math.random() * 0.9; break;
    case 'jiggle':   // 轻抖两下
      cueCuteStep(0, 0, R * 0.94, 0, 0, 1, 0, 70 + r * 10, 0, 6, 0);
      cueCuteStep(0.14, 0, R * 0.94, 0, 0, -1, 0, 46 + r * 8, 0, -1, 0);
      next = 2.4 + Math.random() * 1.4; break;
    case 'stretch':  // 伸懒腰
      cueCuteStep(0, 0, R * 0.96, 0, 0, 1, 0, 120 + r * 16, 0, 10, 0);
      next = 3.0 + Math.random() * 1.6; break;
    case 'wobble':   // 左右晃荡三下
      cueCuteStep(0.00, s * R * 0.92, R * 0.20, 0, s, 0, 0, 86, s * 6, 0, 0);
      cueCuteStep(0.20, -s * R * 0.92, R * 0.20, 0, -s, 0, 0, 70, -s * 6, 0, 0);
      cueCuteStep(0.40, s * R * 0.92, R * 0.20, 0, s, 0, 0, 58, s * 6, 0, 0);
      next = 3.0 + Math.random() * 1.6; break;
    case 'ripple':   // 斜向波纹抖
      cueCuteStep(0.00, s * R * 0.6, R * 0.2, R * 0.5, s * 0.7, 0, 0.7, 76, s * 4, 0, 0);
      cueCuteStep(0.14, -s * R * 0.6, R * 0.2, R * 0.5, -s * 0.7, 0, 0.7, 68, -s * 4, 0, 0);
      cueCuteStep(0.28, s * R * 0.6, R * 0.2, R * 0.5, s * 0.7, 0, 0.7, 58, s * 4, 0, 0);
      next = 2.4 + Math.random() * 1.2; break;
    case 'spring':   // 弹簧弹三下
      cueCuteStep(0.00, 0, R * 0.96, 0, 0, -1, 0, 95 + r * 12, 0, -3, 0);
      cueCuteStep(0.20, 0, R * 0.96, 0, 0, 1, 0, 190 + r * 20, 0, 16, 0);
      cueCuteStep(0.42, 0, R * 0.96, 0, 0, 1, 0, 80 + r * 12, 0, 6, 0);
      next = 3.0 + Math.random() * 1.4; break;
    case 'nod':      // 点点头
      cueCuteStep(0.00, 0, R * 0.52, R * 0.78, 0, -0.35, 0.94, 86 + r * 10, 0, 0, -3);
      cueCuteStep(0.24, 0, R * 0.58, R * 0.82, 0, 0.5, 0.86, 64 + r * 8, 0, 0, 3);
      next = 2.6 + Math.random() * 1.4; break;
    case 'shiver':   // 颤一颤
      cueCuteStep(0.00, s * R * 0.8, R * 0.32, 0, s, 0, 0, 44, s * 2, 0, 0);
      cueCuteStep(0.09, -s * R * 0.8, R * 0.32, 0, -s, 0, 0, 38, -s * 2, 0, 0);
      cueCuteStep(0.18, s * R * 0.8, R * 0.32, 0, s, 0, 0, 34, s * 2, 0, 0);
      cueCuteStep(0.27, -s * R * 0.8, R * 0.32, 0, -s, 0, 0, 28, -s * 2, 0, 0);
      next = 2.2 + Math.random() * 1.2; break;
    case 'breathe':  // 慢慢呼吸
      cueCuteStep(0.00, 0, R * 0.95, 0, 0, 1, 0, 44 + r * 6, 0, 2, 0);
      cueCuteStep(0.90, 0, R * 0.95, 0, 0, -1, 0, 38 + r * 6, 0, -1, 0);
      next = 4.2 + Math.random() * 1.4; break;
    case 'tickle':   // 挠痒痒
      cueCuteStep(0.00, s * R * 0.9, R * 0.10, R * 0.5, s * 0.6, 0.2, 0.75, 54);
      cueCuteStep(0.13, -s * R * 0.9, R * 0.10, R * 0.5, -s * 0.6, 0.2, 0.75, 50);
      cueCuteStep(0.26, s * R * 0.9, R * 0.10, R * 0.5, s * 0.6, 0.2, 0.75, 44);
      next = 2.0 + Math.random() * 1.0; break;
    case 'drum':     // 拍打
      cueCuteStep(0.00, 0, R * 0.90, 0, 0, -1, 0, 90, 0, -3, 0);
      cueCuteStep(0.16, 0, R * 0.90, 0, 0, 1, 0, 110, 0, 6, 0);
      cueCuteStep(0.32, 0, R * 0.90, 0, 0, -1, 0, 80, 0, -2, 0);
      next = 2.8 + Math.random() * 1.4; break;
    case 'twist':    // 扭扭腰
      cueCuteStep(0.00, R * 0.8, R * 0.32, R * 0.35, 0, 0, 1, 78, 0, 0, 3);
      cueCuteStep(0.18, -R * 0.8, R * 0.32, -R * 0.35, 0, 0, -1, 78, 0, 0, -3);
      next = 2.8 + Math.random() * 1.4; break;
    case 'swirl':    // 绕圈打转
      cueCuteStep(0.00, R * 0.7, R * 0.25, 0, 0, 0, 1, 64, 0, 0, 4);
      cueCuteStep(0.13, 0, R * 0.25, R * 0.7, -1, 0, 0, 64, -4, 0, 0);
      cueCuteStep(0.26, -R * 0.7, R * 0.25, 0, 0, 0, -1, 64, 0, 0, -4);
      cueCuteStep(0.39, 0, R * 0.25, -R * 0.7, 1, 0, 0, 64, 4, 0, 0);
      next = 3.2 + Math.random() * 1.4; break;
    case 'pop':      // 突然冒起
      cueCuteStep(0, 0, R * 0.85, 0, 0, 1, 0, 120 + r * 16, 0, 22, 0);
      next = 2.6 + Math.random() * 1.2; break;
    default:
      cueCuteStep(0, 0, R * 0.94, 0, 0, 1, 0, 92 + r * 18, 0, 10, 0);
      next = 2.6 + Math.random() * 2.4; break;
  }
  next /= freq;
  cuteMotionCount++;
  cuteMotionTimer = next;
}

function hideSpeechBubble() {
  speechState.visible = false;
  if (speechBubbleEl) {
    // 【第 67 轮】摘掉 show 之后不能立刻隐藏元素：CSS 的退场过渡
    // （opacity + transform 收回去）需要这几百毫秒才放得出来。
    // 以前这里同时把 style.opacity 清成空字符串，等于把过渡目标一起删了，
    // 气泡「啪」一下直接消失 —— 用户说的「没有过渡」就是这一行造成的。
    // 现在什么都不清，交给 transition 自己跑完；下次 sayLine 加回 show 时
    // 会从收起后的状态重新弹出来。
    speechBubbleEl.classList.remove('show');
    speechBubbleEl.classList.remove('bump');
  }
}

/** 揪起来的音效状态 */
let grabSoundHeld = false;
let grabLiftReacted = false;
let grabSoundStartAt = 0;
let grabStartY = 0;
let grabLiftPeak = 0;
let grabLaunchAt = 0;

/** 一次「拍击」：果冻声 + 角色声一起（可分别关闭） */
let lastSlapAt = 0;
function playTapSound(intensity = 0.55, force = false, skipVoice = false) {
  const now = performance.now();
  if (!force && now - lastSlapAt < 90) return;
  lastSlapAt = now;
  const profile = voiceProfileNow();
  puddingAudio.setProfile(profile);
  // 先用「这一下」的时间戳做基准，再把角色声排在它后面 voiceDelay 处
  const t0 = puddingAudio.now();
  puddingAudio.playSlap(intensity);
  // 台词正在念的时候不再叠一层「唔」，否则两个声音撞在一起听不清
  if (!skipVoice) puddingAudio.playVoice(profile, intensity, null, t0);
}

container.addEventListener('pointerdown', (e) => {
  if (doorIntro.active || !doorIntro.played) return;
  if (e.button !== 0) return;
  // 单指「移动镜头」模式：触屏拖动交给 OrbitControls 平移，不去抓 / 戳果冻。
  if (cameraFingerPan && e.pointerType === 'touch') return;
  // 首次手势解锁音频
  puddingAudio.ensure();
  rangeRingGroup.visible = false;

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  // ---- 先看点在不在道具上：点中道具 = 拖道具（不抢果冻）----
  const hitProp = sceneProps.pick(raycaster);
  if (hitProp) {
    camera.getWorldDirection(_tapCameraDir);
    _tapWorldPoint.copy(hitProp.group.position);
    sceneProps.beginDrag(hitProp, _tapWorldPoint, _tapCameraDir);
    container.setPointerCapture(e.pointerId);
    controls.enabled = false;
    puddingAudio.ensure();
    puddingAudio.playGrab(0.45);
    return;
  }

  if (!currentBody) return;

  if (tapMeshesBody !== currentBody) setTapMeshesBody(currentBody);
  const intersects = raycaster.intersectObjects(tapMeshes);

  if (intersects.length > 0) {
    arrivalGreeting = null;
    cancelJellyEntrance(currentBody);
    entranceEffects.clear();
  landingEffects.clear();
    finishEntranceFace();
    if (!Config.isFixed) {
      isDragging = true;
      currentBody.isDragging = true;
      controls.enabled = false;

      camera.getWorldDirection(_tapCameraDir);
      dragPlane.setFromNormalAndCoplanarPoint(_tapCameraDir, intersects[0].point);

      dragOffset.copy(currentBody.group.position).sub(intersects[0].point);
      currentBody.zeroVelocity();
      currentBody.grab(intersects[0].point);
      container.setPointerCapture(e.pointerId);
      // 被揪起来：角色「唔！」+ 果冻黏滞声
      grabSoundHeld = false;
      grabLiftReacted = false;
      grabLiftPeak = 0;
      grabSoundStartAt = performance.now();
      grabStartY = currentBody.group.position.y;
      grabSweatEffects.clear();
      puddingAudio.ensure();
      syncVoiceProfile();
      // 被揪起来了：要是会说话，就让台词代替那声「唔」
      const spokeOnGrab = Config.speechOn && sayLine('grab');
      if (!spokeOnGrab) puddingAudio.playGrab(0.7);
    } else {
      // Local contact excites the existing volumetric solver for both tools.
      const hitPoint = intersects[0].point;
      const useSmack = FaceState.smackMode === 'on';
      if (intersects[0].face?.normal) {
        _tapFaceNormal.copy(intersects[0].face.normal)
          .applyNormalMatrix(_tapNormalMatrix.getNormalMatrix(intersects[0].object.matrixWorld)).normalize();
      } else {
        _tapFaceNormal.copy(raycaster.ray.direction).negate();
      }
      if (useSmack) {
        // A spoon contacts a local patch. The elastic constraints carry that
        // compression through the body instead of pushing almost every node.
        const radiusScale = (FaceState.smackRadius == null ? 1 : FaceState.smackRadius);
        const bodyR = currentBody.bodyRadius || 3.3;
        currentBody.smack(hitPoint, _tapFaceNormal, {
          radius: Math.max(bodyR * .14, bodyR * .30 * radiusScale),
        });
        currentBody.jiggleTime = 0.5;
      } else {
        currentBody.hit(hitPoint, {worldNormal:_tapFaceNormal});
      }
      // 表情联动（拍打 / 戳击都算）
      if (FaceState.pokeReact) triggerFaceReact(useSmack ? 1.15 : 1.0);
      // 当作一次拍击：果冻晃一下 + 角色「唔」一声；
      // 如果台词气泡会说话，就让台词代替那声「唔」，避免两个声音撞车
      const spoke = Config.speechOn && sayLine('poke');
      playTapSound(useSmack ? 1.15 : 1.0, false, spoke);
    }
  }
});

container.addEventListener('pointermove', (e) => {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  // 拖着道具走
  if (sceneProps.dragging) {
    sceneProps.moveDrag(raycaster);
    rangeRingGroup.visible = false;
    return;
  }

  updateRangeIndicator();

  if (!isDragging || !currentBody) return;

  const intersectPlane = new THREE.Vector3();
  let dragDamp = e.pointerType === 'touch' ? 0.5 : 1.0;

  if (raycaster.ray.intersectPlane(dragPlane, intersectPlane)) {
    const target = intersectPlane.add(dragOffset);
    // XPBD：抓点直接驱动一组物理节点，产生真实的局部拉伸
    currentBody.moveGrab(target);

    // 升空反馈：被拎高到一定高度时才「哇——」一次
    //   · 每次拖拽最多两次（再高会再惊呼一次），并且要有最小间隔
    const lift = currentBody.grabLiftWorld();
    grabLiftPeak = Math.max(grabLiftPeak, lift);
    const launchStage = grabSoundHeld ? (grabLiftPeak > 2.2 ? 2 : 1) : 1;
    const liftHigh = lift > 0.85;
    if (liftHigh) {
      if (!entranceMotionPreference.matches) grabSweatEffects.show(currentBody);
      if (!grabLiftReacted) {
        grabLiftReacted = true;
        // 拎高那一刻优先用「被揪起来」的表情（m29031）；关掉开关才退回戳击表情
        if (FaceState.grabReact) triggerFaceReact(1.15, 'grab');
        else if (FaceState.pokeReact) triggerFaceReact(1.15);
      }
    }
    const needNext = (grabSoundHeld === false && lift > 0.85)
      || (grabSoundHeld === 1 && lift > 2.2 && performance.now() - grabLaunchAt > 900);
    if (needNext && performance.now() - grabSoundStartAt < 6000) {
      grabSoundHeld = launchStage;
      grabLaunchAt = performance.now();
      puddingAudio.playLaunch(Math.min(1, 0.35 + lift * 0.28));
    }
  }
});

container.addEventListener('pointerleave', () => {
  rangeRingGroup.visible = false;
});

function finishPointerDrag() {
  // 松手：道具
  if (sceneProps.dragging) {
    sceneProps.endDrag();
    controls.enabled = true;
    rangeRingGroup.visible = false;
    return;
  }
  if (isDragging && currentBody) {
    isDragging = false;
    currentBody.isDragging = false;
    controls.enabled = true;
    // Release keeps the velocities already produced by the XPBD grab constraint.
    // Pull distance controls feedback only; it must not add a second throw impulse.
    const pullLen = currentBody.grabLocalTarget && currentBody.grabLocal
      ? currentBody.grabLocalTarget.distanceTo(currentBody.grabLocal) : 0;
    // 【坠落表情】被拎到半空中松手时，这一下不要抢「戳击」反应：
    //   否则松手先闪一下「惊讶」，0.5 秒后果冻落地才换成「呆住」，
    //   两次表情挤在一起，看起来就像坠落表情根本没生效。
    //   拎得高（>0.6）就交给落地检测去触发 fall，松手这一下不弹表情。
    const releaseLift = currentBody.grabLiftWorld();
    const willFall = releaseLift > 0.6;
    const wasGrabReact = FaceState.reactKind === 'grab' && FaceState.reactTimer > 0;
    if (wasGrabReact) {
      // 揪起来的表情开始收尾：正常情况下不会走到这里（拎高就交给 fall），
      // 只有「举起一点又放下」时才会，给个短尾巴自然回弹。
      FaceState.reactTimer = Math.min(FaceState.reactTimer, 0.18);
    } else if (!willFall && pullLen > 0.25 && FaceState.pokeReact) {
      triggerFaceReact(Math.min(pullLen * 2.2, 5.0) * 0.16);
    }
    currentBody._markReleasedFromDrag();
    landingEffects.arm(currentBody, entranceMotionPreference.matches);
    currentBody.release();
    // Releasing a grab is not an impact; collision callbacks supply landing sound.
    // 被揪着甩出去之后的一声「啊」/ 松口气
    if (grabLiftPeak > 0.9) {
      puddingAudio.playVoice(voiceProfileNow(), Math.min(1, 0.3 + grabLiftPeak * 0.25), 'sigh');
    }
    grabLiftPeak = 0;
    grabSoundHeld = false;
    // Stop emitting on the next update; existing drops finish their fall.
  }
  rangeRingGroup.visible = false;
}
container.addEventListener('pointerup', finishPointerDrag);
container.addEventListener('pointercancel', finishPointerDrag);
container.addEventListener('lostpointercapture', finishPointerDrag);
window.addEventListener('blur', finishPointerDrag);

// ==========================================
// 滚轮缩放：无极连续（绕 OrbitControls 的目标点做半径缓动）
// ==========================================
const ZOOM = {
  target: 0,
  current: 0,
  initialized: false,
  stepPer100Px: 0.90,   // 每滚 100px 只缩 10%，无极细腻
};

function zoomRadiusNow() {
  return camera.position.distanceTo(controls.target);
}

function setZoomRadius(r) {
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) return;
  dir.setLength(r);
  camera.position.copy(controls.target).add(dir);
}

ZOOM.target = zoomRadiusNow();
ZOOM.current = ZOOM.target;
ZOOM.initialized = true;
// Keep the saved default composition inside OrbitControls' distance limit.
controls.maxDistance = Math.max(controls.maxDistance, ZOOM.current);
doorIntro.prime();

// ==========================================
// 触屏双指捏合缩放（手机端）
//   OrbitControls 的 dolly 被关掉了（滚轮改成连续缩放），
//   触屏又没有 wheel 事件，所以要自己实现捏合。
// ==========================================
const pinch = { active: false, startDist: 0, startRadius: 0 };

function touchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

renderer.domElement.addEventListener('touchstart', (e) => {
  if (doorIntro.active || !doorIntro.played) return;
  if (e.touches.length === 2) {
    e.preventDefault();
    pinch.active = true;
    pinch.startDist = Math.max(1, touchDistance(e.touches));
    pinch.startRadius = zoomRadiusNow();
    ZOOM.target = pinch.startRadius;
    // 捏合期间不要继续拖果冻
    if (isDragging && currentBody) {
      isDragging = false;
      currentBody.isDragging = false;
      currentBody.release();
    }
  }
}, { passive: false });

renderer.domElement.addEventListener('touchmove', (e) => {
  if (!pinch.active || e.touches.length !== 2) return;
  e.preventDefault();
  const d = Math.max(1, touchDistance(e.touches));
  // 手指分开 = 放大 = 半径变小
  const ratio = pinch.startDist / d;
  ZOOM.target = THREE.MathUtils.clamp(
    pinch.startRadius * ratio,
    controls.minDistance,
    controls.maxDistance
  );
  ZOOM.current = ZOOM.target;   // 触屏要跟手，不做缓动
}, { passive: false });

renderer.domElement.addEventListener('touchend', (e) => {
  if (pinch.active && e.touches.length < 2) {
    pinch.active = false;
    ZOOM.current = ZOOM.target;
  }
}, { passive: true });

window.addEventListener('wheel', (e) => {
  if (doorIntro.active || !doorIntro.played) return;
  if (!renderer.domElement.contains(e.target)) return;
  e.preventDefault();

  // 注意 deltaY 的方向：向上滚（想放大）时 deltaY 是负数
  // 所以这里取 -px，保证「向上滚 = 放大（拉近）」「向下滚 = 缩小（推远）」
  let px = e.deltaY;
  if (e.deltaMode === 1) px *= 16;
  else if (e.deltaMode === 2) px *= 100;

  // 乘性缩放：连续、无极，不是按「档」跳
  const factor = Math.pow(ZOOM.stepPer100Px, -px / 100);
  ZOOM.target = THREE.MathUtils.clamp(
    ZOOM.target * factor,
    controls.minDistance,
    controls.maxDistance
  );
}, { passive: false });

const clock = new THREE.Clock();
let fpsAccum = 0, fpsFrames = 0, fpsValue = 0;
let hudTimer = 0;
let shadowFrameParity = 0;

renderer.setAnimationLoop(() => {
  const elapsed = clock.getDelta();
  const dt = Math.min(elapsed, 0.05);

  // Display actual wall-clock FPS; the physics timestep cap must not impose
  // a false 20 FPS minimum on the counter.
  fpsAccum += elapsed;
  fpsFrames++;
  if (fpsAccum >= 0.5) {
    fpsValue = fpsFrames / fpsAccum;
    fpsAccum = 0; fpsFrames = 0;
  }

  updateFaceAnimation(dt);
  updateGaze(dt);
  room.update(dt);
  // 音箱跟着背景音乐律动；没有音乐时就只是极轻的呼吸
  const bgmLevel = bgm ? bgm.updateLevel(dt) : 0;
  if (roomSpeaker) roomSpeaker.update(bgmLevel, dt, Boolean(bgm.playing && !bgm.muted && bgm.volume > 0));
  // 窗外小景自己按时间推进，演完自动收画面（不多占室内任何画质设置）
  if (windowScenes) windowScenes.update(dt);
  windowVeil.update(dt);
  updateRoomLightTransition(elapsed);
  windowLighting.update(dt);
  const sceneDaylight = THREE.MathUtils.clamp(windowLighting.skylight.intensity / 0.42, 0.12, 1);
  const sceneNight = findScenePreset(WINDOW_SCENE_STATE.presetId).night === true;
  const sceneWeatherDim = WINDOW_SCENE_STATE.presetId === 'rainTruffle';
  WINDOW_AMBIENT_BASE.ambient = (sceneNight ? 0.065 : sceneWeatherDim ? 0.14 : 0.21) * sceneDaylight;
  WINDOW_AMBIENT_BASE.hemi = (sceneNight ? 0.09 : sceneWeatherDim ? 0.18 : 0.26) * sceneDaylight;
  ambientLight.intensity = WINDOW_AMBIENT_BASE.ambient;
  roomHemi.intensity = WINDOW_AMBIENT_BASE.hemi;
  ambientLight.color.copy(windowLighting.light.color);
  roomHemi.color.copy(windowLighting.light.color);
  roomHemi.groundColor.set(sceneNight ? '#4e526b' : '#b5a2a8');
  // 窗帘每帧推进开合：布自己会飘，窗光 / 环境光跟着遮挡系数一起变
  const curtainCover = curtains.update(dt);
  applyCurtainCoverLight(curtainCover);
  if (Config.flatLight) {
    // 绿幕 / 纯色素材模式：关掉窗光、吊灯与半球光，只用均匀环境光 + 一盏弱方向光照明
    // （方向光不带阴影，只保留高光和一点立体感，不受房间显隐影响）
    ambientLight.color.setRGB(1, 1, 1);
    ambientLight.intensity = 2.2;
    roomHemi.intensity = 0;
    windowLighting.group.visible = false;
    roomLampLight.intensity = 0;
    flatKeyLight.visible = Config.flatKeyLight !== false;
    flatKeyLight.intensity = Config.flatKeyLight !== false ? 2.2 : 0;
    ambientTransmission.update({ roomVisible: false, lamp: null });
  } else {
    flatKeyLight.visible = false;
    flatKeyLight.intensity = 0;
    ambientTransmission.update({ roomVisible: true, lamp: roomLampLight });
  }

  // ---- 场景道具：自己走物理（重力 / 盘子 / 互相碰撞 / 拖拽）----
  // 有道具在动时不许果冻休眠，否则道具会「悬空」压在果冻上不动
  BodyEnv.externalForce = Boolean(Config.propCollide && sceneProps.isActive());
  // ---- 摇晃盘子：盘面先动，再把盘面的速度「带」进果冻（必须在 update 之前）----
  // 顺序很重要：盘子的位置要在这一帧更新完，道具的 getPlate() 才读到新的盘面高度；
  // 果冻的惯性输入也要在它自己解算之前加进去，否则会慢一帧看起来「跟不上」。
  const shake = PlateShake.update(dt);
  sceneProps.update(dt);
  if (currentBody && shake) currentBody.followPlate(shake.dx, shake.dz, shake.vx, shake.vz, dt);
  if (currentBody) {
    if (entranceMotionPreference.matches) cancelJellyEntrance(currentBody);
    const pause = updateJellyEntrance(currentBody, dt, plate.position.x, plate.position.z);
    if (!pause) { plateGlue.prepare(currentBody); updateCuteMotion(dt); currentBody.update(dt); }
    centerJellyEntrance(currentBody, plate.position.x, plate.position.z);
  }
  updateEntranceFace(dt);
  // 果冻托住 / 推开场景道具（在软体求解之后做，避免道具穿过果冻掉到盘子上）
  if (Config.propCollide && sceneProps.list.length) sceneProps.supportOnBody(currentBody, dt);
  // ---- 吊灯被果冻顶开后的视觉跟随 ----
  // 障碍球的实际位置（含被顶开的偏移）同步给灯组，于是灯会「晃一下再荡回去」
  if (roomLampGroup.visible) {
    const off = LAMP_OBSTACLE.center;
    roomLampGroup.position.set(off.x, off.y - 0.20, off.z);
    roomLampLight.position.set(off.x, off.y - 0.20, off.z);
  }
  // Trace with this frame's light position and deformed body.
  updateCaustic(dt);
  updateWindowCaustic(dt);

  // 待机音：没有拖拽 / 没有戳击反应时，隔一阵轻轻哼一声
  const busyWithInput = isDragging || FaceState.reactTimer > 0 || (currentBody && currentBody.isDragging);
  // 只判断「有没有音符」，不生成整套实例（每帧建对象没必要）
  const hasNotesFx = FaceState.fxFollow
    ? (getFacePreset().extras || []).indexOf('notes') >= 0
    : FaceState.fxInstances.some(it => it.on && it.sid === 'notes');
  updateArrivalGreeting(dt);
  updateWindowReaction(dt);
  if (currentBody?.group.visible && !deferredEntrance) {
    puddingAudio.updateIdle(dt, { busy: busyWithInput || !!arrivalGreeting || speechState.visible || !!windowFaceReaction, allowHum: !hasNotesFx, mood: speechCategoryNow(), mode: Config.sfxIdleMode, profile: Config.sfxIdleMode === 'auto' ? voiceProfileNow() : undefined });
  }
  // 台词气泡：跟随 + 自动消失 + 待机自言自语
  updateSpeech(dt, busyWithInput);

  // 开场镜头（只播一次）：播的时候镜头完全归它管，不跑 OrbitControls。
  // 它自己会在加载遮罩消失之后开演，播完 / 被用户打断都会把机位还回来。
  const introWasRunning = doorIntro.active;
  const introActive = doorIntro.tick(elapsed);
  if (!introActive) {
    // 滚轮缩放缓动：逐帧向目标半径收敛（无极、顺滑）
    ZOOM.current += (ZOOM.target - ZOOM.current) * (1 - Math.exp(-14 * dt));
    if (Math.abs(ZOOM.current - ZOOM.target) < 0.001) ZOOM.current = ZOOM.target;
    setZoomRadius(ZOOM.current);
    controls.update();
    // controls.update 之后半径可能被它微调，但并不影响 target，无需同步
    ZOOM.current = zoomRadiusNow();
  }
  if (introWasRunning && !introActive) {
    // Intro restored the original camera and controls target; discard any radius
    // cached before the intro so the next controls frame cannot jump composition.
    ZOOM.target = zoomRadiusNow();
    ZOOM.current = ZOOM.target;
  }
  // 门的弹簧每一帧都要解：镜头结束那一下「自己关上 + 回弹」就发生在这里
  const prevDoorOpen = roomDoor.open;
  roomDoor.update(dt);
  // 门扇真正合拢、靠上门框的那一刻才响「咚」+ 门舌声（不是刚下令关门就响）
  if (prevDoorOpen > 0.06 && roomDoor.open <= 0.06 && roomDoor.target === 0) {
    try { puddingAudio.playDoorImpact(); } catch (_) { /* 音效失败不影响画面 */ }
  }
  entranceEffects.update(dt, currentBody, entranceMotionPreference.matches);
  landingEffects.update(dt, currentBody, entranceMotionPreference.matches);
  wetFootprints.update(dt, currentBody, entranceMotionPreference.matches);
  jellyEffects.update(dt, currentBody, entranceMotionPreference.matches);
  grabSweatEffects.update(dt, currentBody, isDragging, grabLiftPeak > 0.85, entranceMotionPreference.matches);

  try {
    // 性能降档时阴影隔帧刷新（肉眼几乎看不出，省掉一整通道的投影体绘制）。
    shadowFrameParity ^= 1;
    renderer.shadowMap.needsUpdate = shadowFrameParity === 0;
    renderSceneFrame();
    if (currentBody && roomDoor.plaqueDrawn) window.puddingLoading?.ready();
  } catch (error) {
    window.puddingLoading?.fail(error);
    renderer.setAnimationLoop(null);
    throw error;
  }

  // ---- HUD 刷新（每 0.5 秒一次，避免 DOM 抖动）----
  hudTimer += dt;
  if (hudTimer >= 0.15) {
    hudTimer = 0;
    const fpsEl = document.getElementById('hudFps');
    const physEl = document.getElementById('hudPhys');
    const stateEl = document.getElementById('hudState');
    const hud = document.getElementById('perfHud');
    if (fpsEl) fpsEl.textContent = fpsValue.toFixed(0);
    if (physEl) physEl.textContent = currentBody ? (currentBody.phys ? currentBody.phys.nodeCount + 'c' : '—') : '—';
    if (stateEl) {
      const sleeping = currentBody && currentBody.sleeping;
      stateEl.textContent = !currentBody ? '无' : (sleeping ? '休眠' : (currentBody.isDragging ? '拖拽' : '运行'));
      if (hud) hud.classList.toggle('sleeping', !!sleeping);
    }
  }
});

// 调试钩子（方便排查表情状态，不影响正常使用）
window.__puddingDebug = {
  get currentBody() { return currentBody; },
  get cuteMotion() { return { on: Config.cuteMotion === true, style: Config.cuteMotionStyle || 'auto', count: cuteMotionCount, timer: cuteMotionTimer, exprMode: Config.cuteMotionExpr, exprHold: Config.cuteMotionExprHold, sfx: Config.cuteMotionSfx, sfxVol: Config.cuteMotionSfxVol, reactTimer: FaceState.cuteReactTimer, reactPreset: FaceState.cuteReactPresetId }; },
  triggerCuteReact,
  playCuteMotionSfx,
  resolveCuteExprPreset,
  refreshCuteMotionUI,
  /** 立刻让当前表情触发一次指定的卖萌动作（测试用） */
  triggerCuteMotionNow: (forceKind) => {
    const kind = CUTE_MOTION_KINDS.includes(forceKind) ? forceKind : pickCuteMotionKind();
    triggerCuteReact(kind);
    playCuteMotionSfx(kind);
    return kind;
  },
  reactToWindowShow,
  windowScenes,
  get speechState() { return speechState; },
  get windowFaceReaction() { return windowFaceReaction; },
  get expressionMood() { return { parts: facePartCatsNow(), flavor: expressionFlavorNow(), speechCat: speechCategoryNow() }; },
  get activePresetId() { return activePresetNow().id; },
  faceState: FaceState,
  get entranceFace() { return entranceFace ? { phase: entranceFace.phase, preset: entranceFace.preset } : null; },
  get arrivalGreeting() { return arrivalGreeting ? { needsLanding: arrivalGreeting.needsLanding, age: arrivalGreeting.age, landedFor: arrivalGreeting.landedFor } : null; },
  jellyEffects,
  grabSweatEffects,
  entranceEffects,
  landingEffects,
  wetFootprints,
  plateGlue,
  faceCanvas,
  faceTexture,
  // 四层贴花的画布（红晕带 / 装饰 / 腮红）—— 排查「谁盖谁」时直接导出看
  decoCanvas,
  decoTexture,
  bandCanvas,
  bandTexture,
  blushCanvas,
  blushTexture,
  redrawFace,
  currentFaceParams,
  triggerFaceReact,
  restoreGeneratedFace,
  applyUploadedImage,
  // 排查网格 / 相机视角用
  camera,
  controls,
  scene,
  renderer,
  get globalOutline() { return globalOutline; },
  globalOutlineActive,
  renderSceneFrame,
  room,
  // 开场镜头那一套：门 / 院子 / 控制器都挂出来，方便自查「镜头结束后有没有还原」
  roomDoor,
  yard,
  doorIntro,
  windowLighting,
  curtains,
  bgm,
  roomSpeaker,
  get windowScenes() { return windowScenes; },
  windowCausticPass,
  ambientTransmission,
  get lampState() {
    return {
      targetOn: LIGHT_STATE.on !== false,
      targetIntensity: LIGHT_STATE.intensity,
      targetTemperature: LIGHT_STATE.temperature,
      intensity: LIGHT_TRANSITION.intensity,
      temperature: LIGHT_TRANSITION.temperature,
      glow: LIGHT_TRANSITION.glow,
      visible: roomLampGroup.visible,
      lightIntensity: roomLampLight.intensity,
      lightColor: roomLampLight.color.getHexString(),
      position: roomLampGroup.position.toArray(),
      home: LAMP_OBSTACLE.home.toArray(),
      bulbEmissive: lampBulb.material?.emissiveIntensity ?? 0,
      bulbColor: lampBulb.material?.emissive?.getHexString(),
      shadeEmissive: lampShade.material?.emissiveIntensity ?? 0,
      shadeColor: lampShade.material?.emissive?.getHexString(),
      reducedMotion: lampMotionPreference.matches,
    };
  },
  // 窗外场景：预设列表 + 直接切换（排查天气/天穹问题时用）
  scenePresets: SCENE_PRESETS,
  setWindowScene: applyWindowScene,
  windowSceneState: WINDOW_SCENE_STATE,
  // 材质 / 贴图探针需要构造器（造临时纹理做对照实验）
  THREE,
  // 表皮肌理法线贴图（导入的两张 assets/textures/Surface_*.webp，排查用）
  skinNormalTextures,
  Config,
  // 盘子 / 摇盘 / 焦散：排查「摇盘子手感」「盘面光斑」时要用
  get plate() { return plate; },
  PlateShake,
  get causticPass() { return causticPass; },
  get bodyEnv() { return BodyEnv; },
  // 场景道具
  get sceneProps() { return sceneProps; },
  selectedPropId: () => selectedPropId,
  refreshPropList,
  refreshPropGrid,
  // 截图 / 录制（排查导出一致性时用）
  get exporter() { return jellyExporter; },
  // 台词气泡：排查「台词没进截图」时可以直接让它出句话看看
  sayLine,
  hideSpeechBubble,
  speechState,
  kaomojiByFace: KAOMOJI_BY_FACE,
  kaomojiByCat: KAOMOJI_BY_CAT,
  drawSpeechOverlay,
};

// ==========================================
// 截图 / 录制导出（JPG · MP4 · GIF）
// ==========================================
// 画布是透明底（底色由 .canvasWrap 的 CSS 提供），所以每条导出路径
// 都先把底色垫上去再存，不然 JPG 会变黑、GIF 会变透明。
let recordingUI = null;
let jellyExporter = null;
let captureLoadPromise = null;
let captureLoadAttempt = 0;
let captureActionPending = false;

// Keep audio creation/resume in the original click, before lazy imports or countdown.
async function prepareCaptureAudio() {
  if (!puddingAudio.ensure()) return false;
  if (puddingAudio.ctx.state !== 'running') await puddingAudio.ctx.resume();
  return puddingAudio.ctx.state === 'running';
}

function ensureCaptureTools() {
  if (jellyExporter) return Promise.resolve(jellyExporter);
  if (captureLoadPromise) return captureLoadPromise;
  // A new URL lets browsers retry a module whose previous network fetch failed.
  const suffix = captureLoadAttempt++ ? `?retry=${captureLoadAttempt}` : '';
  captureLoadPromise = Promise.all([
    import(`./exporter.js${suffix}`),
    import(`./recording.ui.js${suffix}`)
  ]).then(([{ JellyExporter }, { RecordingUI }]) => {
    const exporter = new JellyExporter({
      renderer,
      bgColor: sceneBgColor,
      applyPhotoFilter: (ctx,w,h) => photoFilters.apply(ctx,w,h),
      filePrefix: 'jelly-lab',
      createAudioCapture: () => puddingAudio.createRecordingStream(),
      onStatus: (key, a, b) => { setCaptureStatus(key, a, b); recordingUI?.sync(); },
      beforeFrame: () => renderSceneFrame(),
      overlay: (ctx, w, h) => drawSpeechOverlay(ctx, w, h),
    });
    recordingUI = new RecordingUI({ exporter, t, getSeconds: () => document.getElementById('toggleRecManual').checked ? null : captureSeconds,
      prepareAudio: prepareCaptureAudio,
      onStatus: setCaptureStatus, onStarted: startCaptureTicker, onChange: refreshCaptureStatus });
    jellyExporter = exporter;
    captureLoadPromise = null;
    setCaptureStatus('cap_idle');
    return exporter;
  }).catch(() => {
    captureLoadPromise = null;
    setCaptureStatus('cap_load_error');
    return null;
  });
  setCaptureStatus('cap_loading');
  return captureLoadPromise;
}

async function runCaptureAction(mode) {
  if (captureActionPending || recordingUI?.pending || (jellyExporter && jellyExporter.state !== 'idle')) return;
  captureActionPending = true;
  const audio = mode === 'mp4' && Boolean(document.getElementById('toggleRecAudio')?.checked);
  // Attach rejection handling immediately, even if module downloads take longer.
  const audioReady = audio ? prepareCaptureAudio().catch(() => false) : null;
  refreshCaptureStatus();
  try {
    const exporter = await ensureCaptureTools();
    if (!exporter) return;
    if (mode === 'jpg') exporter.snapshotJpeg(0.94);
    else await recordingUI.start(mode, audioReady ? { audioReady } : undefined);
  } finally {
    captureActionPending = false;
    refreshCaptureStatus();
  }
}

/** 录制时长滑块的值（秒） */
let captureSeconds = 3;
/** 状态栏当前显示的内容（换语言后按这份内容重画） */
let captureStatus = { key: 'cap_idle', a: null, b: null };

/**
 * 导出器抛出的状态码 → i18n 文案键。
 * 导出器那边只用短码（不认识语言），翻译和进度拼接都集中在这里，
 * 这样切语言时只要重画一次状态栏就能整体换过来。
 */
const CAPTURE_STATUS_KEY = {
  'error': 'cap_error',
  'error-load': 'cap_load_error',
  'error-stream': 'cap_error_mr',
  'error-audio': 'cap_error_audio',
  'error-mr': 'cap_error_mr',
  'error-empty': 'cap_error_empty',
  'error-encode': 'cap_error_encode',
  'shot-saved': 'cap_shot_saved',
  'saved-mp4': 'cap_saved_mp4',
  'saved-webm': 'cap_saved_webm',
  'saved-gif': 'cap_saved_gif',
  'recording': 'cap_rec_hint',
  'preview-ready': 'cap_preview_title',
  'stopping': 'cap_encoding',
  'encoding': 'cap_encoding',
  'cancelled': 'cap_idle'
};

/** 「已存好 / 失败」这类终态提示多久之后回到待机文案（毫秒） */
const CAPTURE_NOTICE_MS = 4000;
let captureResetTimer = 0;

function setCaptureStatus(code, a = null, b = null) {
  clearTimeout(captureResetTimer);
  captureResetTimer = 0;
  captureStatus = { key: CAPTURE_STATUS_KEY[code] || code, a, b };
  refreshCaptureStatus();
  // 存好了 / 出错这种一次性提示，过几秒自动收回，免得一直挂在那儿像是没完成
  const oneShot = ['shot-saved', 'saved-mp4', 'saved-webm', 'saved-gif',
    'error', 'error-mr', 'error-stream', 'error-audio', 'error-empty', 'error-encode', 'cancelled'];
  if (oneShot.indexOf(code) >= 0) {
    captureResetTimer = setTimeout(() => {
      captureResetTimer = 0;
      captureStatus = { key: jellyExporter?.state === 'preview' ? 'cap_preview_title' : 'cap_idle', a: null, b: null };
      refreshCaptureStatus();
    }, CAPTURE_NOTICE_MS);
  }
}

/** 把 captureStatus 画到状态栏，并顺手控制按钮的可用状态 */
function refreshCaptureStatus() {
  const st = document.getElementById('recStatus');
  const { key, a, b } = captureStatus;
  if (st) {
    let text = t(key);
    // 录制中：追加「已录 1.4s / 3s」
    if (key === 'cap_rec_hint' && a != null) {
      text += ' ' + a.toFixed(1) + 's' + (b ? ' / ' + Math.round(b) + 's' : '');
    // 压缩中：追加百分比
    } else if (key === 'cap_counting') {
      text = t(key) + ' ' + a + 's';
    } else if (key === 'cap_encoding' && a != null && b) {
      text = t(key) + ' ' + Math.round((a / b) * 100) + '%';
    }
    st.textContent = text;
  }
  const busy = captureActionPending || Boolean(jellyExporter && jellyExporter.state !== 'idle') || Boolean(recordingUI?.pending);
  const stopBtn = document.getElementById('btnRecCancel');
  // 「停止并保存」只有真的在录的时候才亮；压缩阶段点了也没用，就别给假按钮
  if (stopBtn) {
    stopBtn.disabled = jellyExporter?.state !== 'recording' && !recordingUI?.pending;
    stopBtn.querySelector('span').textContent = t(recordingUI?.pending ? 'cap_countdown_cancel' : 'cap_stop');
  }
  const quick = document.getElementById('recQuickStop');
  quick.hidden = jellyExporter?.state !== 'recording';
  if (!quick.hidden) quick.querySelector('time').textContent = jellyExporter.progress().toFixed(1) + 's';
  const manual = document.getElementById('toggleRecManual').checked;
  document.getElementById('recManualHint').hidden = !manual;
  document.getElementById('sliderRecDuration').disabled = busy || manual;
  for (const id of ['toggleRecManual', 'sliderRecCountdown', 'toggleRecAudio']) document.getElementById(id).disabled = busy;
  const countdown = document.getElementById('sliderRecCountdown');
  const countdownValue = document.getElementById('valRecCountdown');
  if (countdown && countdownValue) countdownValue.textContent = +countdown.value === 0 ? t('cap_countdown_off') : countdown.value + 's';
  recordingUI?.sync();
  for (const id of ['btnShotJpg', 'btnRecMp4', 'btnRecGif']) {
    const el = document.getElementById(id);
    if (el) el.disabled = busy;
  }
}

function initExportUI() {
  photoFilters = initPhotoFilters(renderer.domElement, () => sceneBgColor);
  photoFilters.translate(currentLang);
  document.getElementById('sliderRecCountdown').addEventListener('input', refreshCaptureStatus);
  const shotBtn = document.getElementById('btnShotJpg');
  const group = shotBtn?.closest('details');
  group?.addEventListener('toggle', () => { if (group.open) void ensureCaptureTools(); });
  if (group?.open) void ensureCaptureTools();
  if (shotBtn) shotBtn.addEventListener('click', () => { void runCaptureAction('jpg'); });

  const mp4Btn = document.getElementById('btnRecMp4');
  if (mp4Btn) {
    mp4Btn.addEventListener('click', () => {
      void runCaptureAction('mp4');
    });
  }

  const gifBtn = document.getElementById('btnRecGif');
  if (gifBtn) {
    gifBtn.addEventListener('click', () => {
      void runCaptureAction('gif');
    });
  }

  document.getElementById('toggleRecManual').addEventListener('change', refreshCaptureStatus);
  const quick = document.getElementById('recQuickStop');
  quick.addEventListener('pointerdown', e => e.stopPropagation());
  quick.addEventListener('click', () => jellyExporter?.stop());
  const stopBtn = document.getElementById('btnRecCancel');
  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      if (recordingUI?.pending) recordingUI.cancelCountdown();
      else if (jellyExporter?.state === 'recording') jellyExporter.stop();
    });
  }

  const dur = document.getElementById('sliderRecDuration');
  if (dur) {
    captureSeconds = parseInt(dur.value, 10) || 3;
    dur.addEventListener('input', (e) => {
      captureSeconds = Math.max(1, parseInt(e.target.value, 10) || 1);
      const lab = document.getElementById('valRecDuration');
      if (lab) lab.innerText = String(captureSeconds);
    });
  }
  refreshCaptureStatus();
}

/** 录制中每 0.1 秒刷一次状态栏；不在录制就自己停 */
let captureTicker = 0;
/** 本次录制锁定的时长（录制中途拖滑块不该影响正在录的这一段） */
let activeCaptureSeconds = 3;
function startCaptureTicker(seconds = captureSeconds) {
  activeCaptureSeconds = seconds;
  clearInterval(captureTicker);
  captureTicker = setInterval(() => {
    if (jellyExporter?.state === 'recording') {
      setCaptureStatus('recording', jellyExporter.progress(), activeCaptureSeconds);
    } else {
      clearInterval(captureTicker);
      captureTicker = 0;
    }
  }, 100);
}

// ==========================================
// 手机端菜单交互逻辑
// ==========================================
const mobileMenuBtn = document.getElementById('mobileMenuBtn');
const closeMenuBtn = document.getElementById('closeMenuBtn');
const mobileBackdrop = document.getElementById('mobileBackdrop');
const uiPanel = document.getElementById('ui');

function toggleMobileMenu(open) {
  if (open) {
    uiPanel.classList.add('mobile-open');
    mobileBackdrop.classList.add('mobile-open');
  } else {
    uiPanel.classList.remove('mobile-open');
    mobileBackdrop.classList.remove('mobile-open');
  }
}

if (mobileMenuBtn) {
  mobileMenuBtn.addEventListener('click', () => toggleMobileMenu(true));
}
if (closeMenuBtn) {
  closeMenuBtn.addEventListener('click', () => toggleMobileMenu(false));
}
if (mobileBackdrop) {
  mobileBackdrop.addEventListener('click', () => toggleMobileMenu(false));
}

// ---- 背景音乐 UI：右上角常驻按钮 + 设置面板里的开关和音量 ----
function initBgmUI() {
  const btn = document.getElementById('bgmToggleBtn');
  const hint = document.getElementById('bgmHint');
  const toggle = document.getElementById('toggleBgm');
  const slider = document.getElementById('sliderBgmVol');
  const sliderLabel = document.getElementById('valBgmVol');

  let hintTimer = 0;
  let hintShown = false;

  const paint = () => {
    const on = bgm.enabled && !bgm.muted;
    const playing = bgm.playing;
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.classList.toggle('is-off', !on);
      btn.classList.toggle('eq-playing', playing);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = t('bgm_label');
    }
    if (toggle) toggle.checked = on;
  };

  // 右上角工具栏永远是竖排按钮（.scene-toolbar 是 column），固定 top 的提示在宽屏也会压到「单指」按钮；
  // 这里直接量工具栏的实际下边缘，把提示挂到它正下方。
  const placeHint = () => {
    if (!hint) return;
    const bar = document.querySelector('.scene-toolbar');
    const host = hint.offsetParent || hint.parentElement;
    if (!bar || !host) return;
    const barRect = bar.getBoundingClientRect();
    if (barRect.height <= 0) return;
    const hostRect = host.getBoundingClientRect();
    hint.style.top = Math.round(barRect.bottom - hostRect.top + 10) + 'px';
  };
  window.addEventListener('resize', () => { if (!hint || hint.hidden) return; placeHint(); });

  const showHintOnce = () => {
    if (hintShown || !hint || !bgm.playing) return;
    hintShown = true;
    hint.hidden = false;
    placeHint();
    requestAnimationFrame(() => { placeHint(); hint.classList.add('is-visible'); });
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      hint.classList.remove('is-visible');
      setTimeout(() => { hint.hidden = true; }, 600);
    }, 6200);
  };

  if (btn) {
    btn.addEventListener('click', async () => {
      bgm.element && (await bgm.toggle());
      paint();
      // 用户主动点开时也提醒一下怎么关
      setTimeout(showHintOnce, 400);
    });
  }
  if (toggle) {
    toggle.addEventListener('change', async () => {
      await bgm.setEnabled(toggle.checked);
      paint();
      if (toggle.checked) setTimeout(showHintOnce, 400);
    });
  }
  if (slider) {
    slider.value = String(bgm.volume);
    if (sliderLabel) sliderLabel.innerText = String(bgm.volume);
    slider.addEventListener('input', () => {
      const v = parseInt(slider.value, 10) || 0;
      if (sliderLabel) sliderLabel.innerText = String(v);
      bgm.setVolume(v);
    });
  }

  bgm.onChange(() => {
    paint();
    showHintOnce();
  });
  paint();
  // 自动播放被拦下时，用户第一次碰页面就会接上，这里等它真正开始再提示
  const hintPoll = setInterval(() => {
    if (bgm.playing) {
      showHintOnce();
      clearInterval(hintPoll);
    }
  }, 400);
}

// 初始化语言和模型
syncAllPhysicsUI();
applyMaterialPreset('clearJelly');
document.getElementById('langSelect').value = currentLang;
updateLanguage(currentLang);
initExpressionUI();
initSfxUI();
initBgmUI();
initPropsUI();
initLightUI();
initWindowSceneUI();
initExportUI();
initSettingsTips(() => currentLang);
updateFaceStatus();
// 支持 ?model=codeCow 之类的调试入口；没有参数就用默认小熊
const _urlModel = new URLSearchParams(location.search).get('model');
const _modelSel = document.getElementById('modelSelect');
// 原生下拉的弹出层放不进图片，所有带 emoji 的下拉都换成能显示 Twemoji 的自绘下拉
enhanceEmojiSelects();
const _startEntrance = !introPlays;
// 开场镜头会播：先把果冻藏起来，等镜头到门口再由 playDeferredEntrance 放下来
deferredEntrance = introPlays;
if (_urlModel && _modelSel && _modelSel.querySelector('option[value="' + _urlModel + '"]')) {
  _modelSel.value = _urlModel;
  loadAnimal(_urlModel, { entrance: _startEntrance });
} else {
  loadAnimal('codeBear', { entrance: _startEntrance });
}
if (deferredEntrance && currentBody) currentBody.group.visible = false;

// 房间装饰 / 小道具 / 饰品上那些运行时画的贴图，也补一套半分辨率的高度、粗糙、法线图。
// 放在下一帧做：等 loadAnimal 把首批模型挂上场景，再统一扫，避免漏掉开场前建立的物件。
setTimeout(() => {
  try {
    const n = applyDerivedMapsToScene(scene);
    if (n) console.log('[surface.maps] derived maps applied to', n, 'materials');
  } catch (e) { console.warn('[surface.maps] scan failed', e); }
}, 0);
