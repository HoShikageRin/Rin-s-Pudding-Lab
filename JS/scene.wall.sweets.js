import * as THREE from 'three';
import { ROOM } from './scene.room.config.js';

// Reuse the room's vertex-colour batch. Local +Z always points into the room.
export function addWallSweets({ item, part }) {
  const cream = 0xffedd1, mint = 0x97cbb9, rose = 0xe793ae, lilac = 0xc0a6da;
  const honey = 0xeaba75, caramel = 0xb57453, berry = 0xc95371;
  const oval = (color, x, y, z, rx, ry, rz, tilt = 0) =>
    part(new THREE.SphereGeometry(1, Math.max(rx, ry) < 0.15 ? 8 : 16, 6), color, [x, y, z], [rx, ry, rz], [0, 0, tilt]);
  const disk = (color, x, y, z, radius, depth) =>
    part(new THREE.CylinderGeometry(radius, radius, depth, 40), color, [x, y, z], [1, 1, 1], [Math.PI / 2, 0, 0]);
  function cord(points) {
    const path = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0.057)));
    part(new THREE.TubeGeometry(path, 24, 0.018, 6, false), caramel);
  }
  function flower(x, y, z, size, color) {
    for (let i = 0; i < 5; i++) {
      const a = i * 2 * Math.PI / 5;
      oval(color, x - Math.sin(a) * size, y + Math.cos(a) * size, z, size * 0.69, size, 0.034, a);
    }
    oval(honey, x, y, z + 0.035, size * 0.75, size * 0.75, 0.04);
  }

  // The arched hems follow the slope of the cord. Button flowers cover its pins.
  function bunting() {
    const drop = x => 0.066 * x * x - 0.594;
    cord([-3, -2, -1, 0, 1, 2, 3].map(x => [x, drop(x)]));
    for (const x of [-3, 3]) {
      disk(cream, x, 0, 0.035, 0.095, 0.07);
      flower(x, 0, 0.09, 0.112, rose);
    }
    const colors = [mint, cream, rose, honey, lilac, cream, mint, rose, cream];
    colors.forEach((color, i) => {
      const x = (i - 4) * 0.62, angle = Math.atan(0.132 * x);
      const shape = new THREE.Shape();
      shape.moveTo(-0.24, 0);
      shape.lineTo(0.24, 0);
      shape.quadraticCurveTo(0.22, -0.38, 0.045, -0.54);
      shape.quadraticCurveTo(0, -0.58, -0.045, -0.54);
      shape.quadraticCurveTo(-0.22, -0.38, -0.24, 0);
      const flag = new THREE.ExtrudeGeometry(shape, { depth: 0.025, bevelSize: 0.014, bevelThickness: 0.01, bevelSegments: 2, curveSegments: 5 });
      part(flag, color, [x, drop(x), 0.048], [1, 1, 1], [0, 0, angle]);
      flower(x + 0.21 * Math.sin(angle), drop(x) - 0.21 * Math.cos(angle), 0.092, 0.05, color === cream ? rose : cream);
    });
  }
  item('windowFlowerBunting', [-3.2, 6.78, ROOM.backZ], 0, bunting, { support: 'wall' });
  // The default camera looks through the front wall. Keep the flags off its sightline.
  item('sideFlowerBunting', [-ROOM.halfX, 7.25, 2.2], Math.PI / 2, bunting, { support: 'wall', wall: 'left' });

  // Scalloped biscuit cameos: a cherry custard and a double-filled macaron.
  function cameo(rim, custard) {
    cord([[-0.52, 0.52], [0, 1.19], [0.52, 0.52]]);
    disk(honey, 0, 1.19, 0.045, 0.085, 0.09);
    disk(rim, 0, 0, 0.065, 0.88, 0.13);
    for (let i = 0; i < 22; i++) {
      const a = i * Math.PI / 11;
      oval(rim, 0.8 * Math.cos(a), 0.8 * Math.sin(a), 0.084, 0.147, 0.147, 0.074);
    }
    disk(cream, 0, 0, 0.146, 0.752, 0.046);
    part(new THREE.TorusGeometry(0.705, 0.015, 6, 48), honey, [0, 0, 0.17]);
    if (custard) {
      oval(mint, 0, -0.29, 0.19, 0.52, 0.105, 0.048);
      part(new THREE.CylinderGeometry(0.266, 0.39, 0.46, 20), honey, [0, -0.04, 0.215], [1, 1, 0.24]);
      oval(caramel, 0, 0.185, 0.23, 0.29, 0.078, 0.09);
      oval(caramel, 0.137, 0.13, 0.284, 0.046, 0.098, 0.035);
      oval(cream, 0, 0.284, 0.24, 0.165, 0.081, 0.07);
      oval(berry, 0, 0.41, 0.25, 0.106, 0.105, 0.085);
      oval(mint, 0.105, 0.51, 0.24, 0.096, 0.043, 0.03, 0.54);
    } else {
      oval(berry, 0, 0, 0.208, 0.42, 0.118, 0.065);
      for (const sign of [-1, 1]) {
        oval(rose, 0, sign * 0.154, 0.215, 0.47, 0.167, 0.086);
        oval(cream, 0, sign * 0.063, 0.259, 0.41, 0.042, 0.04);
      }
      flower(0.205, 0.30, 0.29, 0.086, lilac);
    }
    for (const sign of [-1, 1]) {
      oval(honey, sign * 0.49, 0.21, 0.183, 0.024, 0.086, 0.018);
      oval(honey, sign * 0.49, 0.21, 0.184, 0.066, 0.021, 0.018);
    }
  }
  item('cherryCustardCameo', [-ROOM.halfX, 2.9, 2.2], Math.PI / 2, () => cameo(rose, true), { support: 'wall', wall: 'left' });
  item('macaronCameo', [ROOM.halfX, 2.85, 6.0], -Math.PI / 2, () => cameo(mint, false), { support: 'wall', wall: 'right' });
}
