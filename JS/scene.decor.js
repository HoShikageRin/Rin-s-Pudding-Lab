/**
 * 房间装饰：摆在地板上的甜点小家具
 *
 *   · 只为「让房间不那么空」存在，风格跟果冻 / 盘子同一套奶油糖果色
 *   · 落地的小家具同时是一个「实心球障碍」交给软体求解器：
 *     果冻被推 / 拖到家具边上会真的被挡住，挤上去会压出凹陷（多出来的体积
 *     会从另一侧鼓出来），而不是穿模 —— 这是用户要的「装饰参与软体碰撞」
 *   · 障碍球是静态的（家具不会被压扁），所以不用每帧回写
 *   · 墙上的小架子只做视觉（太高，果冻够不到），不生成障碍
 *
 * 世界坐标与场景统一（1 单位 = 1），全部挂在房间 group 下：
 * 用户关掉「显示房间」时，装饰跟着房间一起消失。
 */

import * as THREE from 'three';
import { ROOM } from './scene.room.config.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FLOOR = ROOM.floorY;

/** Rounded rims keep furniture and sweets soft even when seen close up. */
function roundedCylinder(top, bottom, height, segments = 32) {
  const rim = Math.min(0.055, height * 0.24, top * 0.22, bottom * 0.22);
  const profile = [new THREE.Vector2(0, -height / 2)];
  for (let i = 0; i <= 6; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 12;
    profile.push(new THREE.Vector2(bottom - rim + Math.cos(a) * rim, -height / 2 + rim + Math.sin(a) * rim));
  }
  for (let i = 0; i <= 6; i++) {
    const a = i * Math.PI / 12;
    profile.push(new THREE.Vector2(top - rim + Math.cos(a) * rim, height / 2 - rim + Math.sin(a) * rim));
  }
  profile.push(new THREE.Vector2(0, height / 2));
  return new THREE.LatheGeometry(profile, Math.max(32, segments));
}

/** Read actual transformed vertices, rather than rotated local bounding boxes. */
function modelBounds(object) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  object.traverse((child) => {
    const positions = child.geometry?.attributes.position;
    if (!positions) return;
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld);
      box.expandByPoint(vertex);
    }
  });
  return box;
}

/** Support a complete little object, including any tilt, on a shelf's top face. */
function restOn(object, supportY) {
  object.position.y += supportY - modelBounds(object).min.y;
  object.updateWorldMatrix(true, true);
}


/** Fit a tiny applique onto the actual triangles of its curved support. */
function fitDetail(surface, detail, direction = 'front') {
  surface.updateWorldMatrix(true, true);
  const axis = direction === 'top' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const target = detail.position.clone();
  const ray = new THREE.Raycaster(target.clone().addScaledVector(axis, 4), axis.clone().negate());
  const hit = ray.intersectObject(surface, false)[0];
  if (!hit) throw new Error('Decoration detail has no supporting surface');
  const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(surface.matrixWorld));
  detail.position.copy(hit.point).addScaledVector(normal, -0.002);
  detail.quaternion.setFromUnitVectors(axis, normal);
  detail.userData.surfaceFit = { support: surface.uuid, point: hit.point.toArray(), normal: normal.toArray(), inset: 0.002 };
}

/** A plump strawberry with a rounded tip and five soft individual leaves. */
function strawberry() {
  const g = new THREE.Group();
  g.name = 'strawberry';
  const profile = [];
  for (let i = 0; i <= 24; i++) {
    const a = i * Math.PI / 24;
    const t = (1 - Math.cos(a)) / 2;
    profile.push(new THREE.Vector2(0.14 * Math.sin(a) * (0.58 + t * 0.48), -0.13 + t * 0.26));
  }
  const fruit = new THREE.Mesh(new THREE.LatheGeometry(profile, 40), glossy(0xff6f87, 0.33));
  fruit.name = 'strawberryFruit';
  g.add(fruit);
  const green = matte(0x9bd7aa, 0.6);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), green);
    leaf.scale.set(0.034, 0.016, 0.078);
    leaf.position.set(Math.sin(a) * 0.040, 0.109, Math.cos(a) * 0.040);
    leaf.rotation.y = a;
    leaf.rotation.x = 0.15;
    g.add(leaf);
  }
  const stem = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.032, 4, 10), green);
  stem.position.y = 0.145;
  stem.rotation.z = -0.25;
  g.add(stem);
  // Small cream seeds are shallow inlays on the actual fruit, never separate floating beads.
  for (const [x, y] of [[-0.055, 0.025], [0.05, 0.052], [0, -0.032]]) {
    const seed = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), matte(0xffebbc, 0.55));
    seed.scale.set(0.009, 0.016, 0.005);
    seed.position.set(x, y, 0);
    fitDetail(fruit, seed);
    g.add(seed);
  }
  return g;
}

/** 奶油白系基础材质 */
function matte(color, roughness = 0.62) {
  return new THREE.MeshStandardNodeMaterial({ color, roughness, metalness: 0 });
}

/** 亮面糖霜材质（偏果冻感的小装饰用） */
function glossy(color, roughness = 0.3) {
  return new THREE.MeshPhysicalNodeMaterial({
    color,
    roughness,
    metalness: 0,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
    sheen: 0.3,
    sheenColor: new THREE.Color('#fff0f6'),
    sheenRoughness: 0.6,
  });
}

/** 甜甜圈坐垫：地上一圈甜甜圈，撒着彩针 */
function buildDonutCushion(out) {
  const g = new THREE.Group();
  g.name = 'decorDonut';
  // 面团：扁平的圆环
  const dough = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.46, 32, 64),
    matte(0xedcf9f, 0.78),
  );
  dough.rotation.x = -Math.PI / 2;
  dough.scale.z = 0.72;
  dough.position.y = 0.33;
  dough.castShadow = true;
  dough.receiveShadow = true;
  g.add(dough);
  // 粉色糖霜：套在外面、稍微抬高一点点，边缘有「滴下来」的厚度
  const icing = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.34, 32, 64),
    glossy(0xffa9c4, 0.34),
  );
  icing.rotation.x = -Math.PI / 2;
  icing.scale.z = 0.62;
  icing.position.y = 0.56;
  icing.castShadow = true;
  icing.receiveShadow = true;
  g.add(icing);
  // 彩针：随机撒在糖霜上，颜色从糖果色里取
  const sprinkleCols = [0xfff3a8, 0xa8e6ff, 0xc9b6ff, 0x9fe8c6, 0xffb6a1];
  const sprinkleGeo = new THREE.CapsuleGeometry(0.022, 0.07, 4, 8);
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 1.15 + (Math.random() - 0.5) * 0.52;
    const s = new THREE.Mesh(sprinkleGeo, matte(sprinkleCols[i % sprinkleCols.length], 0.5));
    const topY = 0.56 + Math.sqrt(0.34 ** 2 - (r - 1.15) ** 2) * 0.62;
    s.position.set(Math.cos(a) * r, topY + 0.014, Math.sin(a) * r);
    s.rotation.set(Math.PI / 2, 0, a + i * 1.7);
    s.castShadow = true;
    g.add(s);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 0.55, 0), radius: 0.95 };
}

/** 棉花糖蘑菇凳：奶油蘑菇柄 + 粉红蘑菇伞 + 白点 */
function buildMushroomStool(out) {
  const g = new THREE.Group();
  g.name = 'decorMushroom';
  const stem = new THREE.Mesh(
    roundedCylinder(0.40, 0.52, 0.95, 20),
    matte(0xfff3e2, 0.7),
  );
  stem.position.y = 0.48;
  stem.castShadow = true;
  stem.receiveShadow = true;
  g.add(stem);
  // A closed, rolled underside replaces the formerly open cropped sphere.
  const capProfile = [new THREE.Vector2(0, 0.68), new THREE.Vector2(0.35, 0.66), new THREE.Vector2(0.80, 0.64), new THREE.Vector2(1.0, 0.67), new THREE.Vector2(1.05, 0.75)];
  for (let i = 0; i <= 20; i++) {
    const a = Math.PI / 2 * (1 - i / 20);
    capProfile.push(new THREE.Vector2(1.05 * Math.sin(a), 0.80 + 0.70 * Math.cos(a)));
  }
  const cap = new THREE.Mesh(new THREE.LatheGeometry(capProfile, 64), glossy(0xff9bb8, 0.42));
  cap.name = 'mushroomCap';
  cap.position.y = 0;
  cap.castShadow = true;
  cap.receiveShadow = true;
  g.add(cap);
  // 伞上的白点
  const dotGeo = new THREE.SphereGeometry(0.16, 24, 16);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const dot = new THREE.Mesh(dotGeo, matte(0xfff6f9, 0.5));
    const rr = 0.62 + (i % 2) * 0.16;
    dot.position.set(Math.cos(a) * rr, 0.92 + Math.sqrt(1.05 ** 2 - rr ** 2) * 0.66, Math.sin(a) * rr);
    dot.scale.set(1, 0.22, 1);
    fitDetail(cap, dot, 'top');
    dot.castShadow = true;
    g.add(dot);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 1.05, 0), radius: 1.05 };
}

/** Rounded open candy pot; its lid and contents have independent supports. */
function buildCandyJar(out) {
  const g = new THREE.Group();
  g.name = 'decorCandyJar';
  // A continuous closed cross-section gives the opening a real inner wall.
  const profile = [
    [0, 0.045], [0.40, 0.045], [0.48, 0.05], [0.53, 0.08],
    [0.555, 0.13], [0.56, 0.23], [0.552, 0.70], [0.535, 0.88],
    [0.525, 0.96], [0.515, 0.985], [0.495, 0.995], [0.477, 0.985],
    [0.468, 0.96], [0.475, 0.87], [0.49, 0.68], [0.495, 0.23],
    [0.48, 0.15], [0.43, 0.12], [0, 0.12],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const curve = new THREE.SplineCurve(profile);
  const body = new THREE.Mesh(new THREE.LatheGeometry(curve.getPoints(160), 48),
    new THREE.MeshPhysicalNodeMaterial({ color: 0xfff1e5, roughness: 0.3,
      metalness: 0, clearcoat: 0.65, clearcoatRoughness: 0.22 }));
  body.name = 'candyJarBody';
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  const foot = new THREE.Mesh(roundedCylinder(0.47, 0.47, 0.065, 48), glossy(0xffcfdd, 0.36));
  foot.name = 'candyJarFoot';
  foot.position.y = 0.0325;
  g.add(foot);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.495, 0.019, 12, 48), glossy(0xffc4d6, 0.32));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.984;
  g.add(rim);

  const colors = [0xffb7ce, 0xffdf9c, 0xb5dfbd, 0xb4d9ef, 0xd7c5ed, 0xffccac];
  const radius = 0.14;
  const spacing = 0.283;
  const candyGeo = new THREE.SphereGeometry(radius, 24, 18);
  const centers = [[0, 0.93, 0]];
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    centers.push([Math.cos(a) * spacing, 0.93, Math.sin(a) * spacing]);
  }
  // Each upper sweet rests on a triangular pocket of three lower sweets.
  const upperR = spacing / Math.sqrt(3);
  const upperY = 0.93 + Math.sqrt((radius * 2) ** 2 - upperR ** 2);
  for (const i of [0, 2, 4]) {
    const a = (i + 0.5) * Math.PI / 3;
    centers.push([Math.cos(a) * upperR, upperY, Math.sin(a) * upperR]);
  }
  centers.forEach(([x, y, z], i) => {
    const candy = new THREE.Mesh(candyGeo, glossy(colors[i % colors.length], 0.4));
    candy.name = 'jarCandy' + i;
    candy.position.set(x, y, z);
    candy.castShadow = candy.receiveShadow = true;
    g.add(candy);
  });

  // The lid lies flat beside the pot, so it cannot lift the pot during restOn().
  const lid = new THREE.Group();
  lid.name = 'candyJarLid';
  const disc = new THREE.Mesh(roundedCylinder(0.49, 0.49, 0.085, 48), glossy(0xffc7d9, 0.34));
  disc.position.y = 0.0425;
  lid.add(disc);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), glossy(0xffd5e2, 0.34));
  dome.scale.set(0.47, 0.095, 0.47);
  dome.position.y = 0.078;
  lid.add(dome);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), glossy(0xffadca, 0.34));
  knob.scale.set(0.09, 0.07, 0.09);
  knob.position.y = 0.22;
  lid.add(knob);
  restOn(lid, 0);
  lid.position.set(1.10, lid.position.y, 0.12);
  g.add(lid);

  // A tiny face stays on the ceramic surface; no sweet protrudes through it.
  for (const x of [-0.09, 0.09]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), matte(0x79535b, 0.65));
    eye.scale.set(0.017, 0.022, 0.009);
    eye.position.set(x, 0.54, 0);
    fitDetail(body, eye);
    g.add(eye);
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), matte(0xf3b1bd, 0.7));
    cheek.scale.set(0.045, 0.024, 0.006);
    cheek.position.set(x * 1.65, 0.47, 0);
    fitDetail(body, cheek);
    g.add(cheek);
  }
  out.push(g);
  return { parts: [
    { center: new THREE.Vector3(0, 0.40, 0), radius: 0.56 },
    { center: new THREE.Vector3(0, 0.87, 0), radius: 0.48 },
    { center: new THREE.Vector3(1.1, 0.08, 0.12), radius: 0.40 },
  ] };
}

/** 薄荷盆栽：奶油花盆 + 一团圆滚滚的叶子 */
function buildMintPlant(out) {
  const g = new THREE.Group();
  g.name = 'decorPlant';
  const pot = new THREE.Mesh(
    roundedCylinder(0.44, 0.55, 0.85, 22),
    matte(0xffd8c9, 0.6),
  );
  pot.position.y = 0.42;
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);
  const soil = new THREE.Mesh(
    roundedCylinder(0.42, 0.42, 0.06, 22),
    matte(0xb98f6f, 0.85),
  );
  soil.position.y = 0.85;
  g.add(soil);
  const leafMat = new THREE.MeshStandardNodeMaterial({ color: 0x8fd6a6, roughness: 0.55, metalness: 0, flatShading: false });
  const leafGeo = new THREE.SphereGeometry(0.34, 24, 16);
  const spots = [
    [0, 1.18, 0, 1.25], [0.34, 1.05, 0.12, 1], [-0.30, 1.08, 0.16, 1.05],
    [0.10, 1.02, -0.33, 0.95], [-0.14, 1.32, -0.08, 0.9], [0.28, 1.30, -0.16, 0.8],
  ];
  for (const [x, y, z, s] of spots) {
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(x, y, z);
    leaf.scale.setScalar(s);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    g.add(leaf);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 1.08, 0), radius: 0.9 };
}

/** 草莓蛋糕小圆桌：奶油小桌 + 一块草莓蛋糕 */
function buildCakeTable(out) {
  const g = new THREE.Group();
  g.name = 'decorCakeTable';
  const tableMat = matte(0xffe4ec, 0.5);
  const pedestal = new THREE.Mesh(
    roundedCylinder(0.15, 0.24, 0.95, 16),
    tableMat,
  );
  pedestal.position.y = 0.47;
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  g.add(pedestal);
  const top = new THREE.Mesh(
    roundedCylinder(0.78, 0.78, 0.10, 28),
    tableMat,
  );
  top.position.y = 1.0;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);
  // 蛋糕：奶油层 + 顶部糖霜 + 一颗草莓
  const cake = new THREE.Mesh(
    roundedCylinder(0.48, 0.50, 0.40, 26),
    glossy(0xfff1e0, 0.45),
  );
  cake.position.y = 1.25;
  cake.castShadow = true;
  g.add(cake);
  const frosting = new THREE.Mesh(
    roundedCylinder(0.52, 0.52, 0.10, 26),
    glossy(0xffb8cd, 0.3),
  );
  frosting.position.y = 1.49;
  frosting.castShadow = true;
  g.add(frosting);
  const berry = strawberry();
  restOn(berry, modelBounds(frosting).max.y - 0.018);
  g.add(berry);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.95, 0), radius: 1.05 };
}

/** 马卡龙塔：三颗马卡龙叠在一起 */
function buildMacaronTower(out) {
  const g = new THREE.Group();
  g.name = 'decorMacaronTower';
  const cols = [
    [0xffc2d8, 0xfff1f6],
    [0xc7ecd8, 0xf2fff7],
    [0xffeaa8, 0xfffdf2],
  ];
  const shellGeo = roundedCylinder(0.44, 0.44, 0.14, 26);
  const fillGeo = roundedCylinder(0.40, 0.40, 0.09, 26);
  let y = 0.09;
  for (let i = 0; i < 3; i++) {
    const shellA = new THREE.Mesh(shellGeo, matte(cols[i][0], 0.45));
    shellA.position.set(0, y, 0);
    shellA.rotation.y = i * 0.6;
    shellA.castShadow = true;
    g.add(shellA);
    const fill = new THREE.Mesh(fillGeo, matte(cols[i][1], 0.6));
    fill.position.set(0, y + 0.10, 0);
    fill.rotation.y = i * 0.6;
    g.add(fill);
    const shellB = new THREE.Mesh(shellGeo, matte(cols[i][0], 0.45));
    shellB.position.set(0, y + 0.19, 0);
    shellB.rotation.y = i * 0.6;
    shellB.castShadow = true;
    g.add(shellB);
    y += 0.30;
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 0.45, 0), radius: 0.55 };
}

/** A seated, sewn bunny: broad head, pear-shaped tummy and paws tucked into its sides. */
function buildPlushBunny(out) {
  const g = new THREE.Group();
  g.name = 'decorBunny';
  const fur = matte(0xfff0e9, 0.88);
  const pink = matte(0xeeb1bb, 0.88);
  const cream = matte(0xfffaf1, 0.88);
  const thread = matte(0x654c50, 0.88);
  const ribbon = matte(0xd98ba6, 0.72);
  const sphere = new THREE.SphereGeometry(1, 32, 24);
  const puff = (name, material, position, scale, parent = g) => {
    const mesh = new THREE.Mesh(sphere, material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  };
  // Taper the shoulders while keeping a broad, softly flattened seated bottom.
  const bodyGeometry = sphere.clone();
  const positions = bodyGeometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    positions.setXYZ(i, positions.getX(i) * 0.51 * (1 - 0.22 * y),
      y * 0.55, positions.getZ(i) * 0.43 * (1 - 0.12 * y));
  }
  bodyGeometry.computeVertexNormals();
  const body = new THREE.Mesh(bodyGeometry, fur);
  body.name = 'bunnyPearBody';
  body.position.set(0, 0.56, -0.035);
  g.add(body);
  const head = puff('bunnyHead', fur, [0, 1.24, 0.055], [0.58, 0.51, 0.45]);

  // Project each applique vertex onto its own support: no floating pink disks.
  const applique = (name, surface, x, y, rx, ry, material, parent = g) => {
    surface.updateWorldMatrix(true, false);
    const geometry = new THREE.RingGeometry(0, 1, 40, 8);
    const points = geometry.attributes.position;
    const ray = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const inverseParent = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    const down = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < points.count; i++) {
      const px = points.getX(i), py = points.getY(i);
      origin.set(x + px * rx, y + py * ry, 3).applyMatrix4(parent.matrixWorld);
      ray.set(origin, down.clone().transformDirection(parent.matrixWorld));
      const hit = ray.intersectObject(surface, false)[0];
      if (!hit) throw new Error(`Bunny applique has no support: ${name}`);
      const point = hit.point.clone().applyMatrix4(inverseParent);
      point.z += 0.003 + 0.004 * (1 - Math.min(1, px * px + py * py));
      points.setXYZ(i, point.x, point.y, point.z);
    }
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  applique('bunnyBellyPatch', body, 0, 0.49, 0.29, 0.33, cream);
  for (const s of [-1, 1]) {
    const foot = puff('bunnyFoot', fur, [s * 0.285, 0.135, 0.30], [0.235, 0.135, 0.31]);
    foot.rotation.y = s * 0.13;
    // Arms overlap both shoulders and tummy; the ends turn inward in a little hug.
    const arm = puff('bunnyHuggingPaw', fur, [s * 0.445, 0.66, 0.22], [0.185, 0.30, 0.19]);
    arm.rotation.z = -s * 0.42;
    applique('bunnyCheek', head, s * 0.32, 1.13, 0.10, 0.053, pink);
    const eye = puff('bunnyEmbroideredEye', thread, [s * 0.175, 1.30, 0], [0.028, 0.038, 0.012]);
    fitDetail(head, eye);
    // Ellipsoid ears have padded rounded ends, wide roots buried in the head.
    const earGroup = new THREE.Group();
    earGroup.name = 'bunnyEar';
    earGroup.position.set(s * 0.28, 1.59, -0.005);
    earGroup.rotation.set(-0.08, 0, -s * (s < 0 ? 0.22 : 0.16));
    g.add(earGroup);
    const ear = puff('bunnyPaddedEar', fur, [0, 0.30, 0], [0.16, 0.49, 0.13], earGroup);
    earGroup.updateWorldMatrix(true, true);
    applique('bunnyPinkInnerEar', ear, 0, 0.34, 0.087, 0.34, pink, earGroup);
  }
  puff('bunnyTail', fur, [0.39, 0.30, -0.37], [0.18, 0.18, 0.17]);
  const nose = puff('bunnyNose', pink, [0, 1.175, 0], [0.042, 0.028, 0.014]);
  fitDetail(head, nose);
  // Thin curved thread follows the real face, for a small embroidered W mouth.
  const stitch = (name, coordinates, radius, material) => {
    head.updateWorldMatrix(true, false);
    const ray = new THREE.Raycaster();
    const points = coordinates.map(([x, y]) => {
      ray.set(new THREE.Vector3(x, y, 3), new THREE.Vector3(0, 0, -1));
      const hit = ray.intersectObject(head, false)[0];
      if (!hit) throw new Error('Bunny embroidery has no supporting face');
      return hit.point.clone().add(new THREE.Vector3(0, 0, 0.005));
    });
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, radius, 6, false), material);
    mesh.name = name;
    g.add(mesh);
  };
  stitch('bunnyMouthStem', [[0, 1.16], [0, 1.13]], 0.006, thread);
  for (const s of [-1, 1]) {
    stitch('bunnySmile', [[0, 1.13], [s * 0.025, 1.108], [s * 0.052, 1.115], [s * 0.065, 1.133]], 0.006, thread);
  }

  // A tiny padded fabric bow, with visible loop openings and two soft tails.
  const bow = new THREE.Group();
  bow.name = 'bunnyNeckBow';
  bow.position.set(0, 0.91, 0.395);
  g.add(bow);
  for (const s of [-1, 1]) {
    const loopPoints = [[0.015, 0], [0.10, 0.065], [0.17, 0.045], [0.16, -0.025], [0.08, -0.035], [0.015, 0]]
      .map(([x, y]) => new THREE.Vector3(s * x, y, Math.sin(x * 12) * 0.018));
    const loop = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loopPoints), 24, 0.028, 8, false), ribbon);
    loop.name = 'bunnyBowLoop';
    bow.add(loop);
    const tail = puff('bunnyBowTail', ribbon, [s * 0.068, -0.09, -0.005], [0.036, 0.095, 0.017], bow);
    tail.rotation.z = s * 0.32;
  }
  puff('bunnyBowKnot', ribbon, [0, 0, 0.02], [0.044, 0.042, 0.032], bow);
  out.push(g);
  // Overlapping small spheres follow the stuffed parts, avoiding the empty halo
  // that one large sphere would create around the narrow neck and long ears.
  const parts = [
    [0, 0.45, -0.035, 0.42], [0, 0.76, -0.035, 0.34],
    [-0.13, 1.24, 0.055, 0.43], [0.13, 1.24, 0.055, 0.43],
    [-0.445, 0.66, 0.22, 0.18], [0.445, 0.66, 0.22, 0.18],
    [-0.285, 0.135, 0.19, 0.135], [-0.285, 0.135, 0.41, 0.135],
    [0.285, 0.135, 0.19, 0.135], [0.285, 0.135, 0.41, 0.135],
    [0.39, 0.30, -0.37, 0.16],
  ].map(([x, y, z, radius]) => ({ center: new THREE.Vector3(x, y, z), radius }));
  for (const ear of g.children.filter(child => child.name === 'bunnyEar')) {
    ear.updateWorldMatrix(true, false);
    for (const y of [0.14, 0.43]) {
      parts.push({ center: ear.localToWorld(new THREE.Vector3(0, y, 0)), radius: 0.12 });
    }
  }
  return { parts };
}

/** 牛奶瓶：奶油白瓶身 + 粉色瓶盖 */
function buildMilkBottle(out) {
  const g = new THREE.Group();
  g.name = 'decorMilkBottle';
  const body = new THREE.Mesh(
    roundedCylinder(0.26, 0.28, 0.62, 20),
    // Milk is opaque. It must enter the opaque scene capture so the jelly
    // refracts the whole bottle, rather than only its opaque cap and neck.
    new THREE.MeshPhysicalNodeMaterial({ color: 0xfffaf2, roughness: 0.25, transmission: 0 }),
  );
  body.position.y = 0.31;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  const neck = new THREE.Mesh(roundedCylinder(0.16, 0.24, 0.18, 16), matte(0xfffaf2, 0.3));
  neck.position.y = 0.70;
  neck.castShadow = true;
  g.add(neck);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), glossy(0xffb8cd, 0.3));
  cap.position.y = 0.80;
  cap.scale.y = 0.6;
  cap.castShadow = true;
  g.add(cap);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.42, 0), radius: 0.35 };
}

/** 星星抱枕：扁扁软软的圆角星形抱枕，五个小圆角星尖，贴地摆 */
function buildStarPillow(out) {
  const g = new THREE.Group();
  g.name = 'decorStarPillow';
  const pillow = matte(0xffe58a, 0.78);
  // One continuous soft star surface; no separate tips hovering around a central ball.
  const geometry = new THREE.SphereGeometry(1, 80, 32);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const a = Math.atan2(z, x);
    const radius = 0.59 + 0.13 * Math.cos(5 * (a + Math.PI / 2));
    positions.setXYZ(i, x * radius, positions.getY(i) * 0.16, z * radius);
  }
  geometry.computeVertexNormals();
  const core = new THREE.Mesh(geometry, pillow);
  core.name = 'starPillowBody';
  core.position.y = 0.16;
  g.add(core);
  const seam = [];
  for (let i = 0; i <= 100; i++) {
    const a = i * Math.PI * 2 / 100;
    const r = 0.59 + 0.13 * Math.cos(5 * (a + Math.PI / 2));
    seam.push(new THREE.Vector3(Math.cos(a) * r, 0.16, Math.sin(a) * r));
  }
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam), 120, 0.008, 6, true), matte(0xf3ce69, 0.8)));
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.06, 24, 16), matte(0xffca62, 0.6));
  button.scale.y = 0.28;
  button.position.y = 0.32;
  fitDetail(core, button, 'top');
  g.add(button);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.2, 0), radius: 0.8 };
}

/** 棒棒糖立牌：一块大圆糖插在小底座上 */
function buildLollipopStand(out) {
  const g = new THREE.Group();
  g.name = 'decorLollipop';
  const base = new THREE.Mesh(
    roundedCylinder(0.17, 0.20, 0.08, 18),
    matte(0xfff1e6, 0.5),
  );
  base.position.y = 0.04;
  base.castShadow = true;
  base.receiveShadow = true;
  g.add(base);
  const stick = new THREE.Mesh(
    roundedCylinder(0.045, 0.045, 1.18, 12),
    matte(0xfff8f2, 0.5),
  );
  stick.position.y = 0.61;
  stick.castShadow = true;
  g.add(stick);
  // 糖面朝 +z（默认机位方向），一圈圈同心糖环转出螺旋感
  const discGeo = roundedCylinder(0.48, 0.48, 0.12, 30);
  const disc = new THREE.Mesh(discGeo, glossy(0xff9fc0, 0.3));
  disc.rotation.x = Math.PI / 2;
  disc.position.y = 1.30;
  disc.castShadow = true;
  g.add(disc);
  const rings = [[0.34, 0xfff6fa, 0.075], [0.23, 0xff86b3, 0.076], [0.12, 0xfff6fa, 0.077]];
  for (const [r, c, z] of rings) {
    const ring = new THREE.Mesh(roundedCylinder(r, r, 0.03, 26), glossy(c, 0.25));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 1.30, z);
    g.add(ring);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 0.9, 0), radius: 0.52 };
}

/** 云朵抱枕：一坨软软的白云趴在地上睡觉 */
function buildCloudPillow(out) {
  const g = new THREE.Group();
  g.name = 'decorCloudPillow';
  const cloud = matte(0xfdf7fb, 0.85);
  const main = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 16), cloud);
  main.position.y = 0.21;
  main.scale.set(1, 0.46, 0.78);
  main.castShadow = true;
  main.receiveShadow = true;
  g.add(main);
  for (const [x, z, r] of [[-0.40, 0.04, 0.30], [0.40, 0.02, 0.28], [-0.16, -0.18, 0.26], [0.18, -0.16, 0.22]]) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), cloud);
    puff.position.set(x, r * 0.46, z);
    puff.scale.set(1, 0.44, 0.8);
    puff.castShadow = true;
    g.add(puff);
  }
  // 闭着的眼睛 + 腮红：睡着的云朵
  const sleepCol = matte(0xc9a7b5, 0.4);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 24, 16), sleepCol);
    eye.position.set(s * 0.16, 0.30, 0.303);
    eye.scale.set(1.6, 0.6, 0.5);
    fitDetail(main, eye);
    g.add(eye);
    const blush = new THREE.Mesh(new THREE.SphereGeometry(0.055, 24, 16), matte(0xffc7d6, 0.6));
    blush.position.set(s * 0.28, 0.24, 0.282);
    blush.scale.set(1, 0.5, 0.20);
    fitDetail(main, blush);
    g.add(blush);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 0.28, 0), radius: 0.85 };
}

/** 草莓大福：圆滚滚的雪白麻薯顶着草莓 */
function buildDaifuku(out) {
  const g = new THREE.Group();
  g.name = 'decorDaifuku';
  const mochi = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 24, 16),
    new THREE.MeshPhysicalNodeMaterial({ color: 0xfff7f4, roughness: 0.62, sheen: 0.4, sheenColor: new THREE.Color('#ffd9e4'), sheenRoughness: 0.8 }),
  );
  mochi.position.y = 0.362;
  mochi.scale.set(1, 0.86, 1);
  mochi.castShadow = true;
  mochi.receiveShadow = true;
  g.add(mochi);
  const berry = strawberry();
  berry.rotation.z = -0.12;
  restOn(berry, modelBounds(mochi).max.y - 0.025);
  g.add(berry);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.4, 0), radius: 0.52 };
}

/** 布丁杯：小碟子上一杯焦糖布丁 */
function buildPuddingCup(out) {
  const g = new THREE.Group();
  g.name = 'decorPudding';
  const saucer = new THREE.Mesh(
    roundedCylinder(0.40, 0.44, 0.06, 22),
    matte(0xfff4ea, 0.5),
  );
  saucer.position.y = 0.03;
  saucer.castShadow = true;
  saucer.receiveShadow = true;
  g.add(saucer);
  const cup = new THREE.Mesh(
    roundedCylinder(0.34, 0.29, 0.40, 26),
    new THREE.MeshPhysicalNodeMaterial({ color: 0xfff0c9, roughness: 0.35, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
  );
  cup.position.y = 0.26;
  cup.castShadow = true;
  cup.receiveShadow = true;
  g.add(cup);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.335, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.5),
    glossy(0xc98a4b, 0.22),
  );
  dome.position.y = 0.46;
  dome.scale.y = 0.55;
  dome.castShadow = true;
  g.add(dome);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.28, 0), radius: 0.46 };
}

/** 墙上的糖果架：两层木架 + 小摆件 + 爱心小挂饰，只做视觉，不参与物理 */
function buildWallShelf(out) {
  const g = new THREE.Group();
  g.name = 'decorWallDecor';
  const wood = matte(0xffe0d0, 0.6);
  const woodDark = matte(0xf2c4b0, 0.65);
  const attachments = [];
  const addBoard = (w, x, y) => {
    const board = new THREE.Mesh(new RoundedBoxGeometry(w, 0.10, 0.36, 4, 0.035), wood);
    board.position.set(x, y, 0);
    board.castShadow = true;
    board.receiveShadow = true;
    g.add(board);
    attachments.push(board);
    for (const s of [-0.62, 0.62]) {
      const bracket = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.24, 0.28, 4, 0.03), woodDark);
      bracket.position.set(x + s * (w / 2 - 0.18), y - 0.15, -0.04);
      g.add(bracket);
      attachments.push(bracket);
    }
  };
  // 下层长架 / 上层短架
  addBoard(2.2, -0.35, 0);
  addBoard(1.5, 0.55, 1.05);

  // ---- 下层：三个糖果罐 + 纸杯蛋糕 + 星星饼干 ----
  const jarCols = [0xffb0c7, 0xa9e3c4, 0xffe08a];
  for (let i = 0; i < 3; i++) {
    const jar = new THREE.Mesh(roundedCylinder(0.10, 0.10, 0.26, 12), glossy(jarCols[i], 0.2));
    jar.position.set(-1.05 + i * 0.34, 0.18, 0.02);
    jar.castShadow = true;
    g.add(jar);
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.105, 24, 16), matte(0xfff6f9, 0.4));
    lid.position.set(-1.05 + i * 0.34, 0.32, 0.02);
    lid.scale.y = 0.4;
    g.add(lid);
  }
  const wrapper = new THREE.Mesh(roundedCylinder(0.13, 0.10, 0.16, 14), matte(0xffd0df, 0.5));
  wrapper.position.set(0.36, 0.13, 0.02);
  wrapper.castShadow = true;
  g.add(wrapper);
  const cream = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), glossy(0xfff3e8, 0.4));
  cream.position.set(0.36, 0.28, 0.02);
  cream.scale.y = 0.75;
  cream.castShadow = true;
  g.add(cream);
  const cherry = new THREE.Mesh(new THREE.SphereGeometry(0.05, 24, 16), glossy(0xff5c72, 0.25));
  cherry.position.set(0.36, 0.40, 0.02);
  g.add(cherry);
  const cookieMat = matte(0xf6c46d, 0.55);
  for (let i = 0; i < 3; i++) {
    const cookie = new THREE.Mesh(roundedCylinder(0.12, 0.12, 0.05, 10), cookieMat);
    cookie.position.set(0.59, 0.075 + i * 0.050, 0.02);
    cookie.rotation.y = i * 0.5;
    cookie.castShadow = true;
    g.add(cookie);
  }

  // ---- 上层：两张小相片、一盆小绿植、一只小黄鸭 ----
  const makePhoto = (x, innerColor) => {
    const photoGroup = new THREE.Group();
    const frame = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.50, 0.035, 4, 0.014), matte(0xfffaf6, 0.55));
    frame.position.set(x, 1.34, 0.02);
    frame.rotation.x = -0.10;
    frame.castShadow = true;
    photoGroup.add(frame);
    const photo = new THREE.Mesh(new RoundedBoxGeometry(0.30, 0.32, 0.012, 3, 0.005), matte(innerColor, 0.5));
    photo.position.set(x, 1.36, 0.042);
    photo.rotation.x = -0.10;
    photoGroup.add(photo);
    restOn(photoGroup, 1.10);
    g.add(photoGroup);
  };
  makePhoto(0.30, 0xffd3e2);
  makePhoto(0.74, 0xbde7ff);
  // 小绿植
  const pot = new THREE.Mesh(roundedCylinder(0.10, 0.12, 0.16, 12), matte(0xffd8c9, 0.6));
  pot.position.set(1.06, 1.18, 0.02);
  pot.castShadow = true;
  g.add(pot);
  const plantStem = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.12, 4, 10), matte(0x8fd6a6, 0.55));
  plantStem.position.set(1.06, 1.29, 0.02);
  g.add(plantStem);
  for (const [dx, dy, dz, s] of [[0, 0.24, 0, 1], [-0.07, 0.20, 0.04, 0.8], [0.07, 0.21, -0.03, 0.75]]) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), matte(0x8fd6a6, 0.55));
    leaf.position.set(1.06 + dx, 1.15 + dy, 0.02 + dz);
    leaf.scale.setScalar(s);
    g.add(leaf);
  }
  // 小黄鸭
  const duck = new THREE.Group();
  const duckY = matte(0xffd85e, 0.6);
  const duckBody = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), duckY);
  duckBody.position.set(-0.32, 1.16, 0.05);
  duckBody.scale.set(1, 0.82, 1.15);
  duckBody.castShadow = true;
  duck.add(duckBody);
  const duckHead = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), duckY);
  duckHead.position.set(-0.32, 1.27, 0.14);
  duck.add(duckHead);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.07, 8), matte(0xff9c4a, 0.5));
  beak.position.set(-0.32, 1.26, 0.235);
  beak.rotation.x = Math.PI / 2;
  duck.add(beak);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 24, 16), matte(0x4a3a3f, 0.3));
    eye.position.set(-0.32 + s * 0.035, 1.30, 0.20);
    duck.add(eye);
  }

  duck.position.x = 0.26;
  restOn(duck, 1.10);
  g.add(duck);

  // ---- 爱心小挂饰：一条垂下来的心形挂串 ----
  const heartCols = [0xffb3c7, 0xfff1f6, 0xffd98a, 0xa9e3c4, 0xc9b6ff];
  const addHeart = (x, y, size, color) => {
    const m = matte(color, 0.55);
    const heart = new THREE.Group();
    for (const s of [-1, 1]) {
      const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 24, 16), m);
      lobe.position.set(s * 0.032, 0.028, 0);
      lobe.scale.z = 0.5;
      heart.add(lobe);
    }
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.11, 10), m);
    tip.position.set(0, -0.03, 0);
    tip.rotation.z = Math.PI;
    tip.scale.z = 0.5;
    heart.add(tip);
    heart.position.set(x, y, -0.075);
    heart.scale.setScalar(size);
    g.add(heart);
  };
  const cordPoints = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    cordPoints.push(new THREE.Vector3(-1.10 + t * 3.36, 2.11 - Math.sin(Math.PI * t) * 0.16, -0.065));
  }
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cordPoints), 40, 0.012, 8, false), matte(0xe3becb)));
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    addHeart(-1.10 + i * 0.42, 2.05 - Math.sin(Math.PI * t) * 0.16, 1.15, heartCols[i % heartCols.length]);
  }
  const garlandMount = new THREE.Mesh(new RoundedBoxGeometry(3.62, 0.42, 0.065, 5, 0.03), matte(0xffedf2, 0.8));
  garlandMount.position.set(0.58, 2.04, -0.1475);
  g.add(garlandMount);
  attachments.push(garlandMount);
  g.userData.wallAttachments = attachments;
  out.push(g);
  return null; // 不生成障碍
}

/** Pastel stacking rings: small nursery toy, placed around the room's edge. */
function buildStackingRings(out) {
  const g = new THREE.Group();
  g.name = 'decorStackingRings';
  const base = new THREE.Mesh(roundedCylinder(0.54, 0.54, 0.12), matte(0xfff1dd));
  base.position.y = 0.06;
  g.add(base);
  const spindle = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.74, 8, 20), matte(0xffdfbd));
  spindle.position.y = 0.49;
  g.add(spindle);
  let support = 0.12;
  for (const [radius, tube, color] of [[0.35, 0.14, 0xc1e9df], [0.28, 0.125, 0xffbbd5], [0.20, 0.11, 0xcbbcf4]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 24, 48), matte(color, 0.48));
    ring.rotation.x = Math.PI / 2;
    restOn(ring, support);
    support = modelBounds(ring).max.y;
    g.add(ring);
  }
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), glossy(0xffe69b));
  top.position.y = support + 0.09;
  g.add(top);
  out.push(g);
  return { center: new THREE.Vector3(0, 0.44, 0), radius: 0.55 };
}

/** A sleepy chocolate-chip cookie cushion, with softly sewn cheeks. */
function buildCookiePlush(out) {
  const g = new THREE.Group();
  g.name = 'decorCookiePlush';
  const dough = new THREE.Mesh(new THREE.SphereGeometry(0.56, 32, 24), matte(0xf5d2a1, 0.88));
  dough.scale.set(1, 0.48, 0.87);
  dough.position.y = 0.269;
  g.add(dough);
  for (const [x, z, radius] of [[-0.28, -0.12, 0.065], [0.12, -0.27, 0.055], [0.33, -0.03, 0.06], [-0.04, 0.04, 0.045]]) {
    const chip = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 16), matte(0xb78070, 0.72));
    const surfaceY = 0.269 + 0.56 * 0.48 * Math.sqrt(1 - (x / 0.56) ** 2 - (z / (0.56 * 0.87)) ** 2);
    chip.position.set(x, surfaceY - 0.008, z);
    chip.scale.y = 0.3;
    g.add(chip);
  }
  for (const sign of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.055, 4, 10), matte(0x88665f));
    eye.rotation.z = Math.PI / 2 + sign * 0.12;
    eye.position.set(sign * 0.15, 0.32, 0.426);
    g.add(eye);
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.058, 24, 16), matte(0xffb8bf));
    cheek.position.set(sign * 0.28, 0.25, 0.402);
    cheek.scale.set(1, 0.50, 0.24);
    g.add(cheek);
  }
  out.push(g);
  return { center: new THREE.Vector3(0, 0.27, 0), radius: 0.56 };
}

/** A candy flower clock on a solid wall mount, safely clear of the window. */
function buildFlowerClock(out) {
  const g = new THREE.Group();
  g.name = 'decorFlowerClock';
  const mount = new THREE.Mesh(roundedCylinder(0.48, 0.48, 0.12), matte(0xf6d5df));
  mount.rotation.x = Math.PI / 2;
  mount.position.z = -0.08;
  g.add(mount);
  const petalMat = matte(0xffc8da, 0.68);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const petal = new THREE.Mesh(new THREE.SphereGeometry(0.20, 24, 16), petalMat);
    petal.position.set(Math.sin(a) * 0.46, Math.cos(a) * 0.46, 0);
    petal.scale.z = 0.42;
    g.add(petal);
  }
  const face = new THREE.Mesh(roundedCylinder(0.46, 0.46, 0.12, 48), matte(0xfff7e8, 0.6));
  face.rotation.x = Math.PI / 2;
  face.position.z = 0.045;
  g.add(face);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(i % 3 === 0 ? 0.028 : 0.017, 16, 12), matte(0xc5a0b7));
    bead.position.set(Math.sin(a) * 0.36, Math.cos(a) * 0.36, 0.11);
    bead.scale.z = 0.4;
    g.add(bead);
  }
  for (const [length, angle, color] of [[0.24, -Math.PI / 3, 0xae9acb], [0.30, Math.PI / 3, 0xe99eb9]]) {
    const hand = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, length - 0.036, 5, 12), matte(color));
    hand.rotation.z = angle;
    hand.position.set(-Math.sin(angle) * length / 2, Math.cos(angle) * length / 2, 0.13);
    g.add(hand);
  }
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.043, 24, 16), glossy(0xffd98a));
  pin.position.z = 0.15;
  g.add(pin);
  g.userData.wallAttachments = [mount];
  out.push(g);
  return null;
}

/**
 * 建好一整套房间装饰
 * @param {THREE.Object3D} parent  挂在房间 group 下（跟房间一起隐藏）
 * @returns {{group: THREE.Group, obstacles: Array, setVisible: Function}}
 */
export function buildRoomDecor(parent) {
  const group = new THREE.Group();
  group.name = 'roomDecor';

  // Spread furniture across all four room quadrants, keeping the center clear.
  const layout = [
    { build: buildDonutCushion, pos: [-5.8, FLOOR, 3.0], rotY: -0.35 },
    { build: buildMushroomStool, pos: [6.1, FLOOR, 3.7], rotY: 0.5 },
    { build: buildCandyJar, pos: [-6.4, FLOOR, -4.7], rotY: -0.6 },
    { build: buildMintPlant, pos: [-7.1, FLOOR, -1.4], rotY: 0.9 },
    { build: buildCakeTable, pos: [5.8, FLOOR, -3.3], rotY: 0.2 },
    { build: buildMacaronTower, pos: [2.8, FLOOR, -5.5], rotY: 0.9 },
    { build: buildPlushBunny, pos: [3.1, FLOOR, 5.2], rotY: -0.5 },
    { build: buildMilkBottle, pos: [-2.1, FLOOR, -5.3], rotY: 0.3 },
    { build: buildStarPillow, pos: [-3.4, FLOOR, 5.8], rotY: 0.8 },
    { build: buildLollipopStand, pos: [-6.4, FLOOR, 6.3], rotY: 0.25 },
    { build: buildCloudPillow, pos: [6.5, FLOOR, 5.8], rotY: -0.4 },
    { build: buildDaifuku, pos: [-4.3, FLOOR, -2.3], rotY: 0.3 },
    { build: buildPuddingCup, pos: [6.2, FLOOR, -3.3], rotY: -0.5 },
    { build: buildStackingRings, pos: [5.5, FLOOR, -5.4], rotY: 0.2 },
    { build: buildCookiePlush, pos: [-1.6, FLOOR, 6.2], rotY: -0.25 },
    { build: buildFlowerClock, pos: [6.9, 5.15, ROOM.backZ], wall: true },
    // 墙上两层木架 + 爱心挂饰：挂在后墙、窗外侧，纯视觉（太高够不到）
    //   Attach from transformed back faces, including the garland's mounting panel.
    { build: buildWallShelf, pos: [2.9, 3.55, ROOM.backZ], rotY: 0, wall: true },
  ];

  parent.add(group);
  const obstacles = [];
  for (const item of layout) {
    const pieces = [];
    const coll = item.build(pieces);
    for (const piece of pieces) {
      piece.position.set(item.pos[0], item.pos[1], item.pos[2]);
      piece.rotation.y = item.rotY || 0;
      group.add(piece);
      piece.userData.support = item.wall ? 'wall' : 'floor';
      if (item.wall) {
        // Mounting geometry defines the attachment plane, including its own local offset.
        const mounts = piece.userData.wallAttachments || [piece];
        const back = Math.min(...mounts.map((mount) => modelBounds(mount).min.z));
        piece.position.z += ROOM.backZ - back;
      } else {
        restOn(piece, FLOOR);
      }
      piece.updateWorldMatrix(true, true);
      // Each stuffed part follows the same rotation and floor correction as its mesh.
      if (coll) {
        for (const part of coll.parts || [coll]) {
          obstacles.push({
            center: part.center.clone().applyMatrix4(piece.matrixWorld),
            radius: part.radius * piece.getWorldScale(new THREE.Vector3()).x,
          });
        }
      }
      piece.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
    }
  }

  return {
    group,
    obstacles,
    setVisible(v) { group.visible = !!v; },
  };
}
