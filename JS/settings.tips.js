// Shared help for static settings and controls created inside floating drawers.
const tips = {
  window_face_selected: '编辑上方所选节目的开场表情。每个节目分别保留选择，切换节目不会丢失；台词匹配所选表情的情绪。',
  idle_emotion_mode: '自动按当前眼睛、嘴巴和眉毛的情绪搭配选择短叫声；可指定一种情绪或随机。待机音有独立开关、音量与频率。',
  window_speech_react: '每次窗外节目成功开始时，按当前情绪回应一句并配颜文字；遵循台词总开关，抓取和戳击优先。',
  window_face_react: '节目开场时显示自动或自选表情，台词与颜文字匹配该情绪；约2.4秒后恢复原配置，不覆盖上传的表情。',
  window_face_fireworks: '可选烟花开场表情；自动跟随当前情绪，自选时台词从所选表情的情绪池中取。',
  window_face_petals: '可选樱花开场表情；每种情绪都有独立节目台词与颜文字。',
  window_face_fireflies: '可选萤火开场表情；不改变平时选择的五官和配饰。',
  window_face_lanterns: '可选天灯开场表情；关闭节目表情反应后，台词继续跟随当前情绪。',
  plate_glue: '只粘住已接触盘面的底部，上半部仍可按压拉伸；悬空时不会吸回盘子。关闭或隐藏盘子解除粘连。',
  body_shape: '只改变果冻主体；耳朵和角保持造型并调整连接高度。切换会重新生成果冻和物理网格，清空当前形变与湿痕。',
  wet_color_mode: '自动综合主体与顶部配色，降低饱和度成为淡水色；也可自选。只影响新留下的湿痕。',
  wet_color: '选择新湿痕和水珠的颜色；先把水渍配色切到自选颜色。',
  wet_footprints_on: '果冻接触并移动过的盘面或地板会留下淡淡湿痕和少量小水珠，随后慢慢干掉；关闭即清空。',
  model_select: '更换果冻的外形和耳朵造型。切换后会重新建立物理网格。',
  render_style: '写实风格显示透光与高光；卡通风格使用色块和描边；“三渲二·平光”会自动关闭光影并打开描边。',
  outline_toggle: '显示或隐藏果冻轮廓线。', outline_color: '设置轮廓线的颜色。', outline_thickness: '越大，轮廓线越粗。',
  physics_state: '固定模式适合原地戳动；自由模式可以提起、抛落和移动果冻。',
  physics_preset: '一次载入一组软度、回弹和摩擦设置，再按喜好微调。',
  softness: '越高，整体越容易被压弯和拉动；越低，形状越硬挺。',
  jelly_water: '越高越稀软，受重力时更容易下沉和铺开；同时新湿痕更多、更明显、干得更慢。零含水量不产生新湿痕。',
  bounce: '调节运动后的弹性表现；越高，回弹越明显。',
  stiffness_balance: '越高越撑得住原形，越低越容易变形。可配合软度一起调。',
  compression_resistance: '越高越难压扁，受压后由软体约束回弹。抗压强不等于不能弯曲。',
  damping_ratio: '越高，晃动消散得越快、来回弹动越少；越低，余晃越久。',
  poke_radius: '控制一次戳动影响的面积。越大，周围一起受力的区域越宽。',
  poke_range_on: '显示戳击覆盖范围，方便对准；关闭后仍可正常戳动。',
  poke_force: '越高，每次戳动施加的力越大。', wave_speed: '越高，受力后的形变传递和恢复越急促。',
  global_deform: '整体调整变形的容易程度。越高越容易变形，不会直接缩放模型。',
  phys_mass: '1× 为标准重量，可调 0.25×～4×。越重，揪起时越下垂，同样的力更难带动；不改变自由落体加速度。',
  gravity: '越高，向下的重力越强，落下越快、承重形变也更明显。',
  plasticity: '越高，抓取或按压时越容易留下塑性变形；设为零不学习新变形。恢复已有塑性变形由塑性恢复速度控制。',
  plastic_recovery: '塑性变形的恢复速率：0 为永久保留，越高恢复越快。不同于弹性回弹，不会给果冻额外弹跳力。',
  phys_layer_amount: '增加外软内硬的差异。越低，各层的手感越接近。',
  phys_layer_fraction: '控制柔度从表面向内部衰减的距离。越高，柔软感向内延伸越深；始终连续过渡，不是软壳与硬芯的分界。',
  phys_stretch: '调整抓取时允许的局部拉扯程度。越高，抓点附近越容易被拉开。',
  phys_grab_mode: '区域抓取拉住一小片表面；单顶点抓取更集中，适合揪小尖角。',
  phys_grab_radius: '区域抓取时的作用范围。越大，被一起抓住的表面越多。',
  phys_smack_mode: '关闭时点按只戳局部；开启后点按会拍打一片区域。', expr_smack_radius: '越大，一次拍打覆盖的区域越宽。',
  scale_pudding: '整体调整果冻大小，碰撞范围也会随之变化。', scale_height: '调整果冻的初始高度，重新建立对应外形。',
  scale_plate: '调整盘子宽度，果冻大小保持独立。', scale_plate_height: '升降盘面，接触高度会跟着变化。', scale_plate_mat: '更换盘子的外观材质。',
  phys_friction: '越高，果冻越不容易沿盘面或地板滑动，盘子摇晃时也更容易带动果冻。',
  plate_shake_on: '开启后让盘子持续摇晃，通过接触带动果冻。', plate_shake_amp: '越高，盘子每次左右移动的距离越大。',
  plate_shake_freq: '越高，同样时间内摇晃的次数越多。', plate_shake_dur: '设置点一次“摇一下”后持续摇晃的时间。', plate_shake_burst: '按当前幅度、频率和时长摇晃一次盘子。',
  material_preset: '载入一组透光、粗糙度和高光设置，不改变物理软硬。',
  transmission: '越高，穿过果冻的光越多，透明感越强。', clearcoat: '增加表面的清亮高光层，让表面更像湿润的糖衣。',
  roughness: '越高，高光越散、表面越雾；越低，表面越光滑。', metalness: '越高，表面越接近金属；普通果冻通常保持较低。',
  ior: '控制光穿过表面时的弯折程度。越高，折射通常越明显。', thickness: '调整材质透射所用的厚度，影响透光颜色和折射观感。',
  attenuation_dist: '光在内部传播多远才明显染色。越小，颜色吸收越强。', attenuation_color: '设置穿过果冻后留下的透光颜色。',
  iridescence: '越高，表面随视角变化的彩色反光越明显。', iridescence_ior: '调整虹彩薄膜的折射特性，改变彩色反光的分布。',
  sheen: '增加柔和的绒面反光。', sheen_color: '设置柔和绒面反光的颜色。', sheen_roughness: '越高，绒面反光越宽、越柔。',
  expr_pattern: '选择贴在果冻表面的花纹。', expr_skin_texture: '选择表面细小凹凸的肌理样式。', expr_skin_strength: '越高，表面的细小凹凸越明显。',
  expr_pattern_color: '设置花纹的颜色。', expr_pattern_alpha: '越高，花纹越清晰；越低越淡。', expr_pattern_density: '调整花纹重复的疏密和单个图案的大小。',
  color_preset: '载入一组主体、顶部和耳朵颜色。', color_body: '设置果冻主体下部的颜色。', color_top: '设置果冻顶部的颜色。',
  color_ears: '设置耳朵外侧的颜色。', color_ears_inner: '设置耳朵内侧的颜色。', gradient_pos: '移动顶部颜色与主体颜色的交界位置。', gradient_range: '越高，两种颜色之间的过渡越柔和、范围越宽。',
  props_scale: '调整场景道具的大小，对应碰撞形状也会一起调整。', props_collide: '开启后，道具会压动果冻；关闭后取消道具与软体的接触作用。',
  light_on: '开启或关闭场景灯光。', light_intensity: '越高，灯光越亮，高光和透射受光也会变化。',
  light_x: '左右移动灯光，可调到场景中心两侧。', light_y: '上下移动灯光，改变照射高度。', light_z: '前后移动灯光，改变照射方向。',
  expr_preset: '选择一整套表情；之后仍可单独调整眼睛、嘴巴和配饰。', expr_eye_style: '更换眼睛的形状。', expr_mouth_style: '更换嘴巴的形状。',
  expr_brow_style: '更换眉毛样式。', expr_lash_style: '更换睫毛样式。', expr_highlight_on: '显示或隐藏眼睛中的高光。',
  expr_highlight_style: '更换眼睛高光的形状。', expr_highlight_scale: '调整眼睛高光的大小。', expr_hetero_on: '开启后可以给两只眼睛设置不同颜色。',
  expr_glasses_style: '选择眼镜，或取消眼镜装饰。', expr_blush_style: '更换腮红的形状。', expr_blush_size: '调整腮红占据的面积。', expr_blush_scale: '越高，腮红颜色越浓。',
  face_scale: '整体调整表情在果冻表面的大小。', face_x: '左右移动表情的位置。', face_y: '上下移动表情的位置。',
  expr_auto_blink: '开启后，果冻会间歇自动眨眼。', expr_poke_react: '开启后，戳击会临时切换到指定表情。',
  expr_poke_preset: '选择被戳时临时显示的表情。', expr_poke_hold: '设置被戳后的表情保留多久，时间结束后恢复。',
  expr_fall_react: '开启后，从高处下落时自动切换表情。', expr_fall_preset: '选择下落过程中显示的表情。',
  sfx_master: '统一开启或关闭所有互动音效。', sfx_slap: '开启或关闭戳击、拍打时的声音。', sfx_slap_vol: '调整拍击声的响度。',
  sfx_voice: '开启或关闭角色发声。', sfx_voice_vol: '调整角色声音的响度。', sfx_pitch: '越高，角色声音越尖；越低，声音越低沉。',
  sfx_delay: '设置互动后延迟多久播放角色声音。', sfx_idle: '开启或关闭没有操作时的待机声音。', sfx_idle_vol: '调整待机声音的响度。',
  sfx_idle_rate: '越高，待机时发声越频繁；调到最左侧则停止待机发声。',
  speech_on: '开启后，待机、抓取和戳击时会显示台词气泡。', speech_rate: '越高，触发台词的机会越多。', speech_hold: '设置每句台词在画面上停留多久。',
  phys_grid_detail: '越高，物理网格越细、局部形变更精细，但计算量也越大。调整后会重建网格。',
  phys_mesh_wire: '显示参与物理计算的网格线，便于观察局部形变。', phys_delaunay_mesh: '切换到另一种三角网格布局，并重新建立软体。',
  phys_room: '显示或隐藏背景房间。', phys_bg_color: '设置隐藏房间后的纯色背景，截图和录制也会使用。', phys_flat_light: '关闭方向光与阴影，用均匀光线拍摄绿幕素材。', phys_flat_key: '关闭光影时保留一盏不带阴影的弱方向光，让果冻仍有光泽；关掉后只剩均匀环境光。', phys_plate: '显示或隐藏盘子。', cap_duration: '设置录制一次动画的持续时间。',
  expr_slot_size: '调整当前装饰的大小。', expr_slot_x: '左右移动当前装饰。', expr_slot_y: '上下移动当前装饰。', expr_slot_rot: '旋转当前装饰。', expr_slot_color: '设置当前装饰的颜色。'
};

export function initSettingsTips(getLanguage) {
  const popup = document.createElement('div');
  popup.id = 'settingsTip';
  popup.className = 'settings-tip';
  popup.role = 'tooltip';
  popup.hidden = true;
  document.body.appendChild(popup);
  let active = null;
  let hovered = null;
  const labelFor = row => row.querySelector('label[data-i18n], .expr-subtitle[data-i18n]');
  const describe = row => {
    const label = labelFor(row);
    if (!label) return '';
    const key = label.dataset.i18n;
    const hint = row.querySelector('small[data-i18n], .props-hint:not([id])');
    // This setting explains a physical distinction, so use its translated
    // help text for every language rather than falling back to generic help.
    if (key === 'phys_mass' && hint) return hint.textContent.trim();
    if (getLanguage() === 'en') {
      if (hint) return hint.textContent.trim();
      const control = row.querySelector('input, select, button');
      const name = label.textContent.trim();
      if (control?.type === 'checkbox') return `Turn ${name.toLowerCase()} on or off.`;
      if (control?.type === 'color') return `Choose the color for ${name.toLowerCase()}.`;
      if (control?.tagName === 'SELECT') return `Choose a ${name.toLowerCase()} option. Changes apply immediately.`;
      return `Adjust ${name.toLowerCase()}. Changes apply immediately; lower values are on the left and higher values on the right.`;
    }
    return tips[key] || hint?.textContent.trim() || `调整“${label.textContent.trim()}”，更改后立即应用。`;
  };
  const controlsFor = row => [...row.querySelectorAll('input, select, button, label[data-i18n]')];
  const hide = () => {
    if (active) for (const el of controlsFor(active)) {
      const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== popup.id);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
    }
    popup.hidden = true;
    active = null;
  };
  const show = row => {
    const text = describe(row);
    if (!text) { hide(); return; }
    if (active !== row) hide();
    active = row;
    popup.textContent = text;
    popup.lang = getLanguage() === 'en' ? 'en' : 'zh-CN';
    popup.hidden = false;
    for (const el of controlsFor(row)) {
      const ids = new Set((el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
      ids.add(popup.id); el.setAttribute('aria-describedby', [...ids].join(' '));
    }
    const box = row.getBoundingClientRect(), rect = popup.getBoundingClientRect();
    let left = box.right + 12;
    if (left + rect.width > innerWidth - 10) left = box.left - rect.width - 12;
    if (left < 10) left = Math.max(10, Math.min(box.left, innerWidth - rect.width - 10));
    let top = box.top + (box.height - rect.height) / 2;
    if (innerWidth < 600) top = box.bottom + 8;
    popup.style.left = `${left}px`;
    popup.style.top = `${Math.max(10, Math.min(top, innerHeight - rect.height - 10))}px`;
  };
  const findRow = target => target instanceof Element ? target.closest('#ui .ctrl, .float-drawer .ctrl') : null;
  document.addEventListener('pointerover', e => {
    const row = findRow(e.target);
    if (!row || row.contains(e.relatedTarget)) return;
    hovered = row; show(row);
  });
  document.addEventListener('pointerout', e => {
    const row = findRow(e.target);
    if (!row || row.contains(e.relatedTarget)) return;
    hovered = null; hide();
  });
  document.addEventListener('focus', e => { const row = findRow(e.target); if (row) show(row); }, true);
  document.addEventListener('focusout', e => {
    const row = findRow(e.target);
    if (row && !row.contains(e.relatedTarget)) { if (hovered) show(hovered); else hide(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
  document.addEventListener('scroll', () => {
    const focusedRow = findRow(document.activeElement);
    if (active && focusedRow === active) show(active); else hide();
  }, true);
  document.addEventListener('toggle', hide, true);
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);
  const prepare = root => {
    for (const label of root.querySelectorAll('.ctrl > label[data-i18n]')) {
      label.classList.add('setting-help-label');
      label.tabIndex = 0;
    }
    // Existing text stays available to language switching, without taking up row space.
    for (const hint of root.querySelectorAll('.ctrl > small[data-i18n], .ctrl > .props-hint:not([id])')) hint.hidden = true;
  };
  prepare(document);
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node instanceof Element && !popup.contains(node) && node !== popup) prepare(node.parentElement || node);
    }
    if (active) show(active);
  });
  for (const root of document.querySelectorAll('#ui, .float-drawer')) observer.observe(root, {childList: true, subtree: true});
}
