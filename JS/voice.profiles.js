/**
 * 表情 → 语音声学参数表
 *
 * 基准（基础音）：音调 0 / 语速 1.0 / 颤音 0 / 气声 0 / 音量 1.0，干净平稳无抖动。
 *   pitch   : -1.2 ~ +1.2   负=降低，正=升高（1.0 ≈ 一个半音堆叠的量感）
 *   rate    : 0.6 ~ 1.25    1.0 = 基准，>1 更快、<1 更慢
 *   tremolo : 0 ~ 10        0 = 无颤音，10 = 强烈持续抖动
 *   breath  : 0 ~ 10        气声占比
 *   volume  : 0.6 ~ 1.3
 *   extra   : 附加的副语言效果
 *             'inhale'  开头倒吸一口气
 *             'sob'     抽泣：断音 + 短促抽气
 *             'laugh'   句尾短笑声
 *             'yawn'    打哈欠：长呼气
 *             'sigh'    叹气 / 长呼气
 *             'fade'    音量渐弱消散
 *             'husky'   沙哑（低通 + 轻微噪声）
 *             'pause'   中间卡顿
 *             'wobble'  音调飘忽（晕乎 / 迷糊）
 *             'whisper' 压低近乎低语
 */
export const VOICE_PROFILES = {
  // ---------- 基础 / 平静 ----------
  smile:      { pitch: +0.20, rate: 0.98, tremolo: 0, breath: 1, volume: 1.00 },
  gentle:     { pitch: -0.30, rate: 0.92, tremolo: 0, breath: 3, volume: 0.95 },
  blank:      { pitch:  0.00, rate: 0.80, tremolo: 0, breath: 1, volume: 0.90 },
  hetero:     { pitch: +0.20, rate: 0.95, tremolo: 0, breath: 3, volume: 0.96 },
  melt:       { pitch: -0.20, rate: 0.84, tremolo: 0, breath: 5, volume: 0.90 },
  smirkpro:   { pitch: -0.40, rate: 0.83, tremolo: 0, breath: 3, volume: 0.93 },

  // ---------- 开心系 ----------
  happy:      { pitch: +0.50, rate: 1.05, tremolo: 0, breath: 1, volume: 1.05 },
  laugh:      { pitch: +0.80, rate: 1.10, tremolo: 0, breath: 2, volume: 1.20, extra: 'laugh' },
  beam:       { pitch: +0.90, rate: 1.13, tremolo: 0, breath: 2, volume: 1.22 },
  grin:       { pitch: +0.75, rate: 1.11, tremolo: 0, breath: 2, volume: 1.18 },
  chuckle:    { pitch: +0.30, rate: 0.95, tremolo: 0, breath: 4, volume: 0.82, extra: 'whisper' },
  star:       { pitch: +0.70, rate: 1.12, tremolo: 0, breath: 2, volume: 1.10 },
  bubble:     { pitch: +0.40, rate: 0.94, tremolo: 0, breath: 3, volume: 0.95 },
  smug:       { pitch: +0.50, rate: 1.04, tremolo: 0, breath: 1, volume: 1.05 },
  smugface:   { pitch: +0.60, rate: 1.06, tremolo: 0, breath: 1, volume: 1.10 },
  proud:      { pitch: +0.60, rate: 1.06, tremolo: 0, breath: 1, volume: 1.10 },
  wink:       { pitch: +0.30, rate: 1.02, tremolo: 0, breath: 1, volume: 1.00 },
  blink:      { pitch: +0.30, rate: 1.10, tremolo: 0, breath: 1, volume: 1.02 },
  tongue:     { pitch: +0.40, rate: 1.08, tremolo: 0, breath: 2, volume: 1.05 },
  blep:       { pitch: +0.50, rate: 0.96, tremolo: 0, breath: 4, volume: 0.90 },
  tehepero:   { pitch: +0.50, rate: 1.10, tremolo: 0, breath: 2, volume: 1.08 },
  meow:       { pitch: +0.80, rate: 1.20, tremolo: 0, breath: 3, volume: 0.95 },

  // ---------- 害羞 / 心动 ----------
  shy:        { pitch: +0.40, rate: 0.90, tremolo: 0, breath: 4, volume: 0.85, extra: 'whisper' },
  love:       { pitch: +0.50, rate: 0.92, tremolo: 0, breath: 5, volume: 0.88 },
  smitten:    { pitch: +0.50, rate: 0.92, tremolo: 0, breath: 5, volume: 0.88 },
  tease:      { pitch: -0.10, rate: 0.93, tremolo: 0, breath: 5, volume: 0.94 },
  smirk:      { pitch: -0.20, rate: 0.97, tremolo: 0, breath: 4, volume: 0.95 },

  // ---------- 难过系（颤音 / 哭腔）----------
  sad:        { pitch: -0.60, rate: 0.90, tremolo: 3, breath: 3, volume: 0.90 },
  cry:        { pitch: -0.80, rate: 0.75, tremolo: 8, breath: 6, volume: 0.80, extra: 'sob' },
  sob:        { pitch: -0.70, rate: 0.72, tremolo: 9, breath: 7, volume: 0.78, extra: 'sob' },
  wronged:    { pitch: -0.50, rate: 0.85, tremolo: 5, breath: 4, volume: 0.86, extra: 'sob' },
  beg:        { pitch: -0.40, rate: 0.86, tremolo: 4, breath: 4, volume: 0.88 },
  dejected:   { pitch: -0.70, rate: 0.82, tremolo: 1, breath: 3, volume: 0.85 },
  sulk:       { pitch: +0.30, rate: 0.94, tremolo: 2, breath: 2, volume: 1.03 },
  awkward:    { pitch: +0.20, rate: 0.90, tremolo: 0, breath: 2, volume: 0.92, extra: 'pause' },
  oops:       { pitch: +0.40, rate: 1.06, tremolo: 3, breath: 3, volume: 1.02 },

  // ---------- 生气系 ----------
  angry:      { pitch: +0.70, rate: 1.08, tremolo: 0, breath: 0, volume: 1.15 },
  squeeze:    { pitch: +0.40, rate: 1.05, tremolo: 0, breath: 1, volume: 1.08 },
  puff:       { pitch: +0.30, rate: 0.95, tremolo: 0, breath: 2, volume: 1.00 },
  flustered:  { pitch: +0.80, rate: 1.06, tremolo: 0, breath: 1, volume: 1.12 },
  temper:     { pitch: +0.90, rate: 1.15, tremolo: 0, breath: 0, volume: 1.20 },
  rage:       { pitch: +1.00, rate: 1.18, tremolo: 0, breath: 0, volume: 1.25 },

  // ---------- 惊吓系（吸气）----------
  surprised:  { pitch: +1.00, rate: 1.15, tremolo: 0, breath: 2, volume: 1.10, extra: 'inhale' },
  shock:      { pitch: +1.10, rate: 1.20, tremolo: 1, breath: 3, volume: 1.20, extra: 'inhale' },
  gasp:       { pitch: +0.90, rate: 1.10, tremolo: 0, breath: 4, volume: 1.10, extra: 'inhale' },
  scared:     { pitch: +0.60, rate: 1.05, tremolo: 6, breath: 5, volume: 0.85 },
  panic:      { pitch: +0.60, rate: 1.12, tremolo: 5, breath: 4, volume: 1.05 },
  dumbfounded:{ pitch: +0.80, rate: 0.90, tremolo: 0, breath: 2, volume: 1.05, extra: 'pause' },

  // ---------- 困倦 / 迷糊 / 晕 ----------
  sleepy:     { pitch: -0.40, rate: 0.75, tremolo: 0, breath: 3, volume: 0.90, extra: 'husky' },
  dozing:     { pitch: -0.50, rate: 0.70, tremolo: 0, breath: 4, volume: 0.80, extra: 'whisper' },
  yawn:       { pitch: -0.60, rate: 0.65, tremolo: 0, breath: 6, volume: 0.85, extra: 'yawn' },
  dizzy:      { pitch: +0.30, rate: 0.85, tremolo: 2, breath: 3, volume: 0.90, extra: 'wobble' },
  cross:      { pitch: -0.40, rate: 0.70, tremolo: 0, breath: 2, volume: 0.90, extra: 'fade' },

  // ---------- 其它 ----------
  curious:    { pitch: +0.30, rate: 0.98, tremolo: 0, breath: 1, volume: 1.00 },

  // ---------- 惊讶哭泣眼配套预设 ----------
  cryShock:       { pitch: +0.70, rate: 0.92, tremolo: 5, breath: 5, volume: 1.00, extra: 'sob' },
  cryTremble:     { pitch: -0.55, rate: 0.82, tremolo: 8, breath: 5, volume: 0.86, extra: 'sob' },
  cryPlea:        { pitch: -0.25, rate: 0.84, tremolo: 4, breath: 5, volume: 0.88, extra: 'sob' },
  cryGasp:        { pitch: +1.05, rate: 1.08, tremolo: 4, breath: 6, volume: 1.10, extra: 'inhale' },
  cryWronged:     { pitch: -0.45, rate: 0.86, tremolo: 6, breath: 5, volume: 0.86, extra: 'sob' },
  cryOverwhelmed: { pitch: -0.65, rate: 0.76, tremolo: 9, breath: 7, volume: 0.84, extra: 'sob' },
  cryLaugh:       { pitch: +0.55, rate: 1.04, tremolo: 3, breath: 4, volume: 1.04, extra: 'laugh' },
  cryFrozen:      { pitch: +0.35, rate: 0.80, tremolo: 2, breath: 3, volume: 0.88, extra: 'pause' },
  cryQuiver:      { pitch: -0.50, rate: 0.78, tremolo: 8, breath: 6, volume: 0.82, extra: 'sob' },
  cryJoy:         { pitch: +0.60, rate: 0.94, tremolo: 2, breath: 4, volume: 0.96, extra: 'laugh' },
  cryAngry:       { pitch: +0.65, rate: 1.06, tremolo: 4, breath: 2, volume: 1.12, extra: 'sob' },
  cryHide:        { pitch: -0.40, rate: 0.82, tremolo: 4, breath: 4, volume: 0.84, extra: 'whisper' },

  // ---------- 其余表情逐一补齐语气 ----------
  gloom:          { pitch: -0.65, rate: 0.80, tremolo: 1, breath: 3, volume: 0.82, extra: 'fade' },
  disgust:        { pitch: +0.25, rate: 0.98, tremolo: 0, breath: 1, volume: 0.95, extra: 'pause' },
  shypink:        { pitch: +0.45, rate: 0.88, tremolo: 1, breath: 5, volume: 0.82, extra: 'whisper' },
  sick:           { pitch: -0.35, rate: 0.78, tremolo: 2, breath: 5, volume: 0.80, extra: 'husky' },
  wail:           { pitch: -0.75, rate: 0.72, tremolo: 9, breath: 7, volume: 0.85, extra: 'sob' },
  pleased:        { pitch: +0.55, rate: 1.00, tremolo: 0, breath: 2, volume: 1.02 },
  excited:        { pitch: +0.85, rate: 1.14, tremolo: 0, breath: 2, volume: 1.15 },
  delighted:      { pitch: +0.80, rate: 1.10, tremolo: 0, breath: 2, volume: 1.15, extra: 'laugh' },
  dazzled:        { pitch: +0.65, rate: 1.02, tremolo: 0, breath: 3, volume: 1.05 },
  kiss:           { pitch: +0.35, rate: 0.92, tremolo: 0, breath: 5, volume: 0.90, extra: 'whisper' },
  puppy:          { pitch: +0.50, rate: 0.98, tremolo: 0, breath: 3, volume: 0.98 },
  embarrassed:    { pitch: +0.55, rate: 0.90, tremolo: 3, breath: 5, volume: 0.86, extra: 'pause' },
  pouty:          { pitch: +0.35, rate: 0.92, tremolo: 1, breath: 2, volume: 0.98 },
  daydream:       { pitch: +0.10, rate: 0.82, tremolo: 0, breath: 4, volume: 0.88, extra: 'fade' },
  spaced:         { pitch:  0.00, rate: 0.80, tremolo: 0, breath: 2, volume: 0.90, extra: 'pause' },
  relieved:       { pitch: +0.20, rate: 0.90, tremolo: 0, breath: 4, volume: 0.92, extra: 'sigh' },
  confused:       { pitch: +0.30, rate: 0.94, tremolo: 0, breath: 2, volume: 0.98, extra: 'pause' },
  startled:       { pitch: +0.95, rate: 1.12, tremolo: 0, breath: 4, volume: 1.08, extra: 'inhale' },
  nervous:        { pitch: +0.35, rate: 1.00, tremolo: 5, breath: 4, volume: 0.90 },
  shivering:      { pitch: -0.20, rate: 0.85, tremolo: 8, breath: 5, volume: 0.80, extra: 'wobble' },
  awed:           { pitch: +0.50, rate: 0.88, tremolo: 0, breath: 5, volume: 0.95 },
  indignant:      { pitch: +0.75, rate: 1.10, tremolo: 1, breath: 1, volume: 1.12 },
  grumpy:         { pitch: +0.20, rate: 0.92, tremolo: 0, breath: 1, volume: 0.95 },
  grossed:        { pitch: -0.10, rate: 0.90, tremolo: 0, breath: 2, volume: 0.90, extra: 'pause' },
  heartache:      { pitch: -0.60, rate: 0.82, tremolo: 4, breath: 5, volume: 0.84, extra: 'sob' },
  sullen:         { pitch: -0.45, rate: 0.86, tremolo: 1, breath: 2, volume: 0.88 },
  sneeze:         { pitch: +0.50, rate: 1.12, tremolo: 0, breath: 6, volume: 1.05, extra: 'inhale' },
  allergy:        { pitch: +0.40, rate: 1.04, tremolo: 3, breath: 5, volume: 0.95, extra: 'pause' },
  cheeky:         { pitch: +0.65, rate: 1.10, tremolo: 0, breath: 2, volume: 1.06 },
  overjoyed:      { pitch: +1.00, rate: 1.18, tremolo: 0, breath: 2, volume: 1.20, extra: 'laugh' },
  giggling:       { pitch: +0.75, rate: 1.08, tremolo: 2, breath: 3, volume: 1.05, extra: 'laugh' },
  content:        { pitch: +0.25, rate: 0.90, tremolo: 0, breath: 3, volume: 0.94 },
  peaceful:       { pitch: -0.10, rate: 0.80, tremolo: 0, breath: 4, volume: 0.85, extra: 'fade' },
  puzzled:        { pitch: +0.35, rate: 0.96, tremolo: 0, breath: 1, volume: 0.98, extra: 'pause' },
  determined:     { pitch: +0.55, rate: 1.04, tremolo: 0, breath: 1, volume: 1.08 },
  touched:        { pitch: -0.25, rate: 0.85, tremolo: 4, breath: 6, volume: 0.86, extra: 'sob' },
  adore:          { pitch: +0.55, rate: 0.90, tremolo: 0, breath: 5, volume: 0.92 },
  bashful:        { pitch: +0.50, rate: 0.88, tremolo: 2, breath: 5, volume: 0.85, extra: 'whisper' },
  flirty:         { pitch: +0.45, rate: 0.95, tremolo: 0, breath: 4, volume: 0.95 },
  lonely:         { pitch: -0.55, rate: 0.84, tremolo: 3, breath: 4, volume: 0.85, extra: 'fade' },
  grieving:       { pitch: -0.80, rate: 0.70, tremolo: 7, breath: 6, volume: 0.80, extra: 'sob' },
  sniffling:      { pitch: -0.40, rate: 0.84, tremolo: 6, breath: 6, volume: 0.82, extra: 'sob' },
  furious:        { pitch: +1.05, rate: 1.20, tremolo: 0, breath: 0, volume: 1.25 },
  seething:       { pitch: +0.80, rate: 1.06, tremolo: 4, breath: 1, volume: 1.15 },
  jealous:        { pitch: +0.25, rate: 0.95, tremolo: 2, breath: 2, volume: 0.98, extra: 'pause' },
  alarmed:        { pitch: +0.90, rate: 1.16, tremolo: 3, breath: 5, volume: 1.10, extra: 'inhale' },
  terrified:      { pitch: +0.85, rate: 1.14, tremolo: 7, breath: 6, volume: 0.95, extra: 'inhale' },
  flabbergasted:  { pitch: +0.95, rate: 1.05, tremolo: 2, breath: 4, volume: 1.08, extra: 'inhale' },
  speechless:     { pitch: +0.30, rate: 0.82, tremolo: 0, breath: 3, volume: 0.90, extra: 'pause' },
  silly:          { pitch: +0.60, rate: 1.12, tremolo: 0, breath: 2, volume: 1.05 },
  mischievous:    { pitch: +0.55, rate: 1.06, tremolo: 0, breath: 2, volume: 1.04 },
  mocking:        { pitch: +0.40, rate: 1.02, tremolo: 0, breath: 1, volume: 1.00 },
  sheepish:       { pitch: +0.30, rate: 0.90, tremolo: 2, breath: 3, volume: 0.90, extra: 'pause' },
};

/** 没有单独定义的预设，退回这些默认 */
export const VOICE_DEFAULTS = {
  happy: { pitch: +0.45, rate: 1.05, tremolo: 0, breath: 1, volume: 1.04 },
  sad:   { pitch: -0.50, rate: 0.88, tremolo: 2, breath: 3, volume: 0.90 },
  angry: { pitch: +0.60, rate: 1.08, tremolo: 0, breath: 0, volume: 1.12 },
  love:  { pitch: +0.45, rate: 0.92, tremolo: 0, breath: 4, volume: 0.90 },
  fun:   { pitch: +0.40, rate: 1.06, tremolo: 0, breath: 2, volume: 1.05 },
  // 「震惊」类预设大多没有单独的 profile，缺这一条就会整体回落成 basic，
  // 于是惊吓 / 慌张听起来和普通表情一模一样。
  shock: { pitch: +0.72, rate: 1.14, tremolo: 1, breath: 5, volume: 1.10 },
  basic: { pitch: +0.15, rate: 1.00, tremolo: 0, breath: 1, volume: 1.00 },
};

/**
 * 音符符号（notes 特效）出现时可以哼的小曲调
 * 用音阶的半音偏移表示，数值大 = 更高
 */
export const HUMMED_TUNES = [
  [0, 4, 7, 4],          // 上行-回落
  [0, 3, 7, 12],         // 明亮上行
  [7, 4, 0, -5],         // 下行小句
  [0, 2, 4, 7, 9],       // 五声上行
  [0, 5, 3, 7],          // 跳跃
  [12, 7, 4, 0],         // 高起低落
  [0, 7, 4, 9, 7],       // 小圆舞
  [0, -3, -5, -7],       // 忧郁下行
  [0, 4, 9, 12, 9],      // 上扬尾巴
  [0, 2, 0, -2, 0],      // 俏皮回摆
];
