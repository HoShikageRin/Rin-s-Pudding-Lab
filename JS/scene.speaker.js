/**
 * 房间里的布丁音箱
 *
 *   · 摆在左前方地板上的一只奶油色小音箱，跟着背景音乐的起伏轻轻律动；
 *   · 两只喇叭的振膜随音量鼓起来（0 → 1 映射成 1.00 → 1.16 的缩放），
 *     鼓点落下时会先冲一下再慢慢回落，静止时只是极轻的呼吸；
 *   · 和房间其他家具一样参与软体碰撞：给果冻两个静态球形障碍，
 *     推过去会被挡住，不会穿模；
 *   · 整个 group 挂在房间 group 下，关掉「显示房间」时一起消失。
 */

import * as THREE from 'three';
import { ROOM } from './scene.room.config.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FLOOR = ROOM.floorY;

function bodyMaterial(color, roughness = 0.46) {
  return new THREE.MeshPhysicalNodeMaterial({
    color,
    roughness,
    metalness: 0,
    clearcoat: 0.45,
    clearcoatRoughness: 0.4,
  });
}

function membraneMaterial(color) {
  return new THREE.MeshStandardNodeMaterial({ color, roughness: 0.38, metalness: 0 });
}

/**
 * @param {{parent: THREE.Object3D, position?: number[], yaw?: number}} options
 * @returns {{group: THREE.Group, obstacles: Array<{center: THREE.Vector3, radius: number}>, update: Function, dispose: Function}}
 */
export function createRoomSpeaker({
  parent,
  position = [-5.05, FLOOR, -0.15],
  yaw = 0.42,
} = {}) {
  const group = new THREE.Group();
  group.name = 'roomSpeaker';
  group.position.set(position[0], position[1], position[2]);
  group.rotation.y = yaw;

  const W = 0.78, H = 0.98, D = 0.58;
  const CY = H / 2 + 0.04;       // 箱体中心高度（脚垫之上）

  // 奶油色圆润箱体配草莓、薄荷小细节。
  const body = new THREE.Mesh(
    new RoundedBoxGeometry(W, H, D, 6, 0.115),
    bodyMaterial(0xffedcf, 0.5),
  );
  body.position.y = CY;
  group.add(body);

  const panel = new THREE.Mesh(
    new RoundedBoxGeometry(W * 0.86, H * 0.88, 0.055, 5, 0.075),
    bodyMaterial(0xfff8ec, 0.6),
  );
  panel.position.set(0, CY, D / 2 + 0.002);
  group.add(panel);

  const FRONT = D / 2 + 0.085;
  const WOO = CY - 0.09;
  const wooferRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.217, 0.023, 12, 48),
    bodyMaterial(0xd59b9b, 0.5),
  );
  wooferRing.position.set(0, WOO, FRONT);
  group.add(wooferRing);

  // 旋转截面形成正对前方的圆形凹盆；中心低于外沿，不再用球面切片。
  const woofer = new THREE.Group();
  woofer.name = 'speakerWoofer';
  woofer.position.set(0, WOO, FRONT);
  const coneGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.215, 0.004),
    new THREE.Vector2(0.19, 0.006),
    new THREE.Vector2(0.16, -0.018),
    new THREE.Vector2(0.065, -0.035),
    new THREE.Vector2(0, -0.035),
  ], 48);
  coneGeo.rotateX(Math.PI / 2);
  const cone = new THREE.Mesh(coneGeo, membraneMaterial(0xb58d83));
  woofer.add(cone);
  const dustCap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 24, 16), membraneMaterial(0x88665e));
  dustCap.scale.z = 0.42;
  dustCap.position.z = -0.019;
  woofer.add(dustCap);
  group.add(woofer);

  const TWE = CY + 0.27;
  const tweeterRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.09, 0.014, 12, 32),
    bodyMaterial(0xb6d7bd, 0.5),
  );
  tweeterRing.position.set(0, TWE, FRONT);
  group.add(tweeterRing);

  const tweeter = new THREE.Group();
  tweeter.name = 'speakerTweeter';
  tweeter.position.set(0, TWE, FRONT);
  const tweeterWell = new THREE.Mesh(new THREE.CircleGeometry(0.09, 32), membraneMaterial(0xb39587));
  tweeterWell.position.z = -0.009;
  tweeter.add(tweeterWell);
  const tweeterDome = new THREE.Mesh(new THREE.SphereGeometry(0.049, 24, 16), membraneMaterial(0x99796d));
  tweeterDome.scale.z = 0.45;
  tweeter.add(tweeterDome);
  group.add(tweeter);

  // 背面是一块干净的奶油色背板，不放任何喇叭。
  const backPanel = new THREE.Mesh(
    new RoundedBoxGeometry(W * 0.86, H * 0.88, 0.055, 5, 0.075),
    bodyMaterial(0xf7ead8, 0.64),
  );
  backPanel.position.set(0, CY, -D / 2 - 0.002);
  group.add(backPanel);

  // 半圆提手保持在竖直 XY 平面，两端落在箱顶。
  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.027, 10, 28, Math.PI),
    bodyMaterial(0xe4adb0, 0.5),
  );
  handle.position.set(0, CY + H / 2, -0.02);
  group.add(handle);

  const footGeo = new RoundedBoxGeometry(0.18, 0.08, 0.22, 3, 0.025);
  for (const s of [-1, 1]) {
    const foot = new THREE.Mesh(footGeo, bodyMaterial(0xb3d5bc, 0.6));
    foot.position.set(s * 0.19, 0.04, -0.02);
    group.add(foot);
  }

  // 底部窄控制条只留音量旋钮和电源灯。
  const controlY = CY - 0.36;
  const controls = new THREE.Mesh(
    new RoundedBoxGeometry(0.43, 0.072, 0.018, 3, 0.015),
    bodyMaterial(0xd8bea2, 0.7),
  );
  controls.position.set(0, controlY, D / 2 + 0.037);
  group.add(controls);
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.025, 24), bodyMaterial(0x7c6654, 0.5));
  knob.rotation.x = Math.PI / 2;
  knob.position.set(0.15, controlY, D / 2 + 0.056);
  group.add(knob);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), membraneMaterial(0x8fc3a3));
  led.position.set(-0.16, controlY, D / 2 + 0.049);
  group.add(led);

  group.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  parent.add(group);
  group.updateWorldMatrix(true, true);

  // 静态碰撞球：身体下半段一颗、上半段一颗，覆盖整只音箱
  const obstacles = [
    { center: new THREE.Vector3(0, 0.28, 0), radius: 0.34 },
    { center: new THREE.Vector3(0, 0.74, 0), radius: 0.35 },
  ].map((o) => ({
    center: o.center.clone().applyMatrix4(group.matrixWorld),
    radius: o.radius * group.getWorldScale(new THREE.Vector3()).x,
  }));

  // 一张手绘音符贴图供十个精灵共用，不依赖字体或 emoji。
  const noteCanvas = document.createElement('canvas');
  noteCanvas.width = noteCanvas.height = 64;
  const ctx = noteCanvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(23, 46, 10, 7, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(31, 44);
  ctx.lineTo(31, 13);
  ctx.bezierCurveTo(39, 16, 47, 17, 47, 27);
  ctx.stroke();
  const noteTexture = new THREE.CanvasTexture(noteCanvas);
  noteTexture.colorSpace = THREE.SRGBColorSpace;
  noteTexture.minFilter = THREE.LinearMipmapLinearFilter;
  noteTexture.magFilter = THREE.LinearFilter;
  noteTexture.generateMipmaps = true;
  const notes = [];
  for (let i = 0; i < 10; i++) {
    const material = new THREE.SpriteNodeMaterial({
      map: noteTexture, color: i % 2 ? 0x8cbdac : 0xdd91ac,
      transparent: true, opacity: 0, depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.name = 'speakerMusicNote';
    sprite.visible = false;
    group.add(sprite);
    notes.push({ sprite, age: 3, life: 2.5, startX: 0, drift: 0 });
  }
  let emissionTime = 0;
  let noteIndex = 0;
  let smoothLevel = 0;
  let swayPhase = Math.random() * Math.PI * 2;

  function update(level, dt = 1 / 60, playing = false) {
    const target = Math.max(0, Math.min(1, Number(level) || 0));
    // 快起慢落，振膜冲出时才有「咚」的感觉
    const rate = target > smoothLevel ? 13 : 4.2;
    smoothLevel += (target - smoothLevel) * Math.min(1, dt * rate);
    swayPhase += dt * 1.5;

    const breath = 0.5 + 0.5 * Math.sin(swayPhase);
    const punch = smoothLevel;
    woofer.scale.set(1 + punch * 0.16, 1 + punch * 0.16, 1 + punch * 0.34);
    tweeter.scale.set(1 + punch * 0.13, 1 + punch * 0.13, 1 + punch * 0.28);
    wooferRing.scale.setScalar(1 + punch * 0.07);
    tweeterRing.scale.setScalar(1 + punch * 0.06);

    // 箱体保持贴地，只让喇叭和指示灯轻轻呼吸。
    led.scale.setScalar(1 + (playing ? breath * 0.08 + punch * 0.15 : 0));
    emissionTime = playing ? emissionTime + dt : 0;
    if (playing && emissionTime >= 0.52) {
      emissionTime %= 0.52;
      const note = notes[noteIndex++ % notes.length];
      note.age = 0;
      note.startX = (noteIndex % 2 ? -1 : 1) * 0.18;
      note.drift = (noteIndex % 2 ? -1 : 1) * 0.09;
      note.sprite.visible = true;
      note.sprite.position.set(note.startX, H + 0.08, 0.12);
      note.sprite.scale.setScalar(0.16);
    }
    for (const note of notes) {
      if (!note.sprite.visible) continue;
      note.age += dt;
      const t = note.age / note.life;
      if (t >= 1) {
        note.sprite.visible = false;
        continue;
      }
      note.sprite.position.x = note.startX + note.drift * note.age + Math.sin(t * 5) * 0.035;
      note.sprite.position.y = H + 0.08 + note.age * 0.28;
      note.sprite.material.opacity = Math.min(1, t * 8) * (1 - t) * 0.82;
      note.sprite.material.rotation = Math.sin(t * 4) * 0.16;
      note.sprite.scale.setScalar(0.16 + t * 0.055);
    }
  }

  function dispose() {
    parent.remove(group);
    for (const note of notes) note.sprite.material.dispose();
    noteTexture.dispose();
    group.traverse((child) => {
      if (!child.isMesh) return;
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) m?.dispose?.();
    });
  }

  return { group, obstacles, update, dispose };
}
