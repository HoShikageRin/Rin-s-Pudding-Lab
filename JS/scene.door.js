/**
 * 房间前墙上的门 —— 开场镜头要「从门外推门进来」，所以这是一扇真门
 *
 * 【为什么必须是真门洞】门洞是从墙上真抠出来的缺口，门扇打开之后外面的光、
 * 屋里的景才真的能透过去；否则门一推就是一整块贴图。
 *
 * 【为什么装在前墙】用户要「门开在果冻脸朝向的那面墙」：默认机位在房间 +z 一侧，
 * 果冻正对着它，前墙就是镜头这一侧。所以门框、门洞、踢脚线断口全在前墙上，
 * 位置与方向由 scene.room.config.js 导出的 DOOR_FRAME 统一决定。
 *
 * 组成：
 *   · 门框（左右门柱 + 门楣 + 门内的门槛台阶）—— 顺带给墙「补出厚度」，
 *     因为房间的墙是一张没有厚度的平面，只看得到洞口边缘
 *   · 门扇（绕左侧门轴向屋里开）—— 奶油色圆角门板 + 两块凹板 + 小圆窗 + 门牌 + 把手
 *   · 开关动画（一阶弹簧 + 过冲回弹）—— 「播放」和「关起来」都是这一套，
 *     不需要外部再写时间轴；开场镜头只需要调用 setOpen(true / false)
 *
 * 所有尺寸都读 ROOM / DOOR 配置，门洞位置和墙上抠出来的洞是同一份数字。
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM, DOOR, DOOR_FRAME, doorLocalToWorld } from './scene.room.config.js';

// 门牌字体（全字库）文件较大：模块一加载就开始下载并复用同一个 Promise，
// 不等建门时才请求，这样开场遮罩消失前门牌就能画好，第一次进门不会空白。
const PLAQUE_FONT_SPEC = '700 150px "SpeechFallback", "Microsoft YaHei", sans-serif';
const PLAQUE_FONT_SPEC_EN = '600 54px "SpeechFallback", "Microsoft YaHei", sans-serif';
const plaqueFontsReady = (() => {
  if (typeof document === 'undefined' || !document.fonts?.load) return Promise.resolve();
  return Promise.all([
    document.fonts.load(PLAQUE_FONT_SPEC, '果冻工坊'),
    document.fonts.load(PLAQUE_FONT_SPEC_EN, "RIN'S PUDDING LAB"),
  ]).catch(() => {});
})();

/** 门的配色：奶油色门框 + 草莓奶油门板，和窗外甜点世界、房间里的小家具同一套粉白 */
const C = {
  frame: 0xfff0e5,
  frameEdge: 0xf6d9c8,
  leaf: 0xffe6d9,
  leafEdge: 0xf9d2c2,
  inset: 0xf7ccbb,
  heart: 0xf4909f,
  knob: 0xf5c877,
  knobDark: 0xe0ab5c,
  matIn: 0xf9a8b8,
  matOut: 0xfff3e6,
  glow: 0xfff2cf,
};

/**
 * 门扇开关的弹簧参数
 *
 * 【为什么用弹簧而不是固定时长的缓动】用户要「关起来时有点回弹」。
 * 弹簧自然就会过冲再停住，而且中途再改目标（比如镜头还没走完门就要关）
 * 也不会跳变。阻尼比 0.72 → 到位时轻轻一顿，看起来是「门自己荡回去靠上门框」。
 */
/** 开关门的弹簧：慢一点、稳一点，开到最后轻轻一顿（太快的门像被踹开的） */
const OPEN_OMEGA = 4.4;
const OPEN_ZETA = 0.72;

export function buildDoorUnit() {
  const group = new THREE.Group();
  group.name = 'roomDoor';
  group.position.set(DOOR_FRAME.origin.x, DOOR_FRAME.origin.y, DOOR_FRAME.origin.z);
  group.rotation.y = DOOR_FRAME.rotationY;

  const materials = [];
  const textures = [];
  const lit = (color, roughness = 0.6) => {
    const m = new THREE.MeshStandardNodeMaterial({
      color,
      roughness,
      metalness: 0,
      // 室内灯只照得到屋里这一面；门扇开出去的时候外面那面几乎没光，
      // 给一点自发光托底，门在外面才不会变成一块黑片。
      emissive: new THREE.Color(color).multiplyScalar(0.12),
    });
    materials.push(m);
    return m;
  };
  const unlit = (color) => {
    const m = new THREE.MeshBasicNodeMaterial({ color });
    materials.push(m);
    return m;
  };

  // 组内全部使用门局部坐标；组级变换一次映射到右墙。
  const cx = 0;
  const floorY = 0;
  const halfW = DOOR.width / 2;
  const sillY = DOOR.sillY - ROOM.floorY;
  const topY = DOOR.height;
  const wallZ = 0;
  const out = 1;
  /** 门扇细节朝屋里 / 朝门外：out=+1（前墙）时屋里是 -z，所以取反 */
  const inZ = (v) => v * -out;

  const frameMat = lit(C.frame, 0.58);
  const frameEdgeMat = lit(C.frameEdge, 0.62);
  // 门扇上的木纹：一张很淡的竖直纹理，几条手绘感的线就够了，不抢果冻的奶油色。
  const grainCanvas = document.createElement('canvas');
  grainCanvas.width = 256;
  grainCanvas.height = 512;
  const grainCtx = grainCanvas.getContext('2d');
  grainCtx.fillStyle = '#ffffff';
  grainCtx.fillRect(0, 0, grainCanvas.width, grainCanvas.height);
  grainCtx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const x = 22 + i * 33;
    grainCtx.strokeStyle = i % 2 ? 'rgba(150, 104, 78, 0.15)' : 'rgba(176, 130, 102, 0.11)';
    grainCtx.lineWidth = i % 3 === 0 ? 2.4 : 1.5;
    grainCtx.beginPath();
    for (let y = -8; y <= grainCanvas.height + 8; y += 20) {
      const wobble = Math.sin(y / 74 + i * 1.7) * 4.5 + Math.sin(y / 23 + i) * 1.4;
      if (y <= -8) grainCtx.moveTo(x + wobble, y); else grainCtx.lineTo(x + wobble, y);
    }
    grainCtx.stroke();
  }
  const grainTexture = new THREE.CanvasTexture(grainCanvas);
  grainTexture.colorSpace = THREE.SRGBColorSpace;
  grainTexture.wrapS = grainTexture.wrapT = THREE.RepeatWrapping;
  textures.push(grainTexture);
  const leafMat = new THREE.MeshStandardNodeMaterial({
    color: C.leaf,
    roughness: 0.52,
    metalness: 0,
    map: grainTexture,
    emissive: new THREE.Color(C.leaf).multiplyScalar(0.12),
  });
  materials.push(leafMat);
  const leafEdgeMat = lit(C.leafEdge, 0.56);
  const insetMat = lit(C.inset, 0.68);
  const knobMat = lit(C.knob, 0.34);
  const knobDarkMat = lit(C.knobDark, 0.42);
  const heartMat = lit(C.heart, 0.5);
  const glowMat = unlit(C.glow);
  const matInMat = lit(C.matIn, 0.85);
  const matOutMat = lit(C.matOut, 0.9);

  // ---------- 门框 ----------
  // 门柱跨在墙两侧（前后各探出 0.25）：房间的墙是一张平面，
  // 靠门框自己补出 0.5 的墙厚，从侧面看才不是一片纸。
  const jambW = 0.24;
  const jambD = 0.5;
  const jambY = (topY + 0.30 + floorY) / 2;
  const jambH = topY + 0.30 - floorY;
  const jambGeo = new RoundedBoxGeometry(jambW, jambH, jambD, 3, 0.05);
  for (const s of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, frameMat);
    jamb.position.set(cx + s * (halfW + jambW / 2), jambY, wallZ + out * 0.02);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    group.add(jamb);
  }

  // 门楣：比门柱宽一点，两头做成小圆头，像一个奶油拱顶
  const headW = DOOR.width + jambW * 2 + 0.16;
  const head = new THREE.Mesh(new RoundedBoxGeometry(headW, 0.30, jambD + 0.06, 3, 0.08), frameMat);
  head.position.set(cx, topY + 0.15, wallZ + out * 0.02);
  head.castShadow = true;
  head.receiveShadow = true;
  group.add(head);

  // 门洞衬板：把「墙是一张纸」的洞口厚度补出来。衬板比门框内侧再缩进 0.01，
  // 于是洞口边最先看到的是门框内侧、然后是衬板，两者不共面，不会闪线。
  const liningMat = frameEdgeMat;
  const liningD = jambD - 0.02;
  const liningGeo = new RoundedBoxGeometry(0.04, topY - floorY, liningD, 2, 0.012);
  for (const s of [-1, 1]) {
    const lining = new THREE.Mesh(liningGeo, liningMat);
    lining.position.set(cx + s * (halfW - 0.03), (topY + floorY) / 2, wallZ + out * 0.005);
    lining.castShadow = true;
    lining.receiveShadow = true;
    group.add(lining);
  }
  const liningTopGeo = new RoundedBoxGeometry(DOOR.width - 0.04, 0.04, liningD, 2, 0.012);
  const liningTop = new THREE.Mesh(liningTopGeo, liningMat);
  liningTop.position.set(cx, topY - 0.03, wallZ + out * 0.005);
  liningTop.receiveShadow = true;
  group.add(liningTop);

  // 门楣下面一圈细线脚：让门框和门扇有层次，不是一整块
  const trim = new THREE.Mesh(new RoundedBoxGeometry(DOOR.width + 0.10, 0.075, jambD + 0.02, 2, 0.025), frameEdgeMat);
  trim.position.set(cx, topY - 0.03, wallZ + out * 0.02);
  group.add(trim);

  // 门楣上方的小雨棚：一排奶油 / 草莓粉圆润扇贝，像蛋糕上挤出来的裱花。
  const scallopCount = 7;
  const scallopW = 0.40;
  const scallopSpan = DOOR.width + 0.10;
  const scallopGeo = new RoundedBoxGeometry(scallopW, 0.30, 0.50, 3, 0.13);
  for (let i = 0; i < scallopCount; i++) {
    const t = i / (scallopCount - 1) - 0.5;
    const scallop = new THREE.Mesh(scallopGeo, i % 2 === 0 ? heartMat : frameMat);
    scallop.position.set(cx + t * (scallopSpan - scallopW), topY + 0.46, out * 0.26);
    scallop.rotation.x = -0.16;
    scallop.castShadow = true;
    group.add(scallop);
  }
  const canopyTop = new THREE.Mesh(
    new RoundedBoxGeometry(DOOR.width + jambW * 2 + 0.30, 0.12, 0.62, 3, 0.05),
    leafEdgeMat,
  );
  canopyTop.position.set(cx, topY + 0.67, out * 0.16);
  canopyTop.castShadow = true;
  group.add(canopyTop);

  // 门槛台阶：室内这一面比地面高一级，门扇底边正好坐在这一级上，
  // 从屋里看门口有一小级台阶，不会觉得门悬在半空。
  const sillH = sillY - floorY;
  const sill = new THREE.Mesh(new RoundedBoxGeometry(DOOR.width + 0.12, sillH, 0.34, 2, 0.03), frameEdgeMat);
  sill.position.set(cx, floorY + sillH / 2, wallZ - out * 0.14);
  sill.receiveShadow = true;
  group.add(sill);

  // 屋里门口的小地垫（门口一进来踩的那块）
  const mat = new THREE.Mesh(new RoundedBoxGeometry(DOOR.width * 0.78, 0.035, 0.86, 2, 0.05), matInMat);
  mat.position.set(cx, floorY + 0.019, wallZ - out * 1.02);
  mat.receiveShadow = true;
  group.add(mat);

  // ---------- 门扇 ----------
  const hingeX = cx - halfW + 0.03;
  const leafW = DOOR.width - 0.10;
  const leafH = topY - sillY - 0.035;
  const leafT = DOOR.leafThickness;

  const pivot = new THREE.Group();
  pivot.name = 'roomDoorLeaf';
  pivot.position.set(hingeX, sillY + 0.018, wallZ);
  group.add(pivot);

  const panel = new THREE.Mesh(new RoundedBoxGeometry(leafW, leafH, leafT, 3, 0.045), leafMat);
  panel.position.set(leafW / 2, leafH / 2, 0);
  panel.castShadow = true;
  panel.receiveShadow = true;
  pivot.add(panel);

  // 门板两侧各两块凹板：正面一块大的 + 下面一块小的，外面同样一套
  const insetProto = (w, h) => new RoundedBoxGeometry(w, h, 0.028, 2, 0.02);
  const insetGeoBig = insetProto(leafW * 0.66, leafH * 0.34);
  const insetGeoSmall = insetProto(leafW * 0.66, leafH * 0.16);
  for (const s of [-1, 1]) {
    const big = new THREE.Mesh(insetGeoBig, insetMat);
    big.position.set(leafW / 2, leafH * 0.66, s * (leafT / 2 + 0.002));
    pivot.add(big);
    const small = new THREE.Mesh(insetGeoSmall, insetMat);
    small.position.set(leafW / 2, leafH * 0.26, s * (leafT / 2 + 0.002));
    pivot.add(small);
    // 凹板外面一圈细边框
    const ring = new THREE.Mesh(new RoundedBoxGeometry(leafW * 0.73, leafH * 0.40, 0.02, 2, 0.02), leafEdgeMat);
    ring.position.set(leafW / 2, leafH * 0.66, s * (leafT / 2 - 0.004));
    pivot.add(ring);
  }

  // 小圆窗：门上方一圈会透光的暖光 —— 站在门外看是一块亮窗，
  // 站在屋里看是门上一块发光的圆玻璃。
  const portR = Math.min(0.42, leafW * 0.17);
  const portY = leafH * 0.86;
  const portFrame = new THREE.Mesh(new THREE.TorusGeometry(portR + 0.045, 0.045, 8, 28), frameEdgeMat);
  portFrame.position.set(leafW / 2, portY, 0);
  pivot.add(portFrame);
  const portGlass = new THREE.Mesh(new THREE.CircleGeometry(portR + 0.02, 28), glowMat);
  portGlass.position.set(leafW / 2, portY, out * 0.005);
  pivot.add(portGlass);
  // 玻璃上的十字窗棂
  for (const [w, h] of [[portR * 2, 0.035], [0.035, portR * 2]]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), frameEdgeMat);
    bar.position.set(leafW / 2, portY, out * 0.02);
    pivot.add(bar);
  }

  // 把手（屋里一面）+ 门外的门牌
  const knobY = leafH * 0.42;
  const knobBase = new THREE.Mesh(new RoundedBoxGeometry(0.20, 0.34, 0.05, 2, 0.03), knobDarkMat);
  knobBase.position.set(leafW - 0.22, knobY, inZ(0.11));
  pivot.add(knobBase);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 14), knobMat);
  knob.position.set(leafW - 0.22, knobY, inZ(0.24));
  knob.castShadow = true;
  pivot.add(knob);
  const knobOut = new THREE.Mesh(new THREE.SphereGeometry(0.12, 18, 12), knobMat);
  knobOut.position.set(leafW - 0.22, knobY, out * 0.12);
  pivot.add(knobOut);

  // 门外那面的挂牌：中文在上、较小的英文在下，保持奶油粉色系的手作感。
  // 奶油蕾丝外托 + 粉色底托 + 名牌，四边一圈珍珠、四角金珍珠与爱心，
  // 顶上大蝴蝶结、底部两角小蝴蝶结（m48249：再放大并加装饰）。
  const plaqueX = leafW * 0.5;
  const plaqueY = leafH * 0.59;
  const plaqueW = 1.86;
  const plaqueH = 1.16;
  // 门外光线偏均匀，给圆边保留上亮下暗的烘焙明暗，不影响门框共用材质。
  const plaqueLayer = (name, w, h, back, front, color) => {
    const depth = front - back;
    const geo = new RoundedBoxGeometry(w, h, depth, 5, depth * 0.48);
    const normal = geo.attributes.normal;
    const tint = [];
    for (let i = 0; i < normal.count; i++) {
      const light = 0.78 + 0.22 * normal.getZ(i) + 0.45 * normal.getY(i) - 0.21 * normal.getX(i);
      tint.push(light, light, light);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    const mat = lit(color, 0.44);
    mat.vertexColors = true;
    const layer = new THREE.Mesh(geo, mat);
    layer.name = name;
    layer.position.set(plaqueX, plaqueY, out * (back + depth / 2));
    layer.castShadow = layer.receiveShadow = true;
    pivot.add(layer);
  };
  const base = leafT / 2;
  const rim = base + 0.145;
  const face = rim + 0.073;
  plaqueLayer('doorPlaqueLace', plaqueW + 0.44, plaqueH + 0.44, base - 0.008, base + 0.078, C.frame);
  plaqueLayer('doorPlaqueBack', plaqueW + 0.24, plaqueH + 0.24, base + 0.05, rim, C.heart);
  plaqueLayer('doorPlaqueFace', plaqueW, plaqueH, rim - 0.04, face, C.frame);
  // 一圈小珍珠（沿粉色底托边缘）+ 四角大金珍珠，合并成 1 个 mesh
  const pearlParts = [];
  const pearlGeo = new THREE.SphereGeometry(0.042, 8, 6);
  const ringRX = plaqueW / 2 + 0.12;
  const ringRY = plaqueH / 2 + 0.12;
  const ringEdge = plaqueW / 2 + 0.03;
  const ringEdgeY = plaqueH / 2 + 0.03;
  const nTop = Math.max(4, Math.floor(plaqueW / 0.21));
  for (let i = 0; i < nTop; i++) {
    const x = -ringEdge + ((i + 0.5) / nTop) * ringEdge * 2;
    for (const sy of [-1, 1]) {
      const g = pearlGeo.clone();
      g.translate(plaqueX + x, plaqueY + sy * ringEdgeY, out * (rim + 0.021));
      pearlParts.push(g);
    }
  }
  const nSide = Math.max(4, Math.floor(plaqueH / 0.21));
  for (let i = 0; i < nSide; i++) {
    const y = -ringEdgeY + ((i + 0.5) / nSide) * ringEdgeY * 2;
    for (const sx of [-1, 1]) {
      const g = pearlGeo.clone();
      g.translate(plaqueX + sx * ringEdge, plaqueY + y, out * (rim + 0.021));
      pearlParts.push(g);
    }
  }
  const cornerPearlGeo = new THREE.SphereGeometry(0.072, 9, 7);
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const g = cornerPearlGeo.clone();
      g.translate(plaqueX + sx * (plaqueW / 2 - 0.02), plaqueY + sy * (plaqueH / 2 - 0.02), out * (face + 0.006));
      pearlParts.push(g);
    }
  }
  const pearlMerged = mergeGeometries(pearlParts, false);
  for (const g of pearlParts) g.dispose();
  pearlGeo.dispose();
  cornerPearlGeo.dispose();
  if (pearlMerged) {
    const pearlMesh = new THREE.Mesh(pearlMerged, knobMat);
    pearlMesh.name = 'doorPlaquePearls';
    pivot.add(pearlMesh);
  }
  // 牌面四角的小粉爱心
  const heartShape = new THREE.Shape();
  heartShape.moveTo(0, -0.062);
  heartShape.bezierCurveTo(-0.092, -0.008, -0.088, 0.072, -0.034, 0.056);
  heartShape.bezierCurveTo(-0.012, 0.049, 0, 0.032, 0, 0.020);
  heartShape.bezierCurveTo(0, 0.032, 0.012, 0.049, 0.034, 0.056);
  heartShape.bezierCurveTo(0.088, 0.072, 0.092, -0.008, 0, -0.062);
  const heartGeo = new THREE.ExtrudeGeometry(heartShape, {
    depth: 0.034, bevelEnabled: true, bevelSize: 0.009, bevelThickness: 0.011, bevelSegments: 2, curveSegments: 10,
  });
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const h = new THREE.Mesh(heartGeo, heartMat);
      h.position.set(plaqueX + sx * (plaqueW / 2 - 0.17), plaqueY + sy * (plaqueH / 2 - 0.17), out * (face + 0.004));
      h.castShadow = true;
      h.scale.setScalar(0.95);
      pivot.add(h);
    }
  }
  // 蝴蝶结（顶部大蝴蝶结 + 底部两角小蝴蝶结共用同一套缎带几何）
  const loop = new THREE.Shape();
  loop.moveTo(0.016, 0);
  loop.bezierCurveTo(0.060, 0.071, 0.172, 0.097, 0.177, 0.038);
  loop.bezierCurveTo(0.183, -0.018, 0.088, -0.059, 0.016, -0.008);
  loop.closePath();
  const opening = new THREE.Path();
  opening.moveTo(0.050, 0.008);
  opening.bezierCurveTo(0.085, 0.036, 0.146, 0.060, 0.147, 0.030);
  opening.bezierCurveTo(0.146, 0.005, 0.090, -0.018, 0.050, 0.008);
  opening.closePath();
  loop.holes.push(opening);
  const loopGeo = new THREE.ExtrudeGeometry(loop, { depth: 0.018, bevelEnabled: true, bevelSize: 0.007, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 12 });
  const tail = new THREE.Shape();
  tail.moveTo(0.015, -0.006); tail.quadraticCurveTo(0.05, -0.02, 0.070, -0.112);
  tail.lineTo(0.043, -0.093); tail.lineTo(0.018, -0.121);
  tail.quadraticCurveTo(0.021, -0.048, -0.010, -0.018); tail.closePath();
  const tailGeo = new THREE.ExtrudeGeometry(tail, { depth: 0.010, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.005, bevelSegments: 2, curveSegments: 10 });
  const knotGeo = new RoundedBoxGeometry(0.049, 0.061, 0.030, 2, 0.014);
  const makePlaqueBow = (name, scale) => {
    const g = new THREE.Group();
    g.name = name;
    g.scale.setScalar(scale);
    const loopR = new THREE.Mesh(loopGeo, heartMat);
    loopR.position.z = 0.006;
    g.add(loopR);
    const loopL = new THREE.Mesh(loopGeo, heartMat);
    loopL.rotation.y = Math.PI;
    loopL.position.z = 0.024;
    g.add(loopL);
    const tailR = new THREE.Mesh(tailGeo, heartMat);
    tailR.position.z = 0.006;
    g.add(tailR);
    const tailL = new THREE.Mesh(tailGeo, heartMat);
    tailL.rotation.y = Math.PI;
    tailL.position.z = 0.018;
    g.add(tailL);
    const knot = new THREE.Mesh(knotGeo, heartMat);
    knot.position.z = 0.020;
    g.add(knot);
    for (const part of g.children) part.castShadow = true;
    return g;
  };
  const bowY = plaqueY + plaqueH / 2 + 0.24;
  const bowGroup = makePlaqueBow('doorPlaqueBow', 1.55);
  bowGroup.position.set(plaqueX, bowY, out * (rim + 0.018));
  pivot.add(bowGroup);
  for (const sx of [-1, 1]) {
    const smallBow = makePlaqueBow(sx < 0 ? 'doorPlaqueBowBL' : 'doorPlaqueBowBR', 0.62);
    smallBow.position.set(plaqueX + sx * (plaqueW / 2 + 0.02), plaqueY - plaqueH / 2 - 0.02, out * (face + 0.074));
    smallBow.rotation.z = sx * 0.32;
    pivot.add(smallBow);
  }

  // 铭牌用透明画布贴图。字体就绪前先不显示文字（透明面片），
  // 等项目的 CJK 字体加载完再画：以前先用系统黑体画、随后重绘，
  // 加载完成一瞬间会闪一下黑体（m50094）。
  const plaqueCanvas = document.createElement('canvas');
  plaqueCanvas.width = 768;
  plaqueCanvas.height = 480;
  const plaqueCtx = plaqueCanvas.getContext('2d');
  const plaqueFontSpec = PLAQUE_FONT_SPEC;
  const plaqueFontSpecEn = PLAQUE_FONT_SPEC_EN;
  let plaqueDrawn = false;
  const drawPlaqueLabel = () => {
    plaqueCtx.clearRect(0, 0, plaqueCanvas.width, plaqueCanvas.height);
    plaqueCtx.textAlign = 'center';
    plaqueCtx.textBaseline = 'middle';
    // 按字重分别画接触阴影、凸字侧壁和迎光边，避免英文小字糊成一片。
    const emboss = (text, font, y, depth) => {
      const x = plaqueCanvas.width / 2;
      plaqueCtx.save();
      plaqueCtx.font = font;
      plaqueCtx.fillStyle = '#58323e';
      plaqueCtx.shadowColor = 'rgba(81, 37, 49, 0.55)';
      plaqueCtx.shadowBlur = depth;
      plaqueCtx.shadowOffsetY = depth * 0.55;
      plaqueCtx.fillText(text, x + depth * 0.32, y + depth);
      plaqueCtx.shadowColor = 'transparent';
      for (let i = depth; i > 0; i--) plaqueCtx.fillText(text, x + i * 0.32, y + i);
      plaqueCtx.fillStyle = '#f4b6bb';
      plaqueCtx.fillText(text, x - depth * 0.14, y - depth * 0.32);
      plaqueCtx.fillStyle = '#875968';
      plaqueCtx.fillText(text, x, y);
      plaqueCtx.restore();
    };
    emboss('果冻工坊', plaqueFontSpec, 165, 9);
    emboss("RIN'S PUDDING LAB", plaqueFontSpecEn, 351, 3);
    plaqueDrawn = true;
  };
  const plaqueTexture = new THREE.CanvasTexture(plaqueCanvas);
  plaqueTexture.colorSpace = THREE.SRGBColorSpace;
  textures.push(plaqueTexture);
  const plaqueTextMat = new THREE.MeshBasicNodeMaterial({
    map: plaqueTexture,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  materials.push(plaqueTextMat);
  const plaqueText = new THREE.Mesh(new THREE.PlaneGeometry(plaqueW - 0.26, plaqueH - 0.20), plaqueTextMat);
  plaqueText.position.set(plaqueX, plaqueY, out * (face + 0.006));
  // 字体就绪前隐藏文字面片，就绪后再显示，避免闪现系统字体。
  plaqueText.visible = false;
  pivot.add(plaqueText);
  const paintPlaqueWhenReady = async () => {
    try { await plaqueFontsReady; } catch {}
    if (!plaqueDrawn) {
      drawPlaqueLabel();
      plaqueTexture.needsUpdate = true;
    }
    plaqueText.visible = true;
  };
  paintPlaqueWhenReady();
  // 兜底：若字体 5 秒内一直没拿到，也用兜底字体画出来，避免门牌空白。
  setTimeout(() => {
    if (!plaqueDrawn) {
      drawPlaqueLabel();
      plaqueTexture.needsUpdate = true;
      plaqueText.visible = true;
    }
  }, 5000);

  // 合页：门轴那侧两小块，让门「挂在框上」这件事看得见
  for (const y of [leafH * 0.22, leafH * 0.78]) {
    const hinge = new THREE.Mesh(new RoundedBoxGeometry(0.10, 0.26, 0.05, 2, 0.015), knobDarkMat);
    hinge.position.set(0.03, y, inZ(0.10));
    pivot.add(hinge);
  }

  // ---------- 开关状态 ----------
  const state = {
    /** 目标开度 0..1（1 = 全开，会略微过冲） */
    target: 0,
    /** 当前开度（弹簧解出来，可能大于 1） */
    open: 0,
    vel: 0,
    /** 用户「手动」开的标记：开场镜头结束后门是关着的 */
    manual: false,
  };

  const applyOpen = () => {
    // 开度 1 → 转到 DOOR.openAngle；过冲时角度按比例超出一点。
    // 正角使门扇从左侧合页朝局部 -z（屋里）打开：房门和日常一样向内开。
    pivot.rotation.y = THREE.MathUtils.clamp(state.open, -0.05, 1.12) * DOOR.openAngle;
  };
  applyOpen();

  return {
    group,
    pivot,
    materials,
    textures,
    /** 门洞里外通用的世界坐标（开场镜头 / 院子几何都读它，避免各写一份数字） */
    doorway: {
      x: DOOR_FRAME.origin.x,
      z: DOOR_FRAME.origin.z,
      halfWidth: halfW,
      sillY: DOOR.sillY,
      topY: ROOM.floorY + DOOR.height,
      frame: DOOR_FRAME,
      localToWorld: doorLocalToWorld,
    },
    get open() { return state.open; },
    get target() { return state.target; },
    get isOpen() { return state.open > 0.5; },
    /** 门牌文字是否已经画上（main.js 用它把关加载遮罩，保证首次进门就有字） */
    get plaqueDrawn() { return plaqueDrawn; },
    /** 开关门（true = 打开）。立刻改目标，动画在 update 里解 */
    setOpen(on, { immediate = false } = {}) {
      const t = on ? 1 : 0;
      if (immediate) {
        state.target = t;
        state.open = t;
        state.vel = 0;
        applyOpen();
        return;
      }
      if (state.target !== t) state.vel += (t > state.target ? 1 : -1) * 0.6;
      state.target = t;
    },
    /**
     * 每帧解一次弹簧
     * @param {number} dt 秒
     */
    update(dt) {
      if (!(dt > 0)) return;
      // 大步长拆小，弹簧在 60fps / 30fps 下手感才一致
      let left = Math.min(dt, 0.1);
      while (left > 1e-5) {
        const step = Math.min(left, 1 / 120);
        const k = OPEN_OMEGA * OPEN_OMEGA;
        const c = 2 * OPEN_ZETA * OPEN_OMEGA;
        const accel = (state.target - state.open) * k - state.vel * c;
        state.vel += accel * step;
        state.open += state.vel * step;
        left -= step;
      }
      if (Math.abs(state.open - state.target) < 0.0015 && Math.abs(state.vel) < 0.02) {
        state.open = state.target;
        state.vel = 0;
      }
      applyOpen();
    },
    dispose() {
      group.traverse((c) => { if (c.geometry) c.geometry.dispose(); });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
