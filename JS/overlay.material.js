import * as THREE from 'three';
import { vec3 } from 'three/tsl';

/** Printed artwork reflects the scene's real lights without an environment gloss
 * or an emissive term. Keep alpha blending so the jelly remains transparent. */
export function makeLitOverlayMaterial(parameters = {}) {
  return new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: true,
    ...parameters,
  });
}

/** These particle quads are already laid out in the camera's right/up plane.
 * Their normal is therefore +Z in view space, including when the camera turns.
 * A node normal avoids rebuilding a normal buffer for every particle each frame. */
export function makeLitBillboardMaterial(parameters = {}) {
  const material = makeLitOverlayMaterial(parameters);
  material.normalNode = vec3(0, 0, 1);
  return material;
}
