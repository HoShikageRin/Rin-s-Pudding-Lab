import * as THREE from 'three';
import { ROOM, WINDOW } from './scene.room.config.js';
import { CurtainRigidRig } from './scene.curtain.rig.js';
import { createCurtainTieback } from './scene.curtain.tieback.js';
import { createCurtainPelmet } from './scene.curtain.pelmet.js';
import { linearMipmap } from './tex.filters.js';
import { bindHeightBump } from './scene.bump.js';

/**
 * 窗帘：挂在窗洞内侧的软萌两片式，可开可合。
 *
 *   · 布料贴图走 assets/textures/Curtains.webp（颜色）、Curtains_normal.webp（法线）、
 *     Curtains_roughness.webp（粗糙度），三张都是用户提供的布料照片；
 *   · 两片帘各自是一张会变形的网格：合上时摊平盖住窗洞，拉开时往两侧收拢、
 *     褶子变深，中间露出整扇窗；
 *   · 开合由 setClosed() 驱动，update() 返回 0（全开）~ 1（全合）的遮挡系数，
 *     房间光和窗外焦散都拿它做衰减，拉上窗帘屋里就真的会暗下来。
 */

const ROD_Y = WINDOW.y + WINDOW.height / 2 + 0.42;
const PANEL_TOP = ROD_Y - 0.03;
const PANEL_BOTTOM = WINDOW.y - WINDOW.height / 2 - 0.44;
const PANEL_H = PANEL_TOP - PANEL_BOTTOM;
const ROD_HALF = WINDOW.width / 2 + 0.42;
// Keep the complete sheet, pleats and tieback returns in front of the sill.
// A common half-space also protects triangles spanning adjacent rigid chains.
const CURTAIN_CLEARANCE_Z = ROOM.backZ + WINDOW.sillDepth - WINDOW.sillInset + .10;
const CURTAIN_Z = CURTAIN_CLEARANCE_Z + .24;
const CLOSED_W = ROD_HALF + 0.06;
const OPEN_W = 0.78;
const U_SEG = 48;
const V_SEG = 22;
const FOLDS = 3;

// ---- 逐顶点法线的无分配实现 ----
// 布料每帧都在变形，所以每帧都要重算法线。three 的
// BufferGeometry.computeVertexNormals() 内部对每个角点都要 new 一个 Vector3
// （Vector3.fromBufferAttribute），两片帘子一帧就是上万个临时对象，
// 既慢又是浏览器垃圾回收的主要来源。下面这段是同一套算法：
// 逐三角面求 (C-B)×(A-B) 的面积加权叉积、累加到三个顶点、最后归一化，
// 只是全程标量运算、复用一块 Float64Array 累加器，一个对象都不分配。
let _normalAccum = new Float64Array(0);
function computeGridNormals(geometry) {
  const pos = geometry.attributes.position.array;
  const normal = geometry.attributes.normal;
  const nrm = normal.array;
  const index = geometry.index.array;
  const vertices = pos.length / 3;
  if (_normalAccum.length < vertices * 3) _normalAccum = new Float64Array(vertices * 3);
  const acc = _normalAccum;
  acc.fill(0, 0, vertices * 3);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const abx = pos[a] - pos[b], aby = pos[a + 1] - pos[b + 1], abz = pos[a + 2] - pos[b + 2];
    const cbx = pos[c] - pos[b], cby = pos[c + 1] - pos[b + 1], cbz = pos[c + 2] - pos[b + 2];
    const nx = cby * abz - cbz * aby;
    const ny = cbz * abx - cbx * abz;
    const nz = cbx * aby - cby * abx;
    acc[a] += nx; acc[a + 1] += ny; acc[a + 2] += nz;
    acc[b] += nx; acc[b + 1] += ny; acc[b + 2] += nz;
    acc[c] += nx; acc[c + 1] += ny; acc[c + 2] += nz;
  }
  for (let v = 0, j = 0; v < vertices; v++, j += 3) {
    const x = acc[j], y = acc[j + 1], z = acc[j + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len > 0) { nrm[j] = x / len; nrm[j + 1] = y / len; nrm[j + 2] = z / len; }
    else { nrm[j] = 0; nrm[j + 1] = 0; nrm[j + 2] = 0; }
  }
  normal.needsUpdate = true;
}

function panelGeometry() {
  const geo = new THREE.BufferGeometry();
  const verts = (U_SEG + 1) * (V_SEG + 1);
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(verts * 2), 2));
  // 褶子的明暗写进顶点色：布料在折进去的地方略深一点，摊平了也不会是塑料片
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  const uv = geo.attributes.uv.array;
  const color = geo.attributes.color.array;
  for (let iv = 0; iv <= V_SEG; iv++) {
    for (let iu = 0; iu <= U_SEG; iu++) {
      const i = iv * (U_SEG + 1) + iu;
      const u = iu / U_SEG;
      const v = iv / V_SEG;
      // Square source tile maps to equal fabric distances in both directions.
      // Crop a smaller part of the supplied dense print to enlarge each motif.
      const tileSize = PANEL_H / .62;
      uv[i * 2] = .18 + u * CLOSED_W / tileSize;
      uv[i * 2 + 1] = .14 + (1 - v) * PANEL_H / tileSize;
      // 上下各一条窄边当滚边：贴图上再叠一点粉，收边看着是缝出来的
      const trim = v < 0.035 || v > 0.955;
      // 贴图自己已经带褶面明暗，这里只补一点点顶点色，避免和法线/贴图叠成脏印
      const shade = 0.96 + 0.04 * Math.cos(u * FOLDS * Math.PI * 2);
      color[i * 3] = shade * (trim ? 0.99 : 1);
      color[i * 3 + 1] = shade * (trim ? 0.84 : 1);
      color[i * 3 + 2] = shade * (trim ? 0.88 : 1);
    }
  }
  const index = [];
  for (let iv = 0; iv < V_SEG; iv++) {
    for (let iu = 0; iu < U_SEG; iu++) {
      const a = iv * (U_SEG + 1) + iu;
      const b = a + 1;
      const c = a + U_SEG + 1;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  geo.setIndex(index);
  return geo;
}

export function createCurtains({ parent, basePath = './assets/textures/', physicsSegments = 7 } = {}) {
  const group = new THREE.Group();
  group.name = 'windowCurtains';
  const materials = [];
  const textures = [];

  // 布料贴图：用户提供的三张（颜色 / 法线 / 粗糙度），放在 assets/textures/ 下。
  // 三张图共用同一套等比例布料 UV，保持花纹、法线和粗糙度对齐。
  const loader = new THREE.TextureLoader();
  const map = linearMipmap(loader.load(basePath + 'Curtains.webp'));
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = linearMipmap(loader.load(basePath + 'Curtains_normal.webp'));
  const roughnessMap = linearMipmap(loader.load(basePath + 'Curtains_roughness.webp'));
  for (const tex of [map, normalMap, roughnessMap]) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    // Use one tile per full panel height; the supplied fabric motif stays readable.
    tex.repeat.set(1, 1);
    tex.anisotropy = 8;
    // 布料斜着挂、褶子又密：不开 mipmap 远处会闪，显式打开三线性 mipmap。
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    textures.push(tex);
  }

  const fabricMat = new THREE.MeshStandardNodeMaterial({
    map,
    normalMap,
    roughnessMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    vertexColors: true,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  // 布料的 *_bump 高度图：绗缝的凹凸靠它，法线贴图仍负责花纹的方向细节。
  // 必须等图片真正解码完再挂到材质上：TextureNode 在 image 还是 null 时绑定会崩。
  const bumpTex = loader.load(basePath + 'Curtains_bump.webp', (loaded) => {
    linearMipmap(loaded);
    loaded.colorSpace = THREE.NoColorSpace;
    loaded.wrapS = loaded.wrapT = THREE.RepeatWrapping;
    loaded.repeat.set(1, 1);
    bindHeightBump(fabricMat, loaded, 0.07);
  });
  bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(1, 1);
  linearMipmap(bumpTex);
  textures.push(bumpTex);
  materials.push(fabricMat);

  const trimMat = new THREE.MeshStandardNodeMaterial({ color: 0xe9c2cf, roughness: 0.42, metalness: 0.04 });
  const goldMat = new THREE.MeshStandardNodeMaterial({ color: 0xf0d094, roughness: 0.30, metalness: 0.12, emissive: 0x3a2c12, emissiveIntensity: 0.25 });
  materials.push(trimMat, goldMat);

  // 帘杆 + 两端的圆头，横在窗洞上沿
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, ROD_HALF * 2 + 0.42, 12, 1), trimMat);
  rod.rotation.z = Math.PI / 2;
  rod.position.set(WINDOW.x, ROD_Y, CURTAIN_Z);
  rod.castShadow = true;
  group.add(rod);
  for (const side of [-1, 1]) {
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 10), goldMat);
    finial.position.set(WINDOW.x + side * (ROD_HALF + 0.21), ROD_Y, CURTAIN_Z);
    finial.castShadow = true;
    group.add(finial);
    // 杆两头的墙托，别让帘杆像悬空的棍子
    const bracketDepth = CURTAIN_Z - ROOM.backZ;
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, bracketDepth), trimMat);
    bracket.position.set(WINDOW.x + side * (ROD_HALF + 0.12), ROD_Y, ROOM.backZ + bracketDepth / 2);
    group.add(bracket);
  }

  const pelmet=createCurtainPelmet({x:WINDOW.x,y:ROD_Y,z:CURTAIN_Z,wallZ:ROOM.backZ,halfWidth:ROD_HALF});
  group.add(pelmet.group);
  materials.push(...pelmet.materials);

  const panels = [];
  for (const side of [-1, 1]) {
    const geometry = panelGeometry();
    const mesh = new THREE.Mesh(geometry, fabricMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 两片帘子错开一点 z：合上时中间交叠，不错开会在交叠处闪
    mesh.position.z = side * 0.018;
    mesh.frustumCulled = false;
    group.add(mesh);
    const tieback = createCurtainTieback();
    group.add(tieback.group);
    const rig = new CurtainRigidRig({columns:13,segments:Math.max(3,Math.min(12,Math.round(physicsSegments)||7)),height:PANEL_H,
      anchorX:WINDOW.x+side*ROD_HALF,side,top:PANEL_TOP,z:CURTAIN_Z,
      openWidth:OPEN_W,closedWidth:CLOSED_W,
      minZ:side<0?CURTAIN_CLEARANCE_Z-mesh.position.z:CURTAIN_Z-.002,
      maxZ:side<0?CURTAIN_Z+.002:Infinity,depthSide:side});
    panels.push({side,geometry,mesh,tieback,rig});
  }

  let closed = false;
  let amount = 0;          // 0 全开 → 1 全合
  const motionPreference = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let disposed = false;

  const pos = new THREE.Vector3();
  const apertureState = {z:CURTAIN_Z,rects:[],bands:[]};

  function rebuild() {
    for (const panel of panels) {
      const attr = panel.geometry.attributes.position;
      for (let iv=0;iv<=V_SEG;iv++) for (let iu=0;iu<=U_SEG;iu++) {
        panel.rig.sample(iu/U_SEG,iv/V_SEG,pos);
        attr.setXYZ(iv*(U_SEG+1)+iu,pos.x,pos.y,pos.z);
      }
      // UVs are authored once in panelGeometry(). Keep them fixed while the
      // rigid cloth moves; recomputing them from live fold lengths makes the
      // fabric print swim across the surface during every frame of motion.
      attr.needsUpdate=true;
      // 无分配法线（等价于 computeVertexNormals，见文件头的说明）
      computeGridNormals(panel.geometry);
      // 两片帘子都是 frustumCulled=false（见建 mesh 时），包围球从不参与剔除，
      // 每帧重建它只是纯开销；阴影 / 射线也走 castShadow + frustumCulled=false。
      panel.tieback.group.position.copy(panel.mesh.position);
      panel.tieback.update(panel.geometry,1-amount,panel.side);
    }
    // Use the rendered inner hem, including each row's lag and sway. Bands
    // interpolate between hem vertices rather than jumping with the rail target.
    apertureState.rects.length = 0;
    apertureState.bands.length = 0;
    const left = panels[0].geometry.attributes.position;
    const right = panels[1].geometry.attributes.position;
    for (let row=0; row<V_SEG; row++) {
      const topIndex=row*(U_SEG+1)+U_SEG;
      const bottomIndex=(row+1)*(U_SEG+1)+U_SEG;
      const top=left.getY(topIndex), bottom=left.getY(bottomIndex);
      const leftTop=left.getX(topIndex), leftBottom=left.getX(bottomIndex);
      const rightTop=right.getX(topIndex), rightBottom=right.getX(bottomIndex);
      if (Math.max(rightTop-leftTop,rightBottom-leftBottom)<=0) continue;
      apertureState.bands.push([bottom,top,leftBottom,rightBottom,leftTop,rightTop]);
      apertureState.rects.push([Math.min(leftBottom,leftTop),Math.max(rightBottom,rightTop),bottom,top]);
    }
  }

  function setClosed(value) {
    closed=Boolean(value);
    for(const panel of panels) panel.rig.setClosed(closed);
  }

  function update(dt) {
    if(disposed)return amount;
    for(const panel of panels)panel.rig.update(dt,motionPreference?.matches);
    amount=panels[0].rig.cover;
    rebuild();
    return amount;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const panel of panels) panel.tieback.dispose();
    group.traverse(object => { object.geometry?.dispose(); });
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
  }

  parent.add(group);
  rebuild();
  return { group, materials, textures, aperture:apertureState, setClosed, update, dispose, get cover() { return amount; }, get closed() { return closed; }, rigs:panels.map(p=>p.rig) };
}
