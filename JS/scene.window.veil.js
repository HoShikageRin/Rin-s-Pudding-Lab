/**
 * 窗外演出的过渡纱帘
 *
 *   · 窗洞外贴一层几乎看不见的柔光面片：放一场演出前先亮一下、再慢慢退掉，
 *     画面就不会「啪」地突然出现；
 *   · 只改透明度，不参与软体碰撞、不写深度，也不受室内灯光影响（Basic 材质）；
 *   · 面片和窗洞同尺寸，挂在房间 group 下，关掉房间时一起消失。
 */

import * as THREE from 'three';
import { ROOM, WINDOW } from './scene.room.config.js';

export function createWindowVeil({ parent, z = ROOM.backZ - 0.05 } = {}) {
  const geometry = new THREE.PlaneGeometry(WINDOW.width * 0.985, WINDOW.height * 0.985);
  const material = new THREE.MeshBasicNodeMaterial({
    color: 0xfff3f8,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'windowVeil';
  mesh.position.set(WINDOW.x, WINDOW.y, z);
  mesh.renderOrder = 3;
  mesh.visible = false;
  parent.add(mesh);

  let phase = 'idle';   // 'up' | 'down'
  let t = 0;
  let peak = 0.5;
  let upDur = 0.16;
  let downDur = 0.8;

  /** 放一场演出前的「亮一下」 */
  function flash(nextPeak = 0.5, nextUp = 0.16, nextDown = 0.8) {
    peak = Math.max(0.04, Math.min(0.85, nextPeak));
    upDur = Math.max(0.05, nextUp);
    downDur = Math.max(0.2, nextDown);
    t = 0;
    phase = 'up';
    mesh.visible = true;
  }

  function update(dt) {
    if (phase === 'idle') return;
    t += dt;
    if (phase === 'up') {
      const u = Math.min(1, t / upDur);
      material.opacity = peak * (u * u * (3 - 2 * u));
      if (u >= 1) { phase = 'down'; t = 0; }
      return;
    }
    const u = Math.min(1, t / downDur);
    // 尾巴拖得柔一点，像光慢慢散开
    material.opacity = peak * (1 - u) * (1 - u * 0.35);
    if (u >= 1) {
      material.opacity = 0;
      mesh.visible = false;
      phase = 'idle';
    }
  }

  function dispose() {
    parent.remove(mesh);
    geometry.dispose();
    material.dispose();
  }

  return { mesh, flash, update, dispose };
}
