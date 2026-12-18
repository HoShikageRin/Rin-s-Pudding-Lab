/**
 * 窗外「甜点世界」的场景预设：一套配色 + 天气 + 天象
 *
 * 每一项只描述“看起来是什么样”，不碰任何 three.js 对象：
 * scene.worldbox.js 拿它重建天穹贴图和配色，scene.weather.js 拿它开关天气。
 * 想加新场景，复制一项改 id 和配色即可，别的地方不用动。
 *
 * 【色标为什么都挤在 0.40~0.52】
 * skyStops 是等距圆柱天空的竖向色标（0 = 天顶，1 = 天底，0.5 = 地平线）。
 * 站在房间里从后墙那扇窗看出去，只覆盖地平线往上十来度 —— 换算到贴图上就是
 * v≈0.44~0.50 这一小条。想在这个窗口里“看出是黄昏还是雨夜”，颜色就必须画在这一段；
 * 画到 0.2 的天顶再好看，窗里也只是一片白。地平线下面（v>0.52）大部分被大地圆盘挡住。
 */

export const NOON_SKY_STOPS = [
  [0.00, '#3a69a6'], [0.18, '#4a7cb5'], [0.32, '#5789c3'], [0.40, '#6396cc'],
  [0.46, '#6b9bd2'], [0.530, '#74a1d6'], [0.548, '#9bbadd'], [0.560, '#efe4ca'],
  [0.585, '#fbeccd'], [0.665, '#fdf0d6'], [0.820, '#fff4e0'], [1.00, '#fff8ea'],
];

export const SCENE_PRESETS = [
  {
    id: 'sugarNoon',
    exteriorBrightness: 1.0,
    weather: 'none',
    stars: false, moon: false, aurora: false, fog: 0, lightning: false,
    skyStops: NOON_SKY_STOPS,
    skyTint: 0xffffff,
    groundTint: 0xffffff,
    hillTint: 0xffffff,
    outsideTint: 0xe9e2d8,
    cloudTint: 0xfff4f7,
    scenery: null,
    skySpin: 0.0012,
  },
  {
    id: 'strawberrySunset',
    exteriorBrightness: 0.76,
    weather: 'none',
    stars: false, moon: false, aurora: false, fog: 0, lightning: false,
    skyStops: [
      [0.00, '#4a2f57'], [0.14, '#643a63'], [0.26, '#88456c'], [0.34, '#a55070'],
      [0.40, '#c25f74'], [0.44, '#d9777a'], [0.47, '#eb9074'], [0.49, '#f6a875'],
      [0.505, '#fabb84'], [0.52, '#fcc997'], [0.55, '#fdd8ab'], [0.60, '#fde5c2'],
      [0.70, '#fef0d8'], [1.00, '#fff9ee'],
    ],
    skyTint: 0xffffff,
    groundTint: 0xffe0ce,
    hillTint: 0xe9a99b,
    outsideTint: 0xf3cdb9,
    cloudTint: 0xffc9c4,
    scenery: { toward: 0xff9c7a, mix: 0.30, gain: 1.02 },
    skySpin: 0.0010,
  },
  {
    id: 'moonMochi',
    exteriorBrightness: 0.28,
    weather: 'fireflies',
    stars: true, moon: true, aurora: false, fog: 0, lightning: false,
    skyStops: [
      [0.00, '#080e1b'], [0.16, '#0d1728'], [0.28, '#142238'], [0.36, '#1b2c47'],
      [0.41, '#233a58'], [0.45, '#2c4968'], [0.48, '#3b5b78'], [0.50, '#59708b'],
      [0.515, '#7a80a0'], [0.535, '#94879c'], [0.56, '#b39d92'], [0.60, '#c7ae9f'],
      [0.70, '#d8c2b2'], [0.85, '#e4d0c3'], [1.00, '#ecdacb'],
    ],
    skyTint: 0xffffff,
    groundTint: 0x6e7896,
    hillTint: 0x4d5d84,
    outsideTint: 0x8b9ac0,
    cloudTint: 0x8794ba,
    scenery: { toward: 0x2a3550, mix: 0.82, gain: 0.75 },
    skySpin: 0.0008,
  },
  {
    id: 'snowParfait',
    exteriorBrightness: 0.92,
    weather: 'snow',
    stars: false, moon: false, aurora: false, fog: 0, lightning: false,
    skyStops: [
      [0.00, '#7c90b1'], [0.18, '#8ba0bf'], [0.30, '#9db0ca'], [0.38, '#b2c2d6'],
      [0.43, '#c5d2e2'], [0.47, '#d9e2ee'], [0.50, '#e9eef5'], [0.52, '#f2f5f9'],
      [0.56, '#f8fafc'], [0.62, '#fbfcfd'], [0.80, '#fdfefe'], [1.00, '#ffffff'],
    ],
    skyTint: 0xffffff,
    groundTint: 0xf1f5ff,
    hillTint: 0xdfe9f7,
    outsideTint: 0xe6edf7,
    cloudTint: 0xffffff,
    scenery: { toward: 0xf3f7ff, mix: 0.42, gain: 1.02 },
    skySpin: 0.0009,
  },
  {
    id: 'rainTruffle',
    exteriorBrightness: 0.70,
    weather: 'rain',
    stars: false, moon: false, aurora: false, fog: 0, lightning: true,
    skyStops: [
      [0.00, '#3d4757'], [0.16, '#46505f'], [0.28, '#525d6c'], [0.36, '#5e6a78'],
      [0.41, '#6a7684'], [0.45, '#77828e'], [0.48, '#8a939b'], [0.50, '#9aa1a3'],
      [0.515, '#aab0ad'], [0.53, '#bcc0b9'], [0.56, '#cdd0c9'], [0.62, '#dedfd7'],
      [0.72, '#ebeae2'], [0.85, '#f4f2ea'], [1.00, '#f9f7f0'],
    ],
    skyTint: 0xffffff,
    groundTint: 0xccd2d4,
    hillTint: 0x8f9aa9,
    outsideTint: 0xc3cbd4,
    cloudTint: 0xaab2bb,
    scenery: { toward: 0x6f757d, mix: 0.55, gain: 0.90 },
    skySpin: 0.0007,
  },
  {
    id: 'sakuraDrift',
    exteriorBrightness: 0.94,
    weather: 'petals',
    stars: false, moon: false, aurora: false, fog: 0, lightning: false,
    skyStops: [
      [0.00, '#8aa6c8'], [0.16, '#9ab2ce'], [0.28, '#adc0d6'], [0.36, '#c5cede'],
      [0.41, '#dfd0de'], [0.45, '#efd3dd'], [0.48, '#f8dae2'], [0.50, '#fbe3e6'],
      [0.52, '#fceaea'], [0.56, '#fdf0ee'], [0.62, '#fdf5f1'], [0.78, '#fef9f4'],
      [1.00, '#fffcf8'],
    ],
    skyTint: 0xffffff,
    groundTint: 0xfff6f0,
    hillTint: 0xffd6e1,
    outsideTint: 0xffeef2,
    cloudTint: 0xffeef4,
    scenery: { toward: 0xffc9d6, mix: 0.28, gain: 1.02 },
    skySpin: 0.0011,
  },
  {
    id: 'auroraPudding',
    exteriorBrightness: 0.24,
    weather: 'fireflies',
    stars: true, moon: false, aurora: true, fog: 0, lightning: false,
    skyStops: [
      [0.00, '#05101b'], [0.14, '#081c28'], [0.26, '#0c2632'], [0.36, '#123039'],
      [0.41, '#173842'], [0.45, '#1c4048'], [0.47, '#234b4c'], [0.49, '#315c53'],
      [0.505, '#476f5d'], [0.52, '#64856a'], [0.55, '#82a083'], [0.60, '#9fb8a0'],
      [0.70, '#bcd2bb'], [0.85, '#d8e6d4'], [1.00, '#eef4ea'],
    ],
    skyTint: 0xffffff,
    groundTint: 0x4e6159,
    hillTint: 0x365a54,
    outsideTint: 0x86aba3,
    cloudTint: 0x7a9e95,
    scenery: { toward: 0x1c3038, mix: 0.80, gain: 0.75 },
    skySpin: 0.0009,
  },
  {
    id: 'dawnMilk',
    exteriorBrightness: 0.82,
    weather: 'none',
    stars: false, moon: false, aurora: false, fog: 0.55, lightning: false,
    skyStops: [
      [0.00, '#7b92b3'], [0.16, '#8a9fbc'], [0.28, '#a3b0c3'], [0.36, '#bfc0c7'],
      [0.41, '#d9c8c6'], [0.45, '#e9d3c9'], [0.48, '#f4ddcf'], [0.50, '#f9e4d6'],
      [0.52, '#fbeade'], [0.55, '#fcefe5'], [0.60, '#fdf4ec'], [0.70, '#fef8f2'], [1.00, '#fffdf8'],
    ],
    skyTint: 0xffffff,
    groundTint: 0xf4e9df,
    hillTint: 0xe8d5c9,
    outsideTint: 0xf4e6de,
    cloudTint: 0xfff0e9,
    scenery: { toward: 0xd9d2cf, mix: 0.60, gain: 1.00 },
    skySpin: 0.0008,
  },
];

/** 默认场景（窗口一打开就是晴午，和以前的样子一致） */
export const DEFAULT_SCENE_PRESET = SCENE_PRESETS[0];

export function findScenePreset(id) {
  return SCENE_PRESETS.find(p => p.id === id) || DEFAULT_SCENE_PRESET;
}
