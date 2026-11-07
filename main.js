import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { i18nData } from './i18n.js';

window.addEventListener('error', function(e) {
    const errDiv = document.createElement('div');
    errDiv.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);background:red;color:white;padding:10px;z-index:9999;font-size:12px;border-radius:5px;';
    errDiv.innerText = "JS报错: " + e.message;
    document.body.appendChild(errDiv);
});

// ==========================================
// 多语言管理逻辑
// ==========================================
let currentLang = localStorage.getItem('pudding_lang') || 'zh-CN';
let dynamicFaceStatusKey = 'face_status_none';

function t(key) {
  return i18nData[currentLang][key] || key;
}

function updateLanguage(lang) {
  currentLang = lang;
  localStorage.setItem('pudding_lang', lang);
  const dict = i18nData[lang];

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) {
      if (el.tagName === 'OPTGROUP') {
        el.label = dict[key];
      } else if (key === 'main_title' || key === 'sign_text') {
        el.innerHTML = dict[key];
      } else {
        el.textContent = dict[key];
      }
    }
  });

  const statusEl = document.getElementById('faceUploadStatus');
  if (statusEl) statusEl.textContent = t(dynamicFaceStatusKey);
}

// ==========================================
// 基础配置与物理预设
// ==========================================
function pseudoNoise(x, y, z, t) {
    return Math.sin(x * 5 + t) * Math.cos(y * 5 + t) * Math.sin(z * 5 + t * 0.5);
}

const Config = {
  puddingScale: 1.0, heightScale: 1.0, plateScale: 1.0,
  softness: 40, bounce: 60, effectRadius: 60, waveSpeed: 50,
  stiffnessBalance: 50, globalDeform: 1.0,
  gravity: -35, isFixed: true,
  dampingRatio: 0.32,
  plasticity: 0.0,
  swingLock: 0.0,
  pokeForce: 1.0, // <-- 新增：戳击力度
  transmission: 0.5, clearcoat: 1.0,
  roughness: 0.05, metalness: 0.0,
  ior: 1.4, thickness: 3.0,
  attenuationDistance: 1.2,
  attenuationColor: new THREE.Color('#ff9999'),
  iridescence: 0.0, iridescenceIOR: 1.3,
  sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5,
  
  styleType: 'realistic',
  outlineEnabled: true,
  colorOutline: new THREE.Color('#222222'),
  outlineThickness: 3,

  colorBody: new THREE.Color('#FFF8F0'),
  colorTop: new THREE.Color('#D32F2F'),
  colorEars: new THREE.Color('#FFB6C1'),
  gradientPos: 0.5,
  gradientRange: 0.3,
  faceTexture: null, faceScale: 2.0, faceX: 0, faceY: 0
};

const PhysicsPresets = {
  balancedJelly: { softness: 40, bounce: 60, stiffnessBalance: 50, dampingRatio: 0.32, plasticity: 0.0, swingLock: 0.0, effectRadius: 60, waveSpeed: 50, gravity: -35, globalDeform: 1.0, pokeForce: 1.0 },
  bouncySlime: { softness: 25, bounce: 90, stiffnessBalance: 40, dampingRatio: 0.18, plasticity: 0.0, swingLock: 0.0, effectRadius: 75, waveSpeed: 70, gravity: -35, globalDeform: 1.1, pokeForce: 1.2 },
  firmGummy: { softness: 70, bounce: 30, stiffnessBalance: 70, dampingRatio: 0.45, plasticity: 0.05, swingLock: 0.2, effectRadius: 35, waveSpeed: 60, gravity: -35, globalDeform: 0.9, pokeForce: 0.8 },
  pudding: { softness: 60, bounce: 35, stiffnessBalance: 45, dampingRatio: 0.55, plasticity: 0.15, swingLock: 0.1, effectRadius: 55, waveSpeed: 30, gravity: -35, globalDeform: 1.0, pokeForce: 1.0 },
  dough: { softness: 75, bounce: 10, stiffnessBalance: 35, dampingRatio: 0.75, plasticity: 0.45, swingLock: 0.3, effectRadius: 45, waveSpeed: 20, gravity: -35, globalDeform: 1.0, pokeForce: 1.0 },
  rubberBall: { softness: 20, bounce: 95, stiffnessBalance: 60, dampingRatio: 0.22, plasticity: 0.0, swingLock: 0.0, effectRadius: 80, waveSpeed: 90, gravity: -35, globalDeform: 1.0, pokeForce: 1.5 },
  waterBalloon: { softness: 85, bounce: 20, stiffnessBalance: 30, dampingRatio: 0.65, plasticity: 0.0, swingLock: 0.0, effectRadius: 85, waveSpeed: 25, gravity: -35, globalDeform: 1.2, pokeForce: 1.3 },
  balloon: { softness: 15, bounce: 85, stiffnessBalance: 30, dampingRatio: 0.25, plasticity: 0.0, swingLock: 0.0, effectRadius: 90, waveSpeed: 80, gravity: -20, globalDeform: 0.9, pokeForce: 1.5 },
  rigidStone: { softness: 95, bounce: 5, stiffnessBalance: 90, dampingRatio: 0.8, plasticity: 0.0, swingLock: 0.8, effectRadius: 20, waveSpeed: 40, gravity: -35, globalDeform: 0.6, pokeForce: 0.3 },
  marshmallow: { softness: 80, bounce: 45, stiffnessBalance: 20, dampingRatio: 0.6, plasticity: 0.2, swingLock: 0.15, effectRadius: 70, waveSpeed: 15, gravity: -25, globalDeform: 1.15, pokeForce: 0.7 }
};

const MaterialPresets = {
  clearJelly: { transmission: 0.85, clearcoat: 0.6, roughness: 0.05, metalness: 0.0, ior: 1.33, thickness: 4.0, attenuationDistance: 2.0, attenuationColor: new THREE.Color('#ffe8ee'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  milkPudding: { transmission: 0.15, clearcoat: 0.8, roughness: 0.25, metalness: 0.0, ior: 1.45, thickness: 2.0, attenuationDistance: 0.8, attenuationColor: new THREE.Color('#fff2e0'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.1, sheenColor: new THREE.Color('#fff5eb'), sheenRoughness: 0.6 },
  caramel: { transmission: 0.3, clearcoat: 1.0, roughness: 0.15, metalness: 0.0, ior: 1.5, thickness: 3.0, attenuationDistance: 0.6, attenuationColor: new THREE.Color('#d4883a'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  frostedJelly: { transmission: 0.6, clearcoat: 0.3, roughness: 0.45, metalness: 0.0, ior: 1.4, thickness: 3.5, attenuationDistance: 1.5, attenuationColor: new THREE.Color('#f0e8ff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  glass: { transmission: 1.0, clearcoat: 1.0, roughness: 0.02, metalness: 0.0, ior: 1.5, thickness: 0.3, attenuationDistance: 5.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  carPaint: { transmission: 0.0, clearcoat: 1.0, roughness: 0.35, metalness: 0.85, ior: 1.5, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  silk: { transmission: 0.0, clearcoat: 0.0, roughness: 0.6, metalness: 0.0, ior: 1.4, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 1.0, sheenColor: new THREE.Color('#ffd9e8'), sheenRoughness: 0.35 },
  iridescent: { transmission: 0.75, clearcoat: 0.5, roughness: 0.05, metalness: 0.0, ior: 1.35, thickness: 2.5, attenuationDistance: 2.0, attenuationColor: new THREE.Color('#c8e6ff'), iridescence: 1.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  rubber: { transmission: 0.0, clearcoat: 0.05, roughness: 0.75, metalness: 0.0, ior: 1.45, thickness: 1.0, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 },
  ceramic: { transmission: 0.0, clearcoat: 0.9, roughness: 0.1, metalness: 0.0, ior: 1.55, thickness: 1.5, attenuationDistance: 1.0, attenuationColor: new THREE.Color('#ffffff'), iridescence: 0.0, iridescenceIOR: 1.3, sheen: 0.0, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.5 }
};

const ColorPresets = {
  strawberry: { colorBody: '#FFF0F3', colorTop: '#E5395D', colorEars: '#FFB6C1', attenuationColor: '#ff5b7f', gradientPos: 0.5, gradientRange: 0.3 },
  blueberry: { colorBody: '#EDF2FF', colorTop: '#4455C8', colorEars: '#B8C4E8', attenuationColor: '#5c70d4', gradientPos: 0.5, gradientRange: 0.3 },
  grape: { colorBody: '#F5EEFF', colorTop: '#7B3FA0', colorEars: '#D1C4E9', attenuationColor: '#9a55c8', gradientPos: 0.5, gradientRange: 0.3 },
  lemon: { colorBody: '#FFFDE8', colorTop: '#F9C80E', colorEars: '#FFF59D', attenuationColor: '#ffd633', gradientPos: 0.55, gradientRange: 0.35 },
  lime: { colorBody: '#F1FBE8', colorTop: '#7CB342', colorEars: '#C5E1A5', attenuationColor: '#95c94d', gradientPos: 0.5, gradientRange: 0.3 },
  peach: { colorBody: '#FFF3EC', colorTop: '#FF8A65', colorEars: '#FFCCBC', attenuationColor: '#ff9f7f', gradientPos: 0.5, gradientRange: 0.32 },
  watermelon: { colorBody: '#F0FFF4', colorTop: '#E8556D', colorEars: '#A5D6A7', attenuationColor: '#ff6d85', gradientPos: 0.65, gradientRange: 0.25 },
  mango: { colorBody: '#FFF9E6', colorTop: '#F59E0B', colorEars: '#FFD54F', attenuationColor: '#ffb627', gradientPos: 0.5, gradientRange: 0.3 },
  lychee: { colorBody: '#FFF5F7', colorTop: '#F48FB1', colorEars: '#F8BBD0', attenuationColor: '#f8a5c2', gradientPos: 0.5, gradientRange: 0.3 },
  mint: { colorBody: '#EBFFF9', colorTop: '#26A69A', colorEars: '#B2DFDB', attenuationColor: '#4dd0b8', gradientPos: 0.5, gradientRange: 0.3 },
  caramel: { colorBody: '#FFF4E0', colorTop: '#A0522D', colorEars: '#D2B48C', attenuationColor: '#c47a3d', gradientPos: 0.4, gradientRange: 0.4 },
  coffee: { colorBody: '#EFE7DE', colorTop: '#4E342E', colorEars: '#A1887F', attenuationColor: '#6d4c41', gradientPos: 0.45, gradientRange: 0.35 },
  chocolate: { colorBody: '#F0E4D0', colorTop: '#3E2723', colorEars: '#795548', attenuationColor: '#5d4037', gradientPos: 0.5, gradientRange: 0.3 },
  cream: { colorBody: '#FFFDF5', colorTop: '#F5E6C8', colorEars: '#FFE0B2', attenuationColor: '#ffe8b8', gradientPos: 0.55, gradientRange: 0.4 },
  matcha: { colorBody: '#F4F9EB', colorTop: '#689F38', colorEars: '#C5E1A5', attenuationColor: '#8bc34a', gradientPos: 0.5, gradientRange: 0.3 },
  taro: { colorBody: '#F3EFFF', colorTop: '#9575CD', colorEars: '#D1C4E9', attenuationColor: '#b39ddb', gradientPos: 0.5, gradientRange: 0.3 }
};

// ==========================================
// Three.js 场景初始化
// ==========================================
const container = document.getElementById('threeContainer');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#F8F3F5');

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 2000);
camera.position.set(0, 6, 15);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
});

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 5;
controls.maxDistance = 50;

scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const mainLight = new THREE.DirectionalLight(0xffffff, 3.0);
mainLight.position.set(5, 10, 7);
mainLight.castShadow = true;
scene.add(mainLight);
const backLight = new THREE.DirectionalLight(0xffffff, 4.0);
backLight.position.set(-5, 5, -10);
scene.add(backLight);
const bottomLight = new THREE.DirectionalLight(0xffe4e8, 2.0);
bottomLight.position.set(0, -5, 5);
scene.add(bottomLight);

const plateGeo = new THREE.CylinderGeometry(4.5, 4.5, 0.2, 64);
const plateMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
const plate = new THREE.Mesh(plateGeo, plateMat);
plate.position.y = -1.6;
plate.receiveShadow = true;
scene.add(plate);

const rangeRingGroup = new THREE.Group();
const _ringMatOuter = new THREE.MeshBasicMaterial({ color: 0xff7aa3, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const rangeRingOuter = new THREE.Mesh(new THREE.RingGeometry(0.96, 1.0, 64), _ringMatOuter);
rangeRingGroup.add(rangeRingOuter);
const _ringMatInner = new THREE.MeshBasicMaterial({ color: 0xffc4d6, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const rangeRingInner = new THREE.Mesh(new THREE.RingGeometry(0.49, 0.52, 64), _ringMatInner);
rangeRingGroup.add(rangeRingInner);
rangeRingGroup.renderOrder = 999;
rangeRingGroup.visible = false;
scene.add(rangeRingGroup);

const _ringNormal = new THREE.Vector3(0, 1, 0);
const _ringQuat = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);

let currentBody = null;

// ==========================================
// 软体物理类
// ==========================================
class SoftBody {
  constructor(meshEntries, autoScale = 1.0, startPos = new THREE.Vector3(0, 0, 0)) {
    this.group = new THREE.Group();
    this.baseScale = autoScale;
    this.physicsData = [];

    this.velocity = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.targetPos = new THREE.Vector3(0, -1000, 0);
    this.isDragging = false;
    this.jiggleTime = 0;

    this.swingPos = new THREE.Vector2(0, 0);
    this.swingVel = new THREE.Vector2(0, 0);

    this.rippleActive = false;
    this.rippleTime = 0;
    this.rippleStrength = 0;
    this.hitPoint = new THREE.Vector3(0, 1000, 0);
    this.waveFrontRadius = 0;
    this.waveFrontSpeed = 0;
    this.lastHitDepth = 0;

    this.plasticOffsets = [];

    this.squash = 0;
    this.squashVel = 0;
    this.wobblePos = new THREE.Vector3(0, 0, 0);
    this.wobbleVel = new THREE.Vector3(0, 0, 0);

    let combinedBox = new THREE.Box3();
    meshEntries.forEach(entry => {
      entry.geo.computeBoundingBox();
      combinedBox.union(entry.geo.boundingBox);
    });
    this.center = new THREE.Vector3();
    combinedBox.getCenter(this.center);
    
    this.bottomY = combinedBox.min.y - this.center.y;
    this.topY = combinedBox.max.y - this.center.y;
    this.heightRange = Math.max(0.1, this.topY - this.bottomY);

    meshEntries.forEach(entry => {
      let geo = entry.geo.clone();
      geo.translate(-this.center.x, -this.center.y, -this.center.z);

      const mesh = new THREE.Mesh(geo, entry.mat);
      mesh.castShadow = !entry.isFace;
      mesh.receiveShadow = !entry.isFace;
      if (entry.isFace) mesh.renderOrder = 10;

      this.group.add(mesh);
      const count = geo.attributes.position.count;
      this.physicsData.push({
        mesh: mesh,
        basePos: geo.attributes.position.array.slice(),
        baseNorm: geo.attributes.normal.array.slice(),
        displacements: new Float32Array(count),
        velocities: new Float32Array(count),
        count: count
      });
      this.plasticOffsets.push(new Float32Array(count));
    });

    this.group.position.copy(startPos);
    this.applyScaleAndHeight();
    scene.add(this.group);
    this.prevPos.copy(this.group.position);
  }

  applyScaleAndHeight() {
    const baseS = Config.puddingScale * this.baseScale;
    this.group.scale.setScalar(baseS);
    const box = new THREE.Box3().setFromObject(this.group);
    this.bottomY = box.min.y / this.group.scale.y;
    this.floorY = plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2 - this.bottomY * this.group.scale.y;

    if (!this.isDragging && this.group.position.y < this.floorY) {
      this.group.position.y = this.floorY;
      this.prevPos.copy(this.group.position);
    }
  }

  hit(worldPoint) {
    const localHit = this.group.worldToLocal(worldPoint.clone());
    this.hitPoint.copy(localHit);

    const box = new THREE.Box3().setFromObject(this.group);
    const size = new THREE.Vector3();
    box.getSize(size);
    const horizontalRadius = Math.max(size.x, size.z) / 2 / this.group.scale.x;
    const offsetX = this.hitPoint.x / horizontalRadius;
    const offsetZ = this.hitPoint.z / horizontalRadius;

    this.rippleTime = 0;
    this.rippleStrength = 0.55 * Config.pokeForce; // 【应用戳击力度到波纹】
    this.rippleActive = true;

    const R0 = (Config.effectRadius / 100) * 8.0;
    this.waveFrontRadius = R0 * 0.5;
    this.waveFrontSpeed = 8 + (400 - Config.softness * 1.5) * 0.02;

    // 【应用戳击力度到整体晃动】
    const impulse = 1.2 * (1 - Config.swingLock * 0.85) * Config.pokeForce;
    this.swingVel.x -= offsetX * impulse;
    this.swingVel.y -= offsetZ * impulse;

    if (Config.isFixed) {
      // 【应用戳击力度到下陷】
      this.velocity.y -= 1.5 * Config.pokeForce;
      this.lastHitDepth = 0.5;
    }
  }

  grab(worldPoint) {
    const localHit = this.group.worldToLocal(worldPoint.clone());
    this.hitPoint.copy(localHit);
    this.rippleActive = false;
    this.waveFrontRadius = 0;
    this.squash = 0;
    this.squashVel = 0;
  }

  update(dt) {
    const currentVel = this.group.position.clone().sub(this.prevPos).divideScalar(dt);
    this.prevPos.copy(this.group.position);
    this.velocity.copy(currentVel);

    if (!Config.isFixed) {
      if (this.isDragging) {
        const dx = this.targetPos.x - this.group.position.x;
        const dy = this.targetPos.y - this.group.position.y;
        const dz = this.targetPos.z - this.group.position.z;
        const k = 150, damp = 12;
        this.velocity.x += (dx * k - this.velocity.x * damp) * dt;
        this.velocity.y += (dy * k - this.velocity.y * damp) * dt;
        this.velocity.z += (dz * k - this.velocity.z * damp) * dt;
      } else {
        this.velocity.y += Config.gravity * dt;
        this.velocity.x *= 0.98;
        this.velocity.z *= 0.98;
        if (this.velocity.y < -50) this.velocity.y = -50;
      }

      this.group.position.addScaledVector(this.velocity, dt);

      if (this.group.position.y <= this.floorY) {
        this.group.position.y = this.floorY;
        if (this.velocity.y < -3.0) {
          this.velocity.y = -this.velocity.y * 0.35;
          this.velocity.x *= 0.5;
          this.velocity.z *= 0.5;
          
          const impact = Math.abs(this.velocity.y);
          this.squashVel -= impact * 0.12; 
          this.wobbleVel.y += impact * 0.8; 
          this.wobbleVel.x += (Math.random() - 0.5) * impact * 0.5;
          this.wobbleVel.z += (Math.random() - 0.5) * impact * 0.5;
          
          this.swingVel.x += (Math.random() - 0.5) * 3.0 * (1 - Config.swingLock);
          this.swingVel.y += (Math.random() - 0.5) * 3.0 * (1 - Config.swingLock);
          this.jiggleTime = 0.5;
        } else {
          this.velocity.set(0, 0, 0);
        }
      }
    }

    const balanceMult = 0.5 + (Config.stiffnessBalance / 50);
    let stiffness = (420 - Config.softness * 1.2) * balanceMult;
    let damping = (2 * Math.sqrt(stiffness)) * Config.dampingRatio;

    if (this.isDragging) {
      stiffness *= 0.4;
      damping *= 0.6;
    }

    const baseRadius = (Config.effectRadius / 100) * 8.0;
    // 【应用戳击力度到最大凹陷深度】
    const maxDepth = (Config.softness / 100) * 0.55 * Config.pokeForce; 

    let targetSquash = 0;
    if (this.isDragging) {
        const mouseYAboveFloor = this.targetPos.y - this.floorY;
        const baseStretch = THREE.MathUtils.clamp((mouseYAboveFloor - 3.5) * 0.02, 0.0, 0.15);
        const dragSpeedY = Math.abs(currentVel.y);
        const speedStretch = THREE.MathUtils.clamp(dragSpeedY * 0.04, 0.0, 0.45);
        targetSquash = baseStretch + speedStretch;
    } else if (!Config.isFixed) {
        targetSquash = THREE.MathUtils.clamp(-this.velocity.y * 0.015, -0.3, 0.6);
    }
    
    const squashK = 60;
    const squashDamp = 8;
    this.squashVel += (targetSquash - this.squash) * squashK * dt - this.squashVel * squashDamp * dt;
    this.squash += this.squashVel * dt;
    this.squash = THREE.MathUtils.clamp(this.squash, -0.4, 0.6);

    if (this.isDragging) {
        const maxImpulse = 8.0;
        this.wobbleVel.x -= THREE.MathUtils.clamp(currentVel.x * 0.5, -maxImpulse, maxImpulse);
        this.wobbleVel.z -= THREE.MathUtils.clamp(currentVel.z * 0.5, -maxImpulse, maxImpulse);
        this.wobbleVel.y -= THREE.MathUtils.clamp(currentVel.y * 0.2, -maxImpulse, maxImpulse);
    }
    const wobbleK = 35; 
    const wobbleDamp = 6;
    this.wobbleVel.x += (0 - this.wobblePos.x) * wobbleK * dt - this.wobbleVel.x * wobbleDamp * dt;
    this.wobbleVel.y += (0 - this.wobblePos.y) * wobbleK * dt - this.wobbleVel.y * wobbleDamp * dt;
    this.wobbleVel.z += (0 - this.wobblePos.z) * wobbleK * dt - this.wobbleVel.z * wobbleDamp * dt;
    this.wobblePos.addScaledVector(this.wobbleVel, dt);
    this.wobblePos.clampLength(0, 1.5);

    if (this.rippleActive) {
      this.rippleTime += dt;
      this.waveFrontRadius += this.waveFrontSpeed * dt;
      if (this.waveFrontRadius > baseRadius * 2.2 || this.rippleTime > 0.95) {
        this.rippleActive = false;
      }
    }

    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      const posAttr = data.mesh.geometry.attributes.position;
      const plastic = this.plasticOffsets[p];

      for (let i = 0; i < data.count; i++) {
        const i3 = i * 3;
        const bx = data.basePos[i3], by = data.basePos[i3 + 1], bz = data.basePos[i3 + 2];
        const nx = data.baseNorm[i3], ny = data.baseNorm[i3 + 1], nz = data.baseNorm[i3 + 2];

        const normY = THREE.MathUtils.clamp((by - this.bottomY) / this.heightRange, 0, 1);

        const dx = bx - this.hitPoint.x, dy = by - this.hitPoint.y, dz = bz - this.hitPoint.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        let targetDisp = 0;

        if (this.isDragging) {
          const dragSpeed = currentVel.length();
          const speedWeight = THREE.MathUtils.clamp((dragSpeed - 2.0) / 12.0, 0, 1.0);
          const pullActive = 0.1 + speedWeight;
          
          const dragRadius = baseRadius * 1.2;
          if (dist < dragRadius) {
            const distRatio = dist / dragRadius;
            const falloff = Math.exp(-distRatio * distRatio * 3.0); 
            targetDisp = maxDepth * 1.5 * falloff * pullActive * Config.globalDeform;
          }
        } else if (this.rippleActive) {
          const t = this.rippleTime;
          const omega = 22;
          const lambda = 4.5;
          const oscEnv = Math.sin(omega * t) * Math.exp(-lambda * t);
          const envScale = 1.4;
          const impactEnv = Math.max(0, oscEnv) * envScale;
          const overshootEnv = Math.max(0, -oscEnv) * envScale;

          const R = baseRadius;
          const r_inner = R * 0.50;
          const r_bulge = R * 0.90;
          const w_bulge = R * 0.32;

          if (impactEnv > 0.001) {
            if (dist < r_inner) {
              const u = dist / r_inner;
              const spatial = 0.5 + 0.5 * Math.cos(u * Math.PI);
              targetDisp -= maxDepth * spatial * impactEnv;
            }
            const du = dist - r_bulge;
            if (Math.abs(du) < w_bulge * 2.5) {
              const bulgeFalloff = Math.exp(-(du * du) / (2 * w_bulge * w_bulge));
              targetDisp += maxDepth * 0.45 * bulgeFalloff * impactEnv;
            }
          }

          if (overshootEnv > 0.001) {
            if (dist < r_inner) {
              const u = dist / r_inner;
              const spatial = 0.5 + 0.5 * Math.cos(u * Math.PI);
              targetDisp += maxDepth * 0.55 * spatial * overshootEnv;
            }
          }

          if (t > 0.04 && this.waveFrontRadius > r_inner) {
            const ringWidth = R * 0.30;
            const distToFront = Math.abs(dist - this.waveFrontRadius);
            if (distToFront < ringWidth) {
              const ringFalloff = Math.cos((distToFront / ringWidth) * Math.PI * 0.5);
              const ringEnv = Math.exp(-(t - 0.04) * 4.0);
              targetDisp += maxDepth * 0.35 * ringFalloff * ringEnv;
            }
          }

          if (t > 0.015) {
            const rippleRadius = R * 1.15;
            if (dist < rippleRadius) {
              const spatialFalloff = Math.cos((dist / rippleRadius) * Math.PI * 0.5);
              const rippleTimeEnv = Math.exp(-t * 3.2);
              const radialPhase = dist * 7.0 - t * 25.0;
              const radialWave = Math.sin(radialPhase);
              const jitterPhase = Math.sin(bx * 11.7 + by * 8.3 + bz * 13.1) * 1.8;
              const n1 = pseudoNoise(bx * 1.6, by * 1.6, bz * 1.6, t * 18 + jitterPhase);
              const n2 = pseudoNoise(bx * 3.1 + 5, by * 3.1 + 5, bz * 3.1 + 5, t * 26 - jitterPhase);
              const noiseVal = n1 * 0.65 + n2 * 0.45;
              const ringMod = 0.55 + 0.45 * radialWave;
              const rippleWeight = Math.max(impactEnv, overshootEnv * 0.7);
              const rippleAmp = maxDepth * 0.32;
              targetDisp += rippleAmp * spatialFalloff * rippleTimeEnv * rippleWeight * noiseVal * ringMod;
            }
          }
          targetDisp *= Config.globalDeform;
        }

        if (Config.plasticity > 0.001 && targetDisp !== 0) {
          plastic[i] += targetDisp * Config.plasticity * dt * 8.0;
          const plasticLimit = maxDepth * 0.6;
          plastic[i] = THREE.MathUtils.clamp(plastic[i], -plasticLimit, plasticLimit);
        }
        const effectiveTarget = targetDisp + plastic[i];
        const force = -stiffness * (data.displacements[i] - effectiveTarget) - damping * data.velocities[i];
        data.velocities[i] += force * dt;
        data.displacements[i] += data.velocities[i] * dt;
        
        const maxLimit = this.isDragging ? 2.5 : 1.8 * Config.pokeForce;
        data.displacements[i] = THREE.MathUtils.clamp(data.displacements[i], -maxLimit, maxLimit);

        const scaleY = 1.0 + this.squash;
        const scaleXZ = 1.0 / Math.sqrt(Math.max(0.1, scaleY));
        
        const stretchY = (by - this.bottomY) * (scaleY - 1.0);
        const stretchX = bx * (scaleXZ - 1.0);
        const stretchZ = bz * (scaleXZ - 1.0);

        const wWeight = normY * normY; 
        const wobbleX = this.wobblePos.x * wWeight;
        const wobbleY = this.wobblePos.y * wWeight;
        const wobbleZ = this.wobblePos.z * wWeight;

        posAttr.array[i3]     = bx + nx * data.displacements[i] + stretchX + wobbleX;
        posAttr.array[i3 + 1] = by + ny * data.displacements[i] + stretchY + wobbleY;
        posAttr.array[i3 + 2] = bz + nz * data.displacements[i] + stretchZ + wobbleZ;
      }
      posAttr.needsUpdate = true;
      data.mesh.geometry.computeVertexNormals();
    }

    let maxDisp = 0;
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      for (let i = 0; i < data.count; i++) {
        const d = Math.abs(data.displacements[i]);
        if (d > maxDisp) maxDisp = d;
      }
    }

    const swingFactor = 1 - Config.swingLock;
    const dispToSwing = 0.25 * swingFactor;
    const hitOffsetFactorX = THREE.MathUtils.clamp(this.hitPoint.x / 2.5, -1, 1);
    const hitOffsetFactorZ = THREE.MathUtils.clamp(this.hitPoint.z / 2.5, -1, 1);

    const swingTargetX = THREE.MathUtils.clamp(
      hitOffsetFactorX * maxDisp * dispToSwing + (this.isDragging ? currentVel.x * 0.08 * swingFactor : 0),
      -0.28, 0.28
    );
    const swingTargetZ = THREE.MathUtils.clamp(
      hitOffsetFactorZ * maxDisp * dispToSwing + (this.isDragging ? currentVel.z * 0.08 * swingFactor : 0),
      -0.28, 0.28
    );

    const swingK = 30;
    const swingDamp = 6.0;
    this.swingVel.x += (swingTargetX - this.swingPos.x) * swingK * dt - this.swingVel.x * swingDamp * dt;
    this.swingVel.y += (swingTargetZ - this.swingPos.y) * swingK * dt - this.swingVel.y * swingDamp * dt;

    this.swingPos.x += this.swingVel.x * dt;
    this.swingPos.y += this.swingVel.y * dt;

    this.swingPos.x = THREE.MathUtils.clamp(this.swingPos.x, -0.22, 0.22);
    this.swingPos.y = THREE.MathUtils.clamp(this.swingPos.y, -0.22, 0.22);

    this.group.rotation.z = this.swingPos.x;
    this.group.rotation.x = this.swingPos.y;
  }
}

function getMaterial(colorHex = null, isToon = false) {
  if (isToon) {
    return new THREE.MeshToonMaterial({
      color: colorHex || 0xffffff,
      vertexColors: !colorHex,
      clipShadows: true
    });
  } else {
    return new THREE.MeshPhysicalMaterial({
      color: colorHex || 0xffffff,
      vertexColors: !colorHex,
      roughness: Config.roughness,
      metalness: Config.metalness,
      clearcoat: Config.clearcoat,
      clearcoatRoughness: 0.05,
      transmission: Config.transmission,
      thickness: Config.thickness,
      ior: Config.ior,
      attenuationDistance: Config.attenuationDistance,
      attenuationColor: Config.attenuationColor.clone(),
      iridescence: Config.iridescence,
      iridescenceIOR: Config.iridescenceIOR,
      sheen: Config.sheen,
      sheenColor: Config.sheenColor.clone(),
      sheenRoughness: Config.sheenRoughness,
      side: THREE.FrontSide,
      clipShadows: true
    });
  }
}

function buildAnimal(type) {
  let allGeos = [];
  const h = 3.8 * Config.heightScale;
  const R = 3.2;
  const isToon = Config.styleType === 'toon';

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(R, 0, 0),
    new THREE.Vector3(R + 0.25, 0.1, 0),
    new THREE.Vector3(R + 0.1, 0.3, 0),
    new THREE.Vector3(R * 0.95, h * 0.4, 0),
    new THREE.Vector3(R * 0.75, h * 0.75, 0),
    new THREE.Vector3(R * 0.35, h * 0.96, 0),
    new THREE.Vector3(0, h, 0)
  ]);

  let bodyGeo = new THREE.LatheGeometry(curve.getPoints(128).map(v => new THREE.Vector2(v.x, v.y)), 128);
  const pos = bodyGeo.attributes.position;
  const bodyCols = [];

  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i);
    let t = Math.max(0, Math.min(1, y / h));
    let mixStart = Config.gradientPos - Config.gradientRange / 2;
    let mixEnd = Config.gradientPos + Config.gradientRange / 2;
    let range = mixEnd - mixStart;
    if (range < 0.01) range = 0.01;

    let mixT = (t - mixStart) / range;
    mixT = Math.max(0, Math.min(1, mixT));
    let smoothMixT = mixT * mixT * (3 - 2 * mixT);

    let c = new THREE.Color();
    c.lerpColors(Config.colorBody, Config.colorTop, smoothMixT);
    bodyCols.push(c.r, c.g, c.b);
  }
  bodyGeo.setAttribute('color', new THREE.Float32BufferAttribute(bodyCols, 3));
  allGeos.push(bodyGeo);

  const setEarColors = (geo) => {
    const count = geo.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = Config.colorEars.r;
      cols[i * 3 + 1] = Config.colorEars.g;
      cols[i * 3 + 2] = Config.colorEars.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  };

  if (type === 'codeBear') {
    let e1 = new THREE.SphereGeometry(0.8, 64, 64).translate(-1.8, h * 0.85, 0);
    let e2 = new THREE.SphereGeometry(0.8, 64, 64).translate(1.8, h * 0.85, 0);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeDog') {
    let e1 = new THREE.SphereGeometry(0.65, 64, 64);
    e1.scale(1.0, 1.8, 0.5).translate(-2.2, h * 0.65, 0.2).rotateZ(-0.3);
    let e2 = new THREE.SphereGeometry(0.65, 64, 64);
    e2.scale(1.0, 1.8, 0.5).translate(2.2, h * 0.65, 0.2).rotateZ(0.3);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeCat') {
    const shape = new THREE.Shape();
    shape.moveTo(-0.6, -0.2);
    shape.quadraticCurveTo(-0.9, 1.0, 0, 1.8);
    shape.quadraticCurveTo(0.9, 1.0, 0.6, -0.2);
    shape.lineTo(-0.6, -0.2);
    const extrudeSettings = { depth: 0.35, bevelEnabled: true, bevelSegments: 8, steps: 1, bevelSize: 0.08, bevelThickness: 0.08 };
    let catEarGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    catEarGeo.center();
    const earPos = catEarGeo.attributes.position;
    for (let i = 0; i < earPos.count; i++) {
      let y = earPos.getY(i);
      let z = earPos.getZ(i);
      earPos.setZ(i, z - Math.pow(y + 0.5, 2) * 0.15);
    }
    let e1 = catEarGeo.clone().translate(-1.4, h * 0.88, 0.2).rotateZ(0.2).rotateY(-0.1);
    let e2 = catEarGeo.clone().translate(1.4, h * 0.88, 0.2).rotateZ(-0.2).rotateY(0.1);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeRabbit') {
    let e1 = new THREE.SphereGeometry(0.5, 64, 64);
    e1.scale(1, 2.5, 0.6).translate(-1.0, h * 1.05, 0);
    let e2 = new THREE.SphereGeometry(0.5, 64, 64);
    e2.scale(1, 2.5, 0.6).translate(1.0, h * 1.05, 0);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codePanda') {
    let e1 = new THREE.SphereGeometry(0.62, 64, 64).translate(-1.75, h * 0.94, 0);
    let e2 = new THREE.SphereGeometry(0.62, 64, 64).translate(1.75, h * 0.94, 0);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codePig') {
    const shape = new THREE.Shape();
    shape.moveTo(-0.55, -0.15);
    shape.quadraticCurveTo(-0.7, 0.55, 0, 0.8);
    shape.quadraticCurveTo(0.7, 0.55, 0.55, -0.15);
    shape.lineTo(-0.55, -0.15);
    const extrudeSettings = { depth: 0.3, bevelEnabled: true, bevelSegments: 8, steps: 1, bevelSize: 0.07, bevelThickness: 0.07 };
    let pigEarGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    pigEarGeo.center();
    let e1 = pigEarGeo.clone().translate(-1.35, h * 0.82, 0.35).rotateZ(0.45).rotateX(-0.35);
    let e2 = pigEarGeo.clone().translate(1.35, h * 0.82, 0.35).rotateZ(-0.45).rotateX(-0.35);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeFox') {
    const shape = new THREE.Shape();
    shape.moveTo(-0.6, -0.3);
    shape.lineTo(0, 1.6);
    shape.lineTo(0.6, -0.3);
    shape.lineTo(-0.6, -0.3);
    const extrudeSettings = { depth: 0.3, bevelEnabled: true, bevelSegments: 8, steps: 1, bevelSize: 0.06, bevelThickness: 0.06 };
    let foxEarGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    foxEarGeo.center();
    let e1 = foxEarGeo.clone().translate(-1.5, h * 0.9, 0.15).rotateZ(0.18);
    let e2 = foxEarGeo.clone().translate(1.5, h * 0.9, 0.15).rotateZ(-0.18);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeMouse') {
    let e1 = new THREE.SphereGeometry(1.0, 64, 64);
    e1.scale(1.0, 1.0, 0.35).translate(-1.9, h * 0.88, 0);
    let e2 = new THREE.SphereGeometry(1.0, 64, 64);
    e2.scale(1.0, 1.0, 0.35).translate(1.9, h * 0.88, 0);
    setEarColors(e1); setEarColors(e2);
    allGeos.push(e1, e2);
  } else if (type === 'codeNoEar') {
    // 云朵团子
  }

  const normalizedGeos = allGeos.map(geo => {
    let g = geo.clone();
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    if (!g.attributes.color) {
      const count = g.attributes.position.count;
      const cols = new Float32Array(count * 3).fill(1.0);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
    g = g.toNonIndexed();
    return g;
  });

  let mergedGeo = mergeGeometries(normalizedGeos);
  if (!mergedGeo) return null;
  
  mergedGeo = mergeVertices(mergedGeo, 0.01); 
  mergedGeo.computeVertexNormals();

  let meshEntries = [];
  const bodyMat = getMaterial(null, isToon);
  meshEntries.push({ geo: mergedGeo, mat: bodyMat, isFace: false });

  if (Config.faceTexture) {
    const fw = 2.0 * Config.faceScale;
    const fh = 2.0 * Config.faceScale;
    const faceGeo = new THREE.PlaneGeometry(fw, fh, 32, 32);
    faceGeo.translate(Config.faceX * 1.5, h * 0.45 + Config.faceY * 1.5, 0);

    const raycaster = new THREE.Raycaster();
    const posAttr = faceGeo.attributes.position;
    const targetMesh = new THREE.Mesh(mergedGeo);
    mergedGeo.computeBoundingSphere();
    mergedGeo.computeBoundingBox();
    targetMesh.updateMatrixWorld();

    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i), py = posAttr.getY(i);
      raycaster.set(new THREE.Vector3(px, py, 10), new THREE.Vector3(0, 0, -1));
      const intersects = raycaster.intersectObject(targetMesh);

      if (intersects.length > 0 && intersects[0].face != null) {
        const hit = intersects[0];
        const nx = hit.face.normal.x, ny = hit.face.normal.y, nz = hit.face.normal.z;
        posAttr.setXYZ(i, hit.point.x + nx * 0.02, hit.point.y + ny * 0.02, hit.point.z + nz * 0.02 + 0.02);
      } else {
        posAttr.setXYZ(i, 0, 0, 0);
      }
    }
    faceGeo.computeVertexNormals();

    const faceMat = new THREE.MeshBasicMaterial({
      map: Config.faceTexture, transparent: true, depthWrite: false, side: THREE.DoubleSide
    });
    meshEntries.push({ geo: faceGeo, mat: faceMat, isFace: true });
  }

  let box = new THREE.Box3();
  meshEntries.forEach(e => { e.geo.computeBoundingBox(); box.union(e.geo.boundingBox); });
  const size = new THREE.Vector3(); box.getSize(size);
  const autoScale = 3.0 / (size.y || 1);

  let body = new SoftBody(meshEntries, autoScale);

  if (isToon) {
    body.physicsData.forEach(data => {
      if (!data.mesh.material.map) {
        const outlineMat = new THREE.MeshBasicMaterial({ color: Config.colorOutline, side: THREE.BackSide });
        const outlineMesh = new THREE.Mesh(data.mesh.geometry, outlineMat);
        const s = 1.0 + (Config.outlineThickness / 100);
        outlineMesh.scale.set(s, s, s);
        outlineMesh.visible = Config.outlineEnabled;
        outlineMesh.raycast = () => {};
        outlineMesh.userData.isOutline = true;
        data.mesh.add(outlineMesh);
      }
    });
  }
  return body;
}

function updateOutline() {
  if (!currentBody) return;
  currentBody.physicsData.forEach(data => {
    data.mesh.children.forEach(child => {
      if (child.userData.isOutline) {
        child.visible = Config.outlineEnabled && Config.styleType === 'toon';
        if (child.material) {
          child.material.color.copy(Config.colorOutline);
        }
        const s = 1.0 + (Config.outlineThickness / 100);
        child.scale.set(s, s, s);
      }
    });
  });
}

function clearBody() {
  if (currentBody) {
    scene.remove(currentBody.group);
    currentBody.group.traverse(c => { if (c.geometry) c.geometry.dispose(); });
    currentBody = null;
  }
}

function loadAnimal(type) {
  clearBody();
  let b = buildAnimal(type);
  if (b) currentBody = b;
}

function syncSlider(sliderId, valId, value) {
  const slider = document.getElementById(sliderId);
  const label = document.getElementById(valId);
  if (slider) slider.value = value;
  if (label) label.innerText = value;
}

function syncAllPhysicsUI() {
  syncSlider('sliderSoftness', 'valSoftness', Config.softness);
  syncSlider('sliderBounce', 'valBounce', Config.bounce);
  syncSlider('sliderStiffnessBalance', 'valStiffnessBalance', Config.stiffnessBalance);
  syncSlider('sliderRadius', 'valRadius', Config.effectRadius);
  syncSlider('sliderPokeForce', 'valPokeForce', Math.round(Config.pokeForce * 100));
  syncSlider('sliderWaveSpeed', 'valWaveSpeed', Config.waveSpeed);
  syncSlider('sliderGlobalDeform', 'valGlobalDeform', Math.round(Config.globalDeform * 100));
  syncSlider('sliderGravity', 'valGravity', Math.round(-Config.gravity));
  syncSlider('sliderDampingRatio', 'valDampingRatio', Math.round(Config.dampingRatio * 100));
  syncSlider('sliderPlasticity', 'valPlasticity', Math.round(Config.plasticity * 100));
  syncSlider('sliderSwingLock', 'valSwingLock', Math.round(Config.swingLock * 100));
}

function syncAllMaterialUI() {
  syncSlider('sliderTransmission', 'valTransmission', Math.round(Config.transmission * 100));
  syncSlider('sliderClearcoat', 'valClearcoat', Math.round(Config.clearcoat * 100));
  syncSlider('sliderRoughness', 'valRoughness', Math.round(Config.roughness * 100));
  syncSlider('sliderMetalness', 'valMetalness', Math.round(Config.metalness * 100));
  syncSlider('sliderIOR', 'valIOR', Math.round(Config.ior * 100));
  syncSlider('sliderThickness', 'valThickness', Math.round(Config.thickness * 10));
  syncSlider('sliderAttenuationDist', 'valAttenuationDist', Math.round(Config.attenuationDistance * 10));
  syncSlider('sliderIridescence', 'valIridescence', Math.round(Config.iridescence * 100));
  syncSlider('sliderIridescenceIOR', 'valIridescenceIOR', Math.round(Config.iridescenceIOR * 100));
  syncSlider('sliderSheen', 'valSheen', Math.round(Config.sheen * 100));
  syncSlider('sliderSheenRoughness', 'valSheenRoughness', Math.round(Config.sheenRoughness * 100));
  const ca = document.getElementById('colorAttenuation');
  if (ca) ca.value = '#' + Config.attenuationColor.getHexString();
  const cs = document.getElementById('colorSheen');
  if (cs) cs.value = '#' + Config.sheenColor.getHexString();
}

function syncAllColorUI() {
  const cb = document.getElementById('colorAnimalBody');
  if (cb) cb.value = '#' + Config.colorBody.getHexString();
  const ct = document.getElementById('colorAnimalTop');
  if (ct) ct.value = '#' + Config.colorTop.getHexString();
  const ce = document.getElementById('colorAnimalEars');
  if (ce) ce.value = '#' + Config.colorEars.getHexString();
  const ca = document.getElementById('colorAttenuation');
  if (ca) ca.value = '#' + Config.attenuationColor.getHexString();
  syncSlider('sliderGradientPos', 'valGradientPos', Math.round(Config.gradientPos * 100));
  syncSlider('sliderGradientRange', 'valGradientRange', Math.round(Config.gradientRange * 100));
}

function applyPhysicsPreset(key) {
  const p = PhysicsPresets[key];
  if (!p) return;
  Config.softness = p.softness;
  Config.bounce = p.bounce;
  Config.stiffnessBalance = p.stiffnessBalance;
  Config.dampingRatio = p.dampingRatio;
  Config.plasticity = p.plasticity;
  Config.swingLock = p.swingLock;
  Config.effectRadius = p.effectRadius;
  Config.pokeForce = p.pokeForce !== undefined ? p.pokeForce : 1.0;
  Config.waveSpeed = p.waveSpeed;
  Config.gravity = p.gravity;
  if (p.globalDeform !== undefined) Config.globalDeform = p.globalDeform;
  syncAllPhysicsUI();
}

function applyMaterialToCurrent() {
  if (!currentBody) return;
  currentBody.physicsData.forEach(data => {
    const m = data.mesh.material;
    if (m && m.isMeshPhysicalMaterial) {
      m.roughness = Config.roughness;
      m.metalness = Config.metalness;
      m.clearcoat = Config.clearcoat;
      m.transmission = Config.transmission;
      m.ior = Config.ior;
      m.thickness = Config.thickness;
      m.attenuationDistance = Config.attenuationDistance;
      m.attenuationColor.copy(Config.attenuationColor);
      m.iridescence = Config.iridescence;
      m.iridescenceIOR = Config.iridescenceIOR;
      m.sheen = Config.sheen;
      m.sheenColor.copy(Config.sheenColor);
      m.sheenRoughness = Config.sheenRoughness;
      m.needsUpdate = true;
    }
  });
}

function applyMaterialPreset(key) {
  const m = MaterialPresets[key];
  if (!m) return;
  Config.transmission = m.transmission;
  Config.clearcoat = m.clearcoat;
  Config.roughness = m.roughness;
  Config.metalness = m.metalness;
  Config.ior = m.ior;
  Config.thickness = m.thickness;
  Config.attenuationDistance = m.attenuationDistance;
  Config.attenuationColor.copy(m.attenuationColor);
  Config.iridescence = m.iridescence || 0.0;
  Config.iridescenceIOR = m.iridescenceIOR || 1.3;
  Config.sheen = m.sheen || 0.0;
  if (m.sheenColor) Config.sheenColor.copy(m.sheenColor);
  Config.sheenRoughness = m.sheenRoughness !== undefined ? m.sheenRoughness : 0.5;
  syncAllMaterialUI();
  applyMaterialToCurrent();
}

function applyColorPreset(key) {
  const p = ColorPresets[key];
  if (!p) return;
  Config.colorBody.set(p.colorBody);
  Config.colorTop.set(p.colorTop);
  Config.colorEars.set(p.colorEars);
  Config.attenuationColor.set(p.attenuationColor);
  Config.gradientPos = p.gradientPos;
  Config.gradientRange = p.gradientRange;

  syncAllColorUI();
  loadAnimal(document.getElementById('modelSelect').value);
  applyMaterialToCurrent();
}

function bindSlider(id, valId, configKey, isRebuild = false, transform = (v) => v) {
  const slider = document.getElementById(id);
  const valLabel = document.getElementById(valId);
  if (!slider) return;
  slider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    if (valLabel) valLabel.innerText = val;
    Config[configKey] = transform(val);

    if (configKey === 'puddingScale' || configKey === 'plateScale') {
      if (configKey === 'plateScale') plate.scale.set(val / 100, 1, val / 100);
      if (currentBody) currentBody.applyScaleAndHeight();
    } else if (isRebuild && currentBody) {
      loadAnimal(document.getElementById('modelSelect').value);
    }
  });
}

function bindMaterialSlider(id, valId, matKey, transform = v => v) {
  const slider = document.getElementById(id);
  const valLabel = document.getElementById(valId);
  if (!slider) return;
  slider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    if (valLabel) valLabel.innerText = val;
    Config[matKey] = transform(val);
    applyMaterialToCurrent();
  });
}

bindSlider('sliderPuddingScale', 'valPuddingScale', 'puddingScale', false, v => v / 100);
bindSlider('sliderHeightScale', 'valHeightScale', 'heightScale', true, v => v / 100);
bindSlider('sliderPlateScale', 'valPlateScale', 'plateScale', false, v => v / 100);

bindSlider('sliderSoftness', 'valSoftness', 'softness');
bindSlider('sliderStiffnessBalance', 'valStiffnessBalance', 'stiffnessBalance');
bindSlider('sliderRadius', 'valRadius', 'effectRadius');
bindSlider('sliderPokeForce', 'valPokeForce', 'pokeForce', false, v => v / 100); // 新增绑定
bindSlider('sliderBounce', 'valBounce', 'bounce');
bindSlider('sliderDampingRatio', 'valDampingRatio', 'dampingRatio', false, v => v / 100);
bindSlider('sliderWaveSpeed', 'valWaveSpeed', 'waveSpeed');
bindSlider('sliderGlobalDeform', 'valGlobalDeform', 'globalDeform', false, v => v / 100);
bindSlider('sliderGravity', 'valGravity', 'gravity', false, v => -v);
bindSlider('sliderPlasticity', 'valPlasticity', 'plasticity', false, v => v / 100);
bindSlider('sliderSwingLock', 'valSwingLock', 'swingLock', false, v => v / 100);

bindSlider('sliderGradientPos', 'valGradientPos', 'gradientPos', true, v => v / 100);
bindSlider('sliderGradientRange', 'valGradientRange', 'gradientRange', true, v => v / 100);
bindSlider('sliderFaceScale', 'valFaceScale', 'faceScale', true, v => v / 100);
bindSlider('sliderFaceX', 'valFaceX', 'faceX', true, v => v / 100);
bindSlider('sliderFaceY', 'valFaceY', 'faceY', true, v => v / 100);

bindMaterialSlider('sliderTransmission', 'valTransmission', 'transmission', v => v / 100);
bindMaterialSlider('sliderClearcoat', 'valClearcoat', 'clearcoat', v => v / 100);
bindMaterialSlider('sliderRoughness', 'valRoughness', 'roughness', v => v / 100);
bindMaterialSlider('sliderMetalness', 'valMetalness', 'metalness', v => v / 100);
bindMaterialSlider('sliderIOR', 'valIOR', 'ior', v => v / 100);
bindMaterialSlider('sliderThickness', 'valThickness', 'thickness', v => v / 10);
bindMaterialSlider('sliderAttenuationDist', 'valAttenuationDist', 'attenuationDistance', v => v / 10);
bindMaterialSlider('sliderIridescence', 'valIridescence', 'iridescence', v => v / 100);
bindMaterialSlider('sliderIridescenceIOR', 'valIridescenceIOR', 'iridescenceIOR', v => v / 100);
bindMaterialSlider('sliderSheen', 'valSheen', 'sheen', v => v / 100);
bindMaterialSlider('sliderSheenRoughness', 'valSheenRoughness', 'sheenRoughness', v => v / 100);

document.getElementById('colorAttenuation').addEventListener('input', (e) => {
  Config.attenuationColor.set(e.target.value);
  applyMaterialToCurrent();
});
document.getElementById('colorSheen').addEventListener('input', (e) => {
  Config.sheenColor.set(e.target.value);
  applyMaterialToCurrent();
});

document.getElementById('toggleOutline').addEventListener('change', (e) => {
  Config.outlineEnabled = e.target.checked;
  updateOutline();
});

document.getElementById('colorOutline').addEventListener('input', (e) => {
  Config.colorOutline.set(e.target.value);
  updateOutline();
});

document.getElementById('sliderOutlineThickness').addEventListener('input', (e) => {
  const val = parseInt(e.target.value);
  document.getElementById('valOutlineThickness').innerText = val;
  Config.outlineThickness = val;
  updateOutline();
});

document.getElementById('modelSelect').addEventListener('change', (e) => loadAnimal(e.target.value));

document.getElementById('presetPhysicsState').addEventListener('change', (e) => {
  Config.isFixed = (e.target.value === 'fixed');
  if (currentBody) currentBody.velocity.set(0, 0, 0);
});

document.getElementById('presetStyle').addEventListener('change', (e) => {
  Config.styleType = e.target.value;
  loadAnimal(document.getElementById('modelSelect').value);
});

document.getElementById('physicsPreset').addEventListener('change', (e) => {
  if (e.target.value) applyPhysicsPreset(e.target.value);
});

document.getElementById('materialPreset').addEventListener('change', (e) => {
  if (e.target.value) applyMaterialPreset(e.target.value);
});

document.getElementById('colorPreset').addEventListener('change', (e) => {
  if (e.target.value) applyColorPreset(e.target.value);
});

document.getElementById('colorAnimalBody').addEventListener('input', (e) => {
  Config.colorBody.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});
document.getElementById('colorAnimalTop').addEventListener('input', (e) => {
  Config.colorTop.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});
document.getElementById('colorAnimalEars').addEventListener('input', (e) => {
  Config.colorEars.set(e.target.value);
  loadAnimal(document.getElementById('modelSelect').value);
});

document.getElementById('presetExpression').addEventListener('change', (e) => {
  const filename = e.target.value;
  if (!filename) return;
  const url = `./emotion/${filename}`;
  new THREE.TextureLoader().load(url, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    Config.faceTexture = tex;
    dynamicFaceStatusKey = 'face_status_preset';
    document.getElementById('faceUploadStatus').innerText = t(dynamicFaceStatusKey);
    loadAnimal(document.getElementById('modelSelect').value);
  }, undefined, () => { alert(`找不到文件: ${url}`); });
});

document.getElementById('faceUpload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  new THREE.TextureLoader().load(URL.createObjectURL(file), (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    Config.faceTexture = tex;
    dynamicFaceStatusKey = 'face_status_local';
    document.getElementById('faceUploadStatus').innerText = t(dynamicFaceStatusKey);
    loadAnimal(document.getElementById('modelSelect').value);
  });
});

document.getElementById('langSelect').addEventListener('change', (e) => {
  updateLanguage(e.target.value);
});

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane();
const dragOffset = new THREE.Vector3();
let isDragging = false;

function updateRangeIndicator() {
  if (isDragging || !currentBody) {
    rangeRingGroup.visible = false;
    return;
  }
  const allMeshes = [];
  currentBody.physicsData.forEach(d => {
    if (!d.mesh.material.map) allMeshes.push(d.mesh);
  });
  
  const intersects = raycaster.intersectObjects(allMeshes, false);
  if (intersects.length === 0) { rangeRingGroup.visible = false; return; }

  const hit = intersects[0];
  if (hit.face) {
    _ringNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
    _ringQuat.setFromUnitVectors(_zAxis, _ringNormal);
    rangeRingGroup.quaternion.copy(_ringQuat);
  } else {
    _ringNormal.set(0, 1, 0);
  }

  const localRadius = (Config.effectRadius / 100) * 8.0;
  const worldRadius = localRadius * currentBody.group.scale.x;

  rangeRingGroup.position.copy(hit.point).addScaledVector(_ringNormal, 0.03 * currentBody.group.scale.x);
  rangeRingGroup.scale.setScalar(worldRadius);
  rangeRingGroup.visible = true;
}

container.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !currentBody) return;
  rangeRingGroup.visible = false;

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  const allMeshes = [];
  currentBody.physicsData.forEach(d => allMeshes.push(d.mesh));
  const intersects = raycaster.intersectObjects(allMeshes);

  if (intersects.length > 0) {
    if (!Config.isFixed) {
      isDragging = true;
      currentBody.isDragging = true;
      controls.enabled = false;

      const cameraDir = new THREE.Vector3();
      camera.getWorldDirection(cameraDir);
      dragPlane.setFromNormalAndCoplanarPoint(cameraDir, intersects[0].point);

      dragOffset.copy(currentBody.group.position).sub(intersects[0].point);
      currentBody.velocity.set(0, 0, 0);
      currentBody.grab(intersects[0].point);
    } else {
      currentBody.hit(intersects[0].point);
    }
  }
});

container.addEventListener('pointermove', (e) => {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  updateRangeIndicator();

  if (!isDragging || !currentBody) return;

  const intersectPlane = new THREE.Vector3();
  let dragDamp = e.pointerType === 'touch' ? 0.5 : 1.0;

  if (raycaster.ray.intersectPlane(dragPlane, intersectPlane)) {
    const target = intersectPlane.add(dragOffset);
    currentBody.targetPos.lerp(target, dragDamp);

    if (currentBody.targetPos.distanceTo(currentBody.group.position) > 15) {
      currentBody.targetPos.copy(currentBody.group.position).add(
        currentBody.targetPos.clone().sub(currentBody.group.position).normalize().multiplyScalar(15)
      );
    }
  }
});

container.addEventListener('pointerleave', () => {
  rangeRingGroup.visible = false;
});

container.addEventListener('pointerup', () => {
  if (isDragging && currentBody) {
    isDragging = false;
    currentBody.isDragging = false;
    controls.enabled = true;
    currentBody.targetPos.set(0, -1000, 0);
  }
  rangeRingGroup.visible = false;
});

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (currentBody) currentBody.update(dt);
  controls.update();
  renderer.render(scene, camera);
});

// ==========================================
// 手机端菜单交互逻辑
// ==========================================
const mobileMenuBtn = document.getElementById('mobileMenuBtn');
const closeMenuBtn = document.getElementById('closeMenuBtn');
const mobileBackdrop = document.getElementById('mobileBackdrop');
const uiPanel = document.getElementById('ui');

function toggleMobileMenu(open) {
  if (open) {
    uiPanel.classList.add('mobile-open');
    mobileBackdrop.classList.add('mobile-open');
  } else {
    uiPanel.classList.remove('mobile-open');
    mobileBackdrop.classList.remove('mobile-open');
  }
}

if (mobileMenuBtn) {
  mobileMenuBtn.addEventListener('click', () => toggleMobileMenu(true));
}
if (closeMenuBtn) {
  closeMenuBtn.addEventListener('click', () => toggleMobileMenu(false));
}
if (mobileBackdrop) {
  mobileBackdrop.addEventListener('click', () => toggleMobileMenu(false));
}

// 初始化语言和模型
document.getElementById('langSelect').value = currentLang;
updateLanguage(currentLang);
loadAnimal('codeBear');