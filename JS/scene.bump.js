// 高度图（*_bump）绑定：在材质已有法线上叠加高度扰动。
// r187 的 materialNormal 会保留 normalMap / normalScale / normalMapType；
// bumpMap(height, scale, normalNode) 的第三个参数接收待扰动的视图空间法线。
// 只同时设置 material.normalMap 和 material.bumpMap 时，内置路径会优先 normalMap，
// 所以这里显式组合，而不是用高度图替换原来的法线。
import * as THREE from 'three';
import { bumpMap, materialNormal, texture } from 'three/tsl';

// 重绑高度图时从原法线重新组合，避免把同一层高度扰动重复叠加。
const heightBumpBindings = new WeakMap();

/** 高度贴图必须当数据读（线性），按 REPEAT 平铺，并对齐颜色图的重复次数。 */
export function prepareHeightTexture(tex, { repeatX = 1, repeatY = 1, aniso = 8 } = {}) {
  if (!tex || !tex.isTexture) return tex;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = aniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 把高度图挂到材质上。
 * @param {THREE.Material} material 目标材质
 * @param {THREE.Texture} heightTexture 高度图（prepareHeightTexture 处理过）
 * @param {number} scale 起伏强度（世界单位量级的经验值，0.02~0.12 之间比较自然）
 */
export function bindHeightBump(material, heightTexture, scale = 0.06) {
  if (!material || !heightTexture || !heightTexture.isTexture) return material;
  // TextureLoader 完成前 image 为 null；HTMLImageElement 也可能尚未解码或加载失败。
  // 保留现有法线，等加载完成后由原调用方重新绑定。
  const image = heightTexture.image;
  if (!image || image.complete === false ||
      ('naturalWidth' in image && image.naturalWidth === 0) ||
      image.width === 0 || image.height === 0) return material;

  const previous = heightBumpBindings.get(material);
  const baseNormal = previous && material.normalNode === previous.bumpNode
    ? previous.baseNormal
    : material.normalNode || materialNormal;
  // Let TextureNode apply repeat/offset/rotation just like the existing normal map.
  // Explicit uv() disables that transform in three r187.
  const height = texture(heightTexture).r;
  const bumpNode = bumpMap(height, scale, baseNormal);
  material.normalNode = bumpNode;
  heightBumpBindings.set(material, { baseNormal, bumpNode });
  material.needsUpdate = true;
  material.userData = material.userData || {};
  material.userData.heightBumpScale = scale;
  return material;
}
