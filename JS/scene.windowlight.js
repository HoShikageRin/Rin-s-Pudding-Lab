import * as THREE from 'three';
import { ROOM, WINDOW } from './scene.room.config.js';
import { linearMipmap } from './tex.filters.js';

// Candela at the exterior projector; inverse-square falloff remains enabled.
// Keep this independent of the ceiling-lamp switch: moonlight still enters at night.
// [窗光颜色, 直射强度(cd), 室内反照强度(cd)]
const SKY_FILL = {sugarNoon:.42,strawberrySunset:.34,moonMochi:.14,snowParfait:.40,rainTruffle:.28,sakuraDrift:.38,auroraPudding:.17,dawnMilk:.32};
function presetBrightness(id) { return SKY_FILL[id] ?? SKY_FILL.sugarNoon; }
const PALETTES = {
  sugarNoon:        [0xfff3dc, 3600, 250],
  strawberrySunset:[0xffb37e, 2600, 180],
  moonMochi:        [0xa4c5ff,  420,  70],
  snowParfait:      [0xe4efff, 2400, 190],
  rainTruffle:     [0xb8cce4, 1700, 140],
  sakuraDrift:     [0xffdde6, 2900, 210],
  auroraPudding:   [0x93d9d0,  500,  18],
  dawnMilk:        [0xffdfc2, 2200, 150],
};

/**
 * Project the real six glass panes into the light camera. The wall is oblique
 * to that camera: drawing a plain rectangle here would misalign its silhouette.
 * Black RGB (rather than transparent pixels) blocks illumination in SpotLight.map.
 */
function makeAperture(camera) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  ctx.filter = 'blur(1.5px)';

  // Matches buildWindowUnit: 0.20 outer frame, 0.10 central/row muntins.
  const innerW = WINDOW.width - 0.20;
  const innerH = WINDOW.height - 0.20;
  const bar = 0.10;
  const cellH = (innerH - bar * 2) / 3;
  const row = cellH / 2 + bar / 2;
  const xs = [
    [WINDOW.x - innerW / 2, WINDOW.x - bar / 2],
    [WINDOW.x + bar / 2, WINDOW.x + innerW / 2],
  ];
  const ys = [
    [WINDOW.y - innerH / 2, WINDOW.y - row - bar / 2],
    [WINDOW.y - row + bar / 2, WINDOW.y + row - bar / 2],
    [WINDOW.y + row + bar / 2, WINDOW.y + innerH / 2],
  ];
  const point = new THREE.Vector3();
  for (const [left, right] of xs) {
    for (const [bottom, top] of ys) {
      ctx.beginPath();
      for (const [i, [x, y]] of [[left, bottom], [right, bottom], [right, top], [left, top]].entries()) {
        point.set(x, y, ROOM.backZ + 0.11).project(camera);
        const u = (point.x * 0.5 + 0.5) * size;
        const v = (-point.y * 0.5 + 0.5) * size;
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  // NodeMaterial's projector UVs already follow the renderer's image convention.
  // CanvasTexture's default flip would invert this oblique aperture vertically.
  map.flipY = false;
  map.colorSpace = THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  linearMipmap(map);
  map.name = 'window-aperture';
  return map;
}

/**
 * One shadow-casting window source, supported by Three r187 NodeMaterial.
 * Parent: disable generic front/back/bottom/fill lights, keep ambient/hemi dim,
 * and call apply(preset.id, { roomVisible }) on preset and room visibility changes.
 * The lamp's on/off state must not control this source.
 */
export function createWindowLight({ scene, room }) {
  const group = new THREE.Group();
  group.name = 'windowLighting';
  const opening = new THREE.Vector3(WINDOW.x, WINDOW.y, ROOM.backZ);
  const floorCenter = new THREE.Vector3(0, ROOM.floorY, 0);
  const incoming = floorCenter.clone().sub(opening);
  const light = new THREE.SpotLight(0xfff3dc, 3600, 0, 0.2, 0.42, 2);
  light.name = 'windowIncomingLight';
  // A distant exterior source approximates parallel sunlight while retaining
  // depth falloff. Its central ray passes through the opening to floor (0,0).
  light.position.copy(opening).addScaledVector(incoming, -3);
  light.target.position.copy(floorCenter);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.camera.near = 0.5;
  light.shadow.camera.far = 75;
  light.shadow.bias = -0.0001;
  light.shadow.normalBias = 0.025;
  light.shadow.radius = 7;
  light.shadow.blurSamples = 12;
  group.add(light, light.target);

  // 窗光「反照」：一束不带阴影的宽角柔光，从窗口斜照进屋。
  // 真正的窗户不是一根聚光灯：它会把整面墙、地板都染上一点天光。
  // 没有这层，白天墙纸是平的，夜里关灯后房间只剩黑块。
  const bounce = new THREE.SpotLight(0xfff3dc, 250, 0, Math.PI * 0.48, 1, 2);
  bounce.name = 'windowBounceLight';
  bounce.position.set(WINDOW.x, WINDOW.y, ROOM.backZ + 0.12);
  bounce.target.position.set(0, ROOM.floorY + 2.2, ROOM.frontZ * 0.55);
  bounce.castShadow = false;
  group.add(bounce, bounce.target);

  // Fit a circular cone *around* the aperture; the cookie defines its shape.
  // Use room-local coordinates so a moved room carries the source with it.
  const projector = new THREE.PerspectiveCamera();
  projector.position.copy(light.position);
  projector.lookAt(floorCenter);
  projector.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  let slope = 0;
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      p.set(WINDOW.x + x * WINDOW.width / 2, WINDOW.y + y * WINDOW.height / 2, ROOM.backZ);
      p.applyMatrix4(projector.matrixWorldInverse);
      slope = Math.max(slope, Math.hypot(p.x, p.y) / -p.z);
    }
  }
  light.angle = Math.atan(slope * 1.12);
  projector.fov = THREE.MathUtils.radToDeg(light.angle * 2);
  projector.near = light.shadow.camera.near;
  projector.far = light.shadow.camera.far;
  projector.updateProjectionMatrix();
  const map = makeAperture(projector);
  light.map = map;
  (room?.group || scene).add(group);
  let disposed = false;
  let baseIntensity = 3600;
  let baseBounce = 250;
  let curtainCover = 0;
  let initialized = false;
  let activePreset = null;
  let elapsed = 1.2;
  const fromColor = light.color.clone(), targetColor = light.color.clone();
  let fromIntensity = baseIntensity, targetIntensity = baseIntensity;
  let fromBounce = baseBounce, targetBounce = baseBounce;
  let fromSky = .42, targetSky = .42;
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  // 窗帘拉上时，直射光被布挡住，室内反照也一起变暗；
  // 但保留一点点，免得整间屋瞬间黑掉、看起来像灯被关了。
  function setCurtainCover(cover) {
    curtainCover = Math.max(0, Math.min(1, Number(cover) || 0));
    light.intensity = baseIntensity * (1 - 0.94 * curtainCover);
    bounce.intensity = baseBounce * (1 - 0.68 * curtainCover);
  }

  function apply(presetId, { roomVisible = true } = {}) {
    if (disposed) return;
    const [color, intensity, bounceIntensity] = PALETTES[presetId] || PALETTES.sugarNoon;
    const sceneVisible = Boolean(roomVisible);
    if (activePreset === presetId && group.visible === sceneVisible) return;
    activePreset = presetId;
    fromColor.copy(light.color);
    targetColor.setHex(color);
    fromIntensity = baseIntensity;
    fromBounce = baseBounce;
    fromSky = skylight.intensity;
    targetIntensity = intensity;
    targetBounce = bounceIntensity;
    targetSky = presetBrightness(presetId);
    baseIntensity = reduced?.matches || !initialized ? targetIntensity : fromIntensity;
    baseBounce = reduced?.matches || !initialized ? targetBounce : fromBounce;
    elapsed = reduced?.matches || !initialized ? 1.2 : 0;
    if (!initialized || reduced?.matches) {
      light.color.copy(targetColor);
      bounce.color.copy(targetColor);
      skylight.intensity = targetSky;
      initialized = true;
    }
    setCurtainCover(curtainCover);
    group.visible = sceneVisible;
  }

  function update(dt) {
    if (!initialized || elapsed >= 1.2) return;
    elapsed = Math.min(1.2, elapsed + Math.max(0, Number(dt) || 0));
    const t = elapsed / 1.2, eased = t * t * (3 - 2 * t);
    light.color.copy(fromColor).lerp(targetColor, eased);
    bounce.color.copy(light.color);
    baseIntensity = fromIntensity + (targetIntensity - fromIntensity) * eased;
    baseBounce = fromBounce + (targetBounce - fromBounce) * eased;
    skylight.intensity = fromSky + (targetSky - fromSky) * eased;
    setCurtainCover(curtainCover);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    light.map = null;
    map.dispose();
    light.dispose();
    bounce.dispose();
  }

  const skylight = new THREE.HemisphereLight(0xfff2e4,0x8b7685,0.42);
  skylight.name='windowSkyFill';
  group.add(skylight);

  apply('sugarNoon');
  return { apply, update, setCurtainCover, light, bounce, skylight, lights: [light, bounce, skylight], group, dispose };
}
