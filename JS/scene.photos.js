/** Original family portraits, mounted flush to three room walls. */
import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM } from './scene.room.config.js';

// Dimensions refer to the visible print; every supplied portrait retains its 3:4 ratio.
export const PHOTO_LAYOUT = [
  { name: 'cream', file: 'pudding-family-cream.webp', wall: 'back', position: [6.85, 2.65, ROOM.backZ], yaw: 0, width: 1.14, height: 1.52, color: 0xfff0dc, ribbon: 0xe6abc1 },
  { name: 'strawberry', file: 'pudding-family-strawberry.webp', wall: 'left', position: [-ROOM.halfX, 3.65, -2.15], yaw: Math.PI / 2, width: 1.29, height: 1.72, color: 0xe7acc4, ribbon: 0xf1dfba },
  { name: 'friends', file: 'pudding-family-friends.webp', wall: 'right', position: [ROOM.halfX, 3.55, 2.85], yaw: -Math.PI / 2, width: 1.26, height: 1.68, color: 0xc9b6dc, ribbon: 0xeeb5c9 },
];

function roundedPath(path, w, h, r) {
  const x = -w / 2, y = -h / 2;
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y);
  path.quadraticCurveTo(x + w, y, x + w, y + r);
  path.lineTo(x + w, y + h - r);
  path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  path.lineTo(x + r, y + h);
  path.quadraticCurveTo(x, y + h, x, y + h - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  path.closePath();
  return path;
}

function addPart(parts, geometry, transform, color, position = [0, 0, 0], scale = [1, 1, 1], roll = 0) {
  const local = new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll), new THREE.Vector3(...scale));
  geometry.applyMatrix4(local.premultiply(transform));
  const c = new THREE.Color(color);
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Extruded rings and spheres use different indexing; normalize before merging.
  const mergedPart = geometry.index ? geometry.toNonIndexed() : geometry;
  if (mergedPart !== geometry) geometry.dispose();
  if (local.determinant() < 0) {
    // Mirrored ribbon halves must retain outward triangle winding.
    for (const attribute of Object.values(mergedPart.attributes)) {
      for (let v = 0; v < attribute.count; v += 3) for (let c = 0; c < attribute.itemSize; c++) {
        const a = (v + 1) * attribute.itemSize + c, b = (v + 2) * attribute.itemSize + c;
        const value = attribute.array[a]; attribute.array[a] = attribute.array[b]; attribute.array[b] = value;
      }
    }
  }
  parts.push(mergedPart);
}

async function loadPhoto(loader, url, anisotropy) {
  const texture = linearMipmap(await loader.loadAsync(url));
  // ImageLoader's load event is followed by decode before these textures can enter a frame.
  if (typeof texture.image?.decode === 'function') await texture.image.decode();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Soft diagonal window glare painted on black; used as an additive overlay over each print. */
function makeGlassGlareTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-Math.PI / 5.2);
  const band = (center, width, alpha) => {
    const g = ctx.createLinearGradient(center - width, 0, center + width, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, `rgba(226,241,255,${alpha})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(center - width, -600, width * 2, 1200);
  };
  // A wide faint wash, a medium pane and a narrow bright edge read like a reflected window.
  band(-150, 96, 0.14);
  band(-34, 30, 0.20);
  band(128, 118, 0.12);
  band(36, 8, 0.32);
  ctx.restore();
  // Two small warm glints near the upper-right corner.
  const glint = ctx.createRadialGradient(392, 104, 2, 392, 104, 58);
  glint.addColorStop(0, 'rgba(255,250,238,0.32)');
  glint.addColorStop(1, 'rgba(255,250,238,0)');
  ctx.fillStyle = glint;
  ctx.fillRect(330, 42, 124, 124);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Three print materials plus one merged mesh for all frames, bows, mats and pearls. */
export async function buildRoomPhotos({ basePath = './assets/textures/', anisotropy = 8 } = {}) {
  const group = new THREE.Group();
  const materials = [];
  group.name = 'roomFamilyPhotos';
  const textures = [];
  const glareTexture = makeGlassGlareTexture();
  const glareMaterial = new THREE.MeshBasicNodeMaterial({
    map: glareTexture, color: 0xffffff, transparent: true, opacity: 0.48,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const glassMaterial = new THREE.MeshPhysicalNodeMaterial({
    color: 0xe4f2ff, roughness: 0.035, metalness: 0, transparent: true, opacity: 0.11,
    clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1, envMapIntensity: 1.4,
    depthWrite: false,
  });
  materials.push(glareMaterial, glassMaterial);
  try {
    // Wait for every image together; the room is attached only after all prints are decoded.
    const results = await Promise.allSettled(PHOTO_LAYOUT.map(item => loadPhoto(new THREE.TextureLoader(), basePath + item.file, anisotropy)));
    for (const result of results) if (result.status === 'fulfilled') textures.push(result.value);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  } catch (error) {
    for (const texture of textures) texture.dispose();
    throw error;
  }
  const parts = [];
  PHOTO_LAYOUT.forEach((item, index) => {
    const transform = new THREE.Matrix4().compose(new THREE.Vector3(...item.position), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), item.yaw), new THREE.Vector3(1, 1, 1));
    const w = item.width, h = item.height;
    const border = 0.145;
    const outer = roundedPath(new THREE.Shape(), w + border * 2, h + border * 2, 0.18);
    outer.holes.push(roundedPath(new THREE.Path(), w + 0.055, h + 0.055, 0.035));
    // A 0.11-deep padded ring, with its rear bevel exactly on the wall surface.
    addPart(parts, new THREE.ExtrudeGeometry(outer, { depth: 0.07, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: 0.025, bevelThickness: 0.02, curveSegments: 8 }), transform, item.color, [0, 0, 0.02]);
    const mat = roundedPath(new THREE.Shape(), w + 0.08, h + 0.08, 0.055);
    addPart(parts, new THREE.ShapeGeometry(mat, 8), transform, 0xfff3e3, [0, 0, 0.074]);
    // UVs cover the complete original image; only the tiny paper corner radius is masked.
    const print = new THREE.ShapeGeometry(roundedPath(new THREE.Shape(), w, h, 0.018), 8);
    const p = print.attributes.position, uv = print.attributes.uv;
    for (let v = 0; v < p.count; v++) uv.setXY(v, p.getX(v) / w + 0.5, p.getY(v) / h + 0.5);
    // Matte printed paper shares the room's lighting and exposure. Its reflectance
    // follows the wall's calibrated 0.44 scale, so pale artwork never acts like a screen.
    const material = new THREE.MeshStandardNodeMaterial({
      map: textures[index], color: new THREE.Color(0.44, 0.44, 0.44),
      roughness: 1, metalness: 0, emissive: 0x000000,
    });
    materials.push(material);
    const photo = new THREE.Mesh(print, material);
    photo.name = `familyPhoto-${item.name}`;
    photo.receiveShadow = true;
    photo.position.set(...item.position);
    photo.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), item.yaw);
    photo.translateZ(0.076);
    photo.userData.photo = { file: item.file, wall: item.wall, width: w, height: h };
    group.add(photo);
    // A fitted sheet of glass sits just in front of the print: a faint physical sheet
    // catches the room lights, and the additive glare layer makes the reflection
    // readable even when no bright light falls directly on the frame.
    const glassGeo = new THREE.PlaneGeometry(w, h);
    const glass = new THREE.Mesh(glassGeo, glassMaterial);
    glass.name = `familyPhotoGlass-${item.name}`;
    glass.position.copy(photo.position);
    glass.quaternion.copy(photo.quaternion);
    glass.translateZ(0.006);
    glass.renderOrder = 1;
    group.add(glass);
    const glare = new THREE.Mesh(glassGeo, glareMaterial);
    glare.name = `familyPhotoGlare-${item.name}`;
    glare.position.copy(photo.position);
    glare.quaternion.copy(photo.quaternion);
    glare.translateZ(0.008);
    glare.renderOrder = 2;
    group.add(glare);
    // Folded ribbon loops have real openings, a wrapped knot and two notched tails.
    // Their shallow bevels catch light like satin; every part still joins the frame batch.
    const bowY = h / 2 + border * 0.62;
    for (const side of [-1, 1]) {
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
      addPart(parts, new THREE.ExtrudeGeometry(loop, { depth: 0.018, bevelEnabled: true, bevelSize: 0.007, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 10 }), transform, item.ribbon, [0, bowY, 0.112], [side, 1, 1], side * 0.08);
      const tail = new THREE.Shape();
      tail.moveTo(0.015, -0.006); tail.quadraticCurveTo(0.05, -0.02, 0.070, -0.112);
      tail.lineTo(0.043, -0.093); tail.lineTo(0.018, -0.121);
      tail.quadraticCurveTo(0.021, -0.048, -0.010, -0.018); tail.closePath();
      addPart(parts, new THREE.ExtrudeGeometry(tail, { depth: 0.010, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.005, bevelSegments: 2, curveSegments: 8 }), transform, item.ribbon, [0, bowY, 0.109], [side, 1, 1]);
      addPart(parts, new THREE.SphereGeometry(0.027, 10, 6), transform, 0xffedda, [side * (w / 2 + border * 0.5), -h / 2 - border * 0.48, 0.107]);
    }
    const knot = roundedPath(new THREE.Shape(), 0.049, 0.061, 0.014);
    addPart(parts, new THREE.ExtrudeGeometry(knot, { depth: 0.030, bevelEnabled: true, bevelSize: 0.007, bevelThickness: 0.007, bevelSegments: 3, curveSegments: 6 }), transform, item.ribbon, [0, bowY, 0.126]);
  });
  const frameGeometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  const frameMaterial = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.74, metalness: 0, color: 0xf2eeeb });
  materials.push(frameMaterial);
  const frames = new THREE.Mesh(frameGeometry, frameMaterial);
  frames.name = 'familyPhotoFrames';
  frames.receiveShadow = true;
  group.add(frames);
  group.userData.photoCount = PHOTO_LAYOUT.length;
  group.userData.drawCalls = 10;
  textures.push(glareTexture);
  return {
    group,
    materials,
    textures,
    // Room disposal already traverses and releases every child geometry.
    dispose() { for (const material of materials) material.dispose(); for (const texture of textures) texture.dispose(); },
  };
}
