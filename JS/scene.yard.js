/**
 * 右墙门外的真实院子。门廊、石板路和外墙共用 DOOR_FRAME：
 * 局部 +x 沿墙朝世界 -Z，+z 向世界 +X（室外），y 相对室内地面。
 * 外壳覆盖四壁和屋顶；只有右墙门洞、后墙原窗洞保持通透。
 * 所有院子地面都在房间外，外壳厚度也全部朝室外，避免侵入室内。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM, WINDOW, DOOR, DOOR_FRAME } from './scene.room.config.js';

const C = {
  grass: 0xa8ce9f, grassDeep: 0x86b78e, cream: 0xfff3e6,
  facade: 0xf9e7d3, edge: 0xecd0b8, roof: 0xe4aeb6,
  stone: 0xfbeedd, stoneSide: 0xdec7b0, porch: 0xf5dfcb,
  mint: 0x93d9b6, mintDeep: 0x74b38f, pink: 0xf6a0b8,
  pinkSoft: 0xfcc9d5, yellow: 0xffe29a, wood: 0xdab48f,
};

export function buildYardUnit() {
  const group = new THREE.Group();
  group.name = 'yard';
  group.position.set(DOOR_FRAME.origin.x, DOOR_FRAME.origin.y, DOOR_FRAME.origin.z);
  group.rotation.y = DOOR_FRAME.rotationY;
  const materials = [];
  const textures = [];
  const parts = [];
  const material = new THREE.MeshBasicNodeMaterial({
    vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
  });
  materials.push(material);

  // 烘焙颜色与位置后统一合并，仍只需一次场景绘制。
  const add = (geometry, x, y, z, color, sx = 1, sy = 1, sz = 1) => {
    if (geometry.index) {
      const unindexed = geometry.toNonIndexed();
      geometry.dispose();
      geometry = unindexed;
    }
    geometry.scale(sx, sy, sz);
    geometry.translate(x, y, z);
    const pos = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    const base = new THREE.Color(color);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const sunlight = normal.getX(i) * -0.30 + normal.getY(i) * 0.86 + normal.getZ(i) * 0.40;
      const shade = 0.86 + 0.14 * Math.max(0, sunlight);
      colors[i * 3] = base.r * shade;
      colors[i * 3 + 1] = base.g * shade;
      colors[i * 3 + 2] = base.b * shade;
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    parts.push(geometry);
  };
  const box = (x0, x1, y0, y1, z0, z1, color) => {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
    add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0),
      (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, color);
  };
  const blob = (x, y, z, rx, ry, rz, color) => {
    // 圆润花瓣与奶油球；add 会统一转换为非索引几何，和盒体一起合并。
    const geometry = new THREE.SphereGeometry(1, 12, 8);
    add(geometry, x, y, z, color, rx, ry, rz);
  };

  const lawnY = -0.28;
  const sill = DOOR.sillY - ROOM.floorY;
  const halfDoor = DOOR.width / 2;
  const x0 = DOOR.z - ROOM.frontZ; // -7.2, front corner
  const x1 = DOOR.z - ROOM.backZ;  // +8.8, back corner
  const depth = ROOM.halfX * 2;
  const low = -0.48;
  const high = ROOM.wallH;
  const skin = 0.22;

  // 真实草地有厚度：入口院子 + 房子两端的外侧地带，不穿进室内。
  box(-34, 34, lawnY - 0.22, lawnY, 0.24, 40, C.grass);
  box(-34, x0 - skin, lawnY - 0.22, lawnY, -32, 0.24, C.grass);
  box(x1 + skin, 34, lawnY - 0.22, lawnY, -32, 0.24, C.grass);
  box(x0 - skin, x1 + skin, lawnY - 0.22, lawnY, -32, -depth - skin, C.grass);

  // 右侧外墙在真实门洞处切开；上下界和室内洞口完全一致。
  box(x0 - skin, -halfDoor, low, high, 0.035, skin, C.facade);
  box(halfDoor, x1 + skin, low, high, 0.035, skin, C.facade);
  box(-halfDoor, halfDoor, low, sill, 0.035, skin, C.porch);
  box(-halfDoor, halfDoor, DOOR.height, high, 0.035, skin, C.facade);
  // 洞口侧边/上沿的实体墙厚交给门框内侧的「衬板」补（见 scene.door.js 的 lining），
  // 这里不再放补厚盒子：它和门框内侧正好共面，会在门框边出现闪动的白噪竖条
  // （m50106 报的「类穿模」就是这处 z-fighting）。

  // 前墙与左墙完整。后墙保留已有窗洞，窗景仍通往世界 -Z。
  box(x0 - skin, x0 - 0.035, low, high, -depth - skin, skin, C.facade);
  box(x0, x1, low, high, -depth - skin, -depth - 0.035, C.facade);
  const winZ0 = WINDOW.x - ROOM.halfX - WINDOW.width / 2;
  const winZ1 = WINDOW.x - ROOM.halfX + WINDOW.width / 2;
  const winBottom = WINDOW.y - ROOM.floorY - WINDOW.height / 2;
  const winTop = WINDOW.y - ROOM.floorY + WINDOW.height / 2;
  box(x1 + 0.035, x1 + skin, low, high, -depth - skin, winZ0, C.facade);
  box(x1 + 0.035, x1 + skin, low, high, winZ1, skin, C.facade);
  box(x1 + 0.035, x1 + skin, low, winBottom, winZ0, winZ1, C.facade);
  box(x1 + 0.035, x1 + skin, winTop, high, winZ0, winZ1, C.facade);
  // 屋顶只覆盖房间实际足迹，避免开场视角看到单面天花板。
  box(x0 - 0.40, x1 + 0.40, high, high + 0.28, -depth - 0.40, 0.40, C.roof);
  box(x0 - 0.34, x1 + 0.34, high - 0.32, high, 0.22, 0.38, C.cream);
  for (const [a, b] of [[x0 - skin, -halfDoor - 0.12], [halfDoor + 0.12, x1 + skin]]) {
    box(a, b, lawnY, lawnY + 0.30, 0.22, 0.27, C.edge);
    box(a, b, 3.0, 3.09, 0.22, 0.255, C.edge);
  }

  // 门廊顶面接门槛；从门廊沿 +z 向院子逐级下降。
  box(-1.68, 1.68, lawnY - 0.03, sill, 0.02, 1.02, C.porch);
  box(-1.90, 1.90, lawnY - 0.03, 0.03, 1.02, 1.55, C.stoneSide);
  box(-2.08, 2.08, lawnY - 0.03, -0.12, 1.55, 2.08, C.stone);
  box(-1.68, 1.68, sill - 0.025, sill, 0.02, 1.02, C.cream);
  // 石板路径顺着门法线通往开场镜头，而不是固定在旧后墙。
  for (let i = 0; i < 10; i++) {
    const z = 2.72 + i * 1.10;
    const x = (i % 2 ? -1 : 1) * 0.10;
    box(x - 0.73, x + 0.73, lawnY, lawnY + 0.065, z - 0.40, z + 0.40, C.stone);
    box(x - 0.68, x + 0.68, lawnY + 0.065, lawnY + 0.072, z - 0.35, z + 0.35, C.cream);
  }

  // 遮雨棚高于门楣，不挡门洞或相机通行。
  for (let i = 0; i < 8; i++) {
    const a = -2.05 + i * (4.1 / 8);
    box(a, a + 4.1 / 8, DOOR.height + 0.65, DOOR.height + 0.76, 0.22, 1.40,
      i % 2 ? C.cream : C.pinkSoft);
    box(a + 0.025, a + 4.1 / 8 - 0.025, DOOR.height + 0.43, DOOR.height + 0.65,
      1.30, 1.42, C.cream);
  }
  for (const s of [-1, 1]) {
    box(s * 1.85 - 0.06, s * 1.85 + 0.06, DOOR.height + 0.10, DOOR.height + 0.68, 0.25, 0.60, C.wood);
    const x = s * 2.70;
    box(x - 0.30, x + 0.30, lawnY, lawnY + 0.45, 0.50, 1.10, C.porch);
    blob(x, lawnY + 0.78, 0.80, 0.46, 0.40, 0.46, C.mint);
    blob(x - 0.12, lawnY + 1.08, 0.80, 0.22, 0.23, 0.22, C.pink);
  }
  // 镜头推到门前时只剩门两侧的一小段墙。布丁灯贴近门柱，花藤沿外侧绕开灯罩。
  // 小配件用低分段椭球，随院子一起烘焙，不额外开灯或投影。
  const bead = (x, y, z, rx, ry, rz, color, tilt = 0) => {
    const g = new THREE.SphereGeometry(1, 8, 6);
    g.scale(rx, ry, rz).rotateZ(tilt);
    add(g, x, y, z, color);
  };
  const caramel = 0xc57c59;
  for (const s of [-1, 1]) {
    const x = s * (halfDoor + 0.84);
    const y = 3.80;
    blob(x, y, skin + 0.10, 0.39, 0.45, 0.10, C.wood);
    blob(x, y - 0.26, 0.58, 0.46, 0.095, 0.35, C.pink);
    blob(x, y - 0.21, 0.58, 0.44, 0.075, 0.34, C.cream);
    add(new THREE.CylinderGeometry(0.25, 0.35, 0.43, 16), x, y + 0.035, 0.58, 0xffe6a3);
    blob(x, y + 0.25, 0.58, 0.275, 0.065, 0.275, caramel);
    bead(x - 0.09, y + 0.20, 0.83, 0.05, 0.09, 0.03, caramel);
    bead(x, y + 0.35, 0.58, 0.15, 0.09, 0.14, C.cream);
    bead(x + 0.04, y + 0.46, 0.58, 0.095, 0.095, 0.095, 0xf06e85);
    for (const side of [-1, 1]) {
      bead(x + side * 0.115, y + 0.035, 0.86, 0.029, 0.043, 0.023, 0x804d47);
      bead(x + side * 0.19, y - 0.035, 0.83, 0.052, 0.026, 0.022, C.pink);
    }

    // 藤从盆栽背后攀到雨棚，向两侧垂成花环。整条藤在墙腰线（z=0.255）外。
    const vine = new THREE.CatmullRomCurve3([
      [2.70, 0.50], [2.02, 1.48], [2.46, 2.33], [1.94, 2.94],
      [2.95, 3.68], [2.66, 4.52], [1.96, 5.10], [2.11, 6.08],
      [3.54, 5.26], [4.84, 5.06], [6.00, 5.70],
    ].map(([u, v]) => new THREE.Vector3(s * u, v, 0.31)));
    add(new THREE.TubeGeometry(vine, 64, 0.043, 6, false), 0, 0, 0, C.mintDeep);
    for (const p of [vine.points[0], vine.points[7], vine.points[10]]) {
      bead(p.x, p.y, skin + 0.06, 0.085, 0.085, 0.06, C.wood);
    }
    for (let i = 0; i < 25; i++) {
      const p = vine.getPointAt((i + 0.5) / 25);
      const dir = i % 2 ? -s : s;
      bead(p.x + dir * 0.12, p.y + 0.08, 0.34, 0.20, 0.085, 0.055,
        i % 2 ? C.mint : C.mintDeep, dir * 0.59);
    }
    for (const [t, r, color] of [[0.10, 0.23, C.pink], [0.20, 0.18, C.cream],
      [0.28, 0.21, C.pinkSoft], [0.46, 0.24, C.pink], [0.56, 0.17, C.cream],
      [0.65, 0.26, C.pink], [0.76, 0.19, C.cream], [0.88, 0.25, C.pink], [1, 0.17, C.pinkSoft]]) {
      const p = vine.getPointAt(t);
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 2 / 5 + s * t;
        bead(p.x + r * 0.55 * Math.cos(a), p.y + r * 0.55 * Math.sin(a), 0.41,
          r * 0.52, r * 0.40, r * 0.32, color, a);
      }
      bead(p.x, p.y, 0.47, r * 0.36, r * 0.36, r * 0.27, C.yellow);
    }
  }

  // 门楣糖果招牌。
  box(-0.92, 0.92, DOOR.height + 0.24, DOOR.height + 0.55, 0.24, 0.36, C.wood);
  for (const [x, c] of [[-0.45, C.pink], [0, C.mint], [0.45, C.yellow]]) {
    blob(x, DOOR.height + 0.40, 0.39, 0.12, 0.11, 0.06, c);
  }

  // 路两边的草丛、花与糖果树留出中央宽阔通路。
  for (let i = 0; i < 8; i++) {
    const s = i % 2 ? -1 : 1;
    const x = s * (3.25 + (i % 3) * 0.75);
    const z = 2.8 + i * 1.25;
    blob(x, lawnY + 0.42, z, 0.75, 0.48, 0.65, C.mintDeep);
    blob(x + 0.18, lawnY + 0.70, z, 0.45, 0.35, 0.45, C.mint);
    blob(x - 0.15, lawnY + 0.82, z + 0.10, 0.15, 0.14, 0.15, i % 3 ? C.pink : C.yellow);
  }
  for (const [x, z, h] of [[-6, 6, 2.7], [5.8, 8.5, 3.1], [-5.3, 12.8, 2.4]]) {
    box(x - 0.10, x + 0.10, lawnY, lawnY + h, z - 0.10, z + 0.10, C.wood);
    blob(x, lawnY + h, z, 0.88, 0.95, 0.40, C.pinkSoft);
    blob(x, lawnY + h, z + 0.35, 0.52, 0.58, 0.08, C.pink);
  }

  // 花床与奶油裱花边放在通路两侧，中央 |x| < 2.1 保持通畅。
  const flower = (x, y, z, size, color) => {
    blob(x, y - size * 0.58, z, size * 0.10, size * 0.64, size * 0.10, C.mintDeep);
    for (let petal = 0; petal < 5; petal++) {
      const a = petal * Math.PI * 2 / 5;
      blob(x + Math.cos(a) * size * 0.48, y + Math.sin(a) * size * 0.48, z,
        size * 0.36, size * 0.36, size * 0.20, color);
    }
    blob(x, y, z + size * 0.16, size * 0.24, size * 0.24, size * 0.19, C.yellow);
    blob(x - size * 0.25, y - size * 0.47, z, size * 0.30, size * 0.12, size * 0.16, C.mint);
  };
  for (const s of [-1, 1]) {
    for (let i = 0; i < 18; i++) {
      const z = 2.45 + i * 0.57;
      blob(s * 2.35, lawnY + 0.095, z, 0.18, 0.13, 0.24, i % 3 ? C.cream : C.pinkSoft);
    }
    for (let i = 0; i < 7; i++) {
      const x = s * (2.95 + (i % 2) * 0.64);
      const z = 3.0 + i * 1.44;
      blob(x, lawnY + 0.045, z, 0.88, 0.09, 0.70, i % 2 ? C.pinkSoft : C.mint);
      flower(x - 0.28, lawnY + 0.67, z, 0.38, i % 2 ? C.cream : C.pink);
      flower(x + 0.27, lawnY + 0.53, z + 0.22, 0.29, i % 2 ? C.pink : C.cream);
    }
  }

  // 路旁马卡龙：圆饼壳夹奶油，矮矮摆放在花丛外沿。
  for (const [x, z, color] of [[-4.55, 4.5, C.pink], [4.35, 6.7, C.mint], [-4.30, 10.6, C.yellow]]) {
    blob(x, lawnY + 0.16, z, 0.60, 0.18, 0.54, color);
    blob(x, lawnY + 0.30, z, 0.56, 0.10, 0.51, C.cream);
    blob(x, lawnY + 0.44, z, 0.60, 0.18, 0.54, color);
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      blob(x + Math.cos(a) * 0.51, lawnY + 0.29, z + Math.sin(a) * 0.46, 0.10, 0.11, 0.10, C.cream);
    }
  }
  // 饼干小牌与巧克力豆，摆在远离门廊的路边。
  for (const [x, z] of [[4.8, 3.8], [-5.0, 8.0]]) {
    blob(x, lawnY + 0.66, z, 0.57, 0.62, 0.16, C.wood);
    blob(x, lawnY + 0.66, z + 0.13, 0.47, 0.51, 0.07, C.stone);
    for (const [dx, dy] of [[-0.19, 0.20], [0.20, 0.06], [-0.10, -0.22], [0.18, -0.22]]) {
      blob(x + dx, lawnY + 0.66 + dy, z + 0.20, 0.065, 0.065, 0.035, 0xa4785d);
    }
  }
  // 棒棒糖上的奶油螺旋由小圆珠连续组成，朝向门外镜头。
  for (const [x, z, h] of [[-6, 6, 2.7], [5.8, 8.5, 3.1], [-5.3, 12.8, 2.4]]) {
    for (let i = 0; i < 30; i++) {
      const t = i / 29;
      const a = t * Math.PI * 3.5;
      const radius = 0.06 + t * 0.61;
      blob(x + Math.cos(a) * radius, lawnY + h + Math.sin(a) * radius, z + 0.42,
        0.085, 0.085, 0.055, C.cream);
    }
  }
  // 雨棚下沿的奶油波浪保留在门楣以上，不侵入门洞。
  for (let i = 0; i < 17; i++) {
    blob(-2.0 + i * 0.25, DOOR.height + 0.43, 1.40, 0.17, 0.15, 0.10, C.cream);
  }

  const yardGeo = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (yardGeo) {
    const mesh = new THREE.Mesh(yardGeo, material);
    mesh.name = 'yardProps';
    group.add(mesh);
  }
  group.visible = false;
  return {
    group, materials, textures,
    frame: DOOR_FRAME,
    groundY: ROOM.floorY + lawnY,
    setVisible(on) { group.visible = !!on; },
    get visible() { return group.visible; },
    update() {},
    dispose() {
      yardGeo?.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
