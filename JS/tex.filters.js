// 贴图过滤统一规范：所有贴图都用「线性过滤 + mipmap」。
// 近处放大用 magFilter = LinearFilter（不糊、不闪），远处缩小用
// minFilter = LinearMipmapLinearFilter（三线性，不会像 Nearest 那样一格一格跳）。
// 贴图来源很杂（照片、手绘、canvas 现画、数据贴图），所以集中到这两个工具函数，
// 谁新建了贴图就顺手过一遍，避免各处各写一套。
import * as THREE from 'three';

export function linearMipmap(tex) {
  if (!tex || !tex.isTexture) return tex;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  // TextureLoader returns a placeholder with image=null before decoding; marking it
  // for GPU upload at this point makes three r187's WebGPU backend dereference null.
  // CanvasTexture and decoded image-backed textures can be uploaded immediately.
  const image = tex.image;
  const ready = Boolean(image) && image.complete !== false && image.width > 0 && image.height > 0 &&
    (!('naturalWidth' in image) || image.naturalWidth > 0);
  if (ready) tex.needsUpdate = true;
  return tex;
}

const MAP_KEYS = [
  'map', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'emissiveMap',
  'aoMap', 'alphaMap', 'specularMap', 'sheenColorMap', 'sheenRoughnessMap',
  'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap',
  'anisotropyMap', 'dispersionMap',
];

export function linearMipmapAll(root) {
  if (!root || !root.traverse) return root;
  root.traverse((obj) => {
    const mats = obj.material;
    if (!mats) return;
    for (const mat of Array.isArray(mats) ? mats : [mats]) {
      for (const key of MAP_KEYS) {
        const tex = mat && mat[key];
        if (tex && tex.isTexture) linearMipmap(tex);
      }
    }
  });
  return root;
}
