/**
 * 窗外气候动画：雨 / 雪 / 花瓣 / 萤火 + 晨雾 + 闪电
 *
 * 只在后墙那扇窗的视野里活动：一个与窗洞对齐的盒子里（FIELD），
 * 任何东西飞出盒子就卷回对面，永远取之不尽，也不用 spawn 新对象。
 *
 * 所有粒子共享同一张软边贴图，但四种天气各自一份材质和几何 ——
 * 因为可见性和透明度要单独控制（比如雨丝 0.3、雪花 0.85）。
 * 粒子往 +Z（房间方向）贴面片，相机永远在它们前面，所以不需要 billboard。
 *
 * 光照 / 阴影一概不参与：这些都是 MeshBasic 材质，窗外只当背景画。
 */

import * as THREE from 'three';
import { ROOM } from './scene.room.config.js';
import { createQuadField, makeSoftDotTexture, makeStreakTexture } from './scene.particles.js';

// 粒子活动范围：正好包住窗洞里能看到的天空和地面
const FIELD = {
  xMin: -9.0,
  xMax: 1.4,
  yMin: 0.15,
  yMax: 6.4,
  zMin: -16.0,
  zMax: ROOM.backZ - 0.55,
};

const DEFS = {
  rain: {
    kind: 'rain', count: 320, texture: 'streak', color: 0xd6e2f0, opacity: 0.42,
    hw: 0.026, hh: 0.34, speed: [9.5, 14], sway: 0.12, mode: 'fall',
  },
  snow: {
    kind: 'snow', count: 300, texture: 'dot', color: 0xffffff, opacity: 1.0,
    hw: 0.10, hh: 0.10, speed: [0.30, 0.55], sway: 0.55, mode: 'fall-sway',
  },
  petals: {
    kind: 'petals', count: 110, texture: 'dot', color: 0xffc4d6, opacity: 0.9,
    hw: 0.065, hh: 0.045, speed: [0.22, 0.42], sway: 1.0, mode: 'fall-sway',
  },
  fireflies: {
    kind: 'fireflies', count: 54, texture: 'dot', color: 0xffe7a8, opacity: 0.9,
    hw: 0.05, hh: 0.05, speed: [0.05, 0.12], sway: 0.7, mode: 'float', additive: true,
  },
};

const LIGHTNING_KEYS = [
  [0.00, 0.55],
  [0.12, 0.04],
  [0.20, 0.38],
  [0.36, 0.0],
];
const LIGHTNING_MIN_GAP = 5;
const LIGHTNING_MAX_GAP = 9;

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

export function buildWindowWeather({ anisotropy = 4 } = {}) {
  const group = new THREE.Group();
  group.name = 'windowWeather';
  group.position.set(0, 0, 0);

  const tex = {
    dot: makeSoftDotTexture(anisotropy),
    streak: makeStreakTexture(anisotropy),
  };
  const textures = [tex.dot, tex.streak];
  const materials = [];
  const systems = [];

  for (const def of Object.values(DEFS)) {
    const field = createQuadField(def.count);
    const mat = new THREE.MeshBasicNodeMaterial({
      map: def.texture === 'streak' ? tex.streak : tex.dot,
      color: def.color,
      transparent: true,
      opacity: def.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: def.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(field.geometry, mat);
    mesh.name = `weather_${def.kind}`;
    mesh.visible = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    materials.push(mat);

    const n = def.count;
    const st = {
      x: new Float32Array(n),
      y: new Float32Array(n),
      z: new Float32Array(n),
      phase: new Float32Array(n),
      speed: new Float32Array(n),
    };
    for (let i = 0; i < n; i++) {
      st.x[i] = rand(FIELD.xMin, FIELD.xMax);
      st.y[i] = rand(FIELD.yMin, FIELD.yMax);
      st.z[i] = rand(FIELD.zMin, FIELD.zMax);
      st.phase[i] = rand(0, Math.PI * 2);
      st.speed[i] = rand(def.speed[0], def.speed[1]);
      field.setQuad(i, st.x[i], st.y[i], st.z[i], def.hw, def.hh);
    }
    field.commit();

    systems.push({ def, mesh, mat, field, st });
  }

  // ── 晨雾：窗下半扇的一层软边薄片，只负责把远景“抹淡”
  const fogGeo = new THREE.PlaneGeometry(80, 16);
  const fogMat = new THREE.MeshBasicNodeMaterial({
    map: tex.dot,
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fogMesh = new THREE.Mesh(fogGeo, fogMat);
  fogMesh.name = 'weather_fog';
  fogMesh.position.set(-3.0, 3.0, -30);
  fogMesh.visible = false;
  fogMesh.frustumCulled = false;
  group.add(fogMesh);
  materials.push(fogMat);

  // ── 闪电：窗后一块方片，用几段关键帧闪两下
  const boltGeo = new THREE.PlaneGeometry(9, 9);
  const boltMat = new THREE.MeshBasicNodeMaterial({
    map: tex.dot,
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const boltMesh = new THREE.Mesh(boltGeo, boltMat);
  boltMesh.name = 'weather_lightning';
  boltMesh.position.set(-3.2, 2.2, -7.6);
  boltMesh.visible = false;
  boltMesh.frustumCulled = false;
  group.add(boltMesh);
  materials.push(boltMat);

  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

  let time = 0;
  let activeKind = 'none';
  let weatherOn = true;
  let intensity = 1;
  let fogOpacity = 0;
  let lightningOn = false;
  let boltTimer = rand(LIGHTNING_MIN_GAP, LIGHTNING_MAX_GAP);
  let boltT = -1;

  function applyVisibility() {
    for (const s of systems) {
      const on = weatherOn && activeKind === s.def.kind;
      s.mesh.visible = on;
      s.mat.opacity = clamp01(s.def.opacity * intensity);
    }
    fogMesh.visible = weatherOn && fogOpacity > 0.001;
    fogMat.opacity = clamp01(fogOpacity * intensity);
    boltMesh.visible = weatherOn && lightningOn;
    if (!boltMesh.visible) {
      boltT = -1;
      boltMat.opacity = 0;
    }
  }

  function setPreset(preset, opts = {}) {
    const nextKind = preset?.weather || 'none';
    const changed = nextKind !== activeKind;
    activeKind = nextKind;
    if (typeof opts.weatherOn === 'boolean') weatherOn = opts.weatherOn;
    if (typeof opts.intensity === 'number') intensity = Math.max(0, opts.intensity);
    fogOpacity = preset?.fog || 0;
    lightningOn = !!preset?.lightning;
    if (changed) {
      // 换天气时把粒子全部打散重来，避免出现“雨丝瞬间变成雪花”的定格感
      for (const s of systems) {
        const n = s.def.count;
        for (let i = 0; i < n; i++) {
          s.st.x[i] = rand(FIELD.xMin, FIELD.xMax);
          s.st.y[i] = rand(FIELD.yMin, FIELD.yMax);
          s.st.z[i] = rand(FIELD.zMin, FIELD.zMax);
        }
      }
      boltTimer = rand(LIGHTNING_MIN_GAP, LIGHTNING_MAX_GAP);
    }
    applyVisibility();
  }

  function setWeatherOn(on) {
    weatherOn = !!on;
    applyVisibility();
  }

  function setIntensity(k) {
    intensity = Math.max(0, Number(k) || 0);
    applyVisibility();
  }

  function updateStorm(dt) {
    if (!boltMesh.visible) return;
    if (boltT < 0) {
      boltTimer -= dt;
      if (boltTimer > 0) return;
      boltT = 0;
      boltTimer = rand(LIGHTNING_MIN_GAP, LIGHTNING_MAX_GAP);
    }
    boltT += dt;
    const last = LIGHTNING_KEYS[LIGHTNING_KEYS.length - 1][0];
    if (boltT > last) {
      boltT = -1;
      boltMat.opacity = 0;
      return;
    }
    // 在两段关键帧之间取最近的一段，保证是“闪一下、歇一下、再闪一下”
    let a = LIGHTNING_KEYS[0];
    let b = LIGHTNING_KEYS[LIGHTNING_KEYS.length - 1];
    for (let i = 0; i < LIGHTNING_KEYS.length - 1; i++) {
      const k0 = LIGHTNING_KEYS[i];
      const k1 = LIGHTNING_KEYS[i + 1];
      if (boltT >= k0[0] && boltT < k1[0]) { a = k0; b = k1; break; }
    }
    const span = Math.max(0.0001, b[0] - a[0]);
    const t = clamp01((boltT - a[0]) / span);
    boltMat.opacity = (a[1] + (b[1] - a[1]) * t) * clamp01(intensity);
  }

  function update(dt) {
    if (!group.visible || motionPreference?.matches || !(dt > 0)) return;
    time += Math.min(dt, 0.05);

    for (const s of systems) {
      if (!s.mesh.visible) continue;
      const { def, st } = s;
      const n = def.count;
      for (let i = 0; i < n; i++) {
        let x = st.x[i];
        let y = st.y[i];
        let z = st.z[i];
        const ph = st.phase[i];

        if (def.mode === 'float') {
          // 萤火：慢慢飘，不走直线
          x += Math.cos(time * 0.33 + ph) * st.speed[i] * dt * 3;
          y += Math.sin(time * 0.47 + ph) * st.speed[i] * dt * 2;
          z += Math.sin(time * 0.21 + ph * 0.7) * 0.02;
          if (x < FIELD.xMin) x = FIELD.xMax;
          else if (x > FIELD.xMax) x = FIELD.xMin;
          if (y < FIELD.yMin) y = FIELD.yMax;
          else if (y > FIELD.yMax) y = FIELD.yMin;
          if (z < FIELD.zMin) z = FIELD.zMax;
          else if (z > FIELD.zMax) z = FIELD.zMin;
        } else {
          y -= st.speed[i] * dt;
          x += Math.sin(time * (def.mode === 'fall' ? 0.9 : 0.55) + ph) * def.sway * dt;
          if (y < FIELD.yMin) {
            // 落到地面以下就回到顶部重新落下
            y = FIELD.yMax + rand(0, 0.5);
            x = rand(FIELD.xMin, FIELD.xMax);
            z = rand(FIELD.zMin, FIELD.zMax);
          }
          if (x < FIELD.xMin) x = FIELD.xMax;
          else if (x > FIELD.xMax) x = FIELD.xMin;
        }

        st.x[i] = x; st.y[i] = y; st.z[i] = z;

        let hw = def.hw;
        let hh = def.hh;
        if (def.mode === 'float') {
          // 萤火一明一暗，像糖罐子里的跳跳糖
          const tw = 0.65 + 0.35 * Math.sin(time * 1.9 + ph * 2.3);
          hw *= tw;
          hh *= tw;
        }
        s.field.setQuad(i, x, y, z, hw, hh);
      }
      s.field.commit();
    }

    if (fogMesh.visible) {
      fogMesh.position.x = -3.0 + Math.sin(time * 0.05) * 2.0;
    }
    updateStorm(dt);
  }

  function dispose() {
    for (const s of systems) {
      s.field.geometry.dispose();
      s.mat.dispose();
    }
    fogGeo.dispose();
    fogMat.dispose();
    boltGeo.dispose();
    boltMat.dispose();
    for (const t of textures) t.dispose();
  }

  return {
    group,
    materials,
    textures,
    setPreset,
    setWeatherOn,
    setIntensity,
    update,
    dispose,
  };
}
