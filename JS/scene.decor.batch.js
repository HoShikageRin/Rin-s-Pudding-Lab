/** Static decor batching only. Call after placement and collision proxies are built. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const IGNORED_MATERIAL_KEYS = new Set(['uuid', 'name', 'version', '_listeners', 'userData', 'color', 'vertexColors']);
const UNSUPPORTED = Symbol('unsupported material value');

// Preserve every material setting, including physical colors such as sheenColor and
// attenuationColor. Never stringify arbitrary Three.js objects (textures/nodes).
function materialValue(value) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (value?.isColor) return ['Color', value.r, value.g, value.b];
  if (value?.isVector2 || value?.isVector3 || value?.isVector4 || value?.isEuler) {
    return [value.constructor.name, ...value.toArray()];
  }
  if (Array.isArray(value)) {
    const items = value.map(materialValue);
    return items.includes(UNSUPPORTED) ? UNSUPPORTED : items;
  }
  return UNSUPPORTED;
}

/** Returns null when a material needs its own draw/sort order or custom shader. */
export function decorMaterialSignature(material) {
  if (!material || !(material.isMeshStandardNodeMaterial || material.isMeshPhysicalNodeMaterial) ||
      !material.color?.isColor || !material.visible || material.transparent ||
      material.opacity !== 1 || material.transmission > 0 || material.alphaTest > 0 ||
      material.alphaHash || material.alphaToCoverage || material.wireframe ||
      material.blending !== THREE.NormalBlending) return null;
  const state = { type: material.type };
  for (const key of Object.keys(material).sort()) {
    if (IGNORED_MATERIAL_KEYS.has(key)) continue;
    const value = material[key];
    if (key === 'defines') {
      const defines = {};
      for (const name of Object.keys(value || {}).sort()) {
        const item = materialValue(value[name]);
        if (item === UNSUPPORTED) return null;
        defines[name] = item;
      }
      state[key] = defines;
      continue;
    }
    const item = materialValue(value);
    if (item === UNSUPPORTED) return null;
    state[key] = item;
  }
  return JSON.stringify(state);
}

function geometryLayout(mesh) {
  const geometry = mesh.geometry;
  if (!geometry?.isBufferGeometry || mesh.children.length || mesh.isSkinnedMesh || mesh.isInstancedMesh ||
      mesh.morphTargetInfluences?.length || Object.keys(geometry.morphAttributes).length ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity ||
      mesh.customDepthMaterial || mesh.customDistanceMaterial ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return null;
  const position = geometry.attributes.position, normal = geometry.attributes.normal;
  if (!position || !normal || position.itemSize !== 3 || normal.itemSize !== 3 ||
      position.count !== normal.count) return null;
  const layout = [];
  for (const key of Object.keys(geometry.attributes).sort()) {
    const attribute = geometry.attributes[key];
    if (attribute.isInterleavedBufferAttribute || attribute.isGLBufferAttribute ||
        attribute.count !== position.count) return null;
    if (key === 'color') {
      // RGBA vertex colors can affect opacity and sorting; leave those alone.
      if (attribute.itemSize !== 3) return null;
      continue;
    }
    if (!['position', 'normal', 'uv', 'uv1', 'uv2', 'uv3', 'tangent'].includes(key)) return null;
    layout.push([key, attribute.itemSize, attribute.normalized, attribute.array.constructor.name]);
  }
  return JSON.stringify([Boolean(geometry.index), layout]);
}

/**
 * Combine compatible, opaque static meshes in decorRoot-local coordinates.
 * No collision data is read or changed. No normals are recomputed.
 *
 * Originals remain in place but hidden: names, UUIDs, surfaceFit references and
 * wallAttachments stay valid. Sources are available for metadata/fixture checks.
 * Do not move/recolor an individual source while active; restore, edit, rebuild.
 * Root/ancestor transforms and root visibility continue to work normally.
 *
 * @param {THREE.Object3D} decorRoot Completed roomDecor.group.
 * @returns {{batches: THREE.Mesh[], sources: THREE.Mesh[], stats: object, restore: Function}}
 */
export function batchStaticRoomDecor(decorRoot) {
  if (!decorRoot?.isObject3D) throw new TypeError('Expected the completed decoration group');
  if (decorRoot.userData.decorBatchHandle) throw new Error('Decoration group is already batched');
  decorRoot.updateWorldMatrix(true, true);
  const inverseRoot = decorRoot.matrixWorld.clone().invert();
  const buckets = new Map();
  let originalMeshes = 0;
  decorRoot.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    originalMeshes++;
    if (Array.isArray(mesh.material)) return;
    const material = decorMaterialSignature(mesh.material), layout = geometryLayout(mesh);
    if (material === null || layout === null) return;
    const transform = new THREE.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld);
    // Mirroring changes winding; singular transforms cannot preserve normals.
    if (transform.determinant() <= 0) return;
    const key = JSON.stringify([material, layout, mesh.castShadow, mesh.receiveShadow,
      mesh.layers.mask, mesh.renderOrder, mesh.frustumCulled]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ mesh, transform });
  });
  const batches = [], sources = [], visibility = [];
  const stats = { originalMeshes, batchedMeshes: 0, batches: 0, remainingMeshes: originalMeshes,
    sourceVertices: 0, mergedVertices: 0, sourceTriangles: 0, mergedTriangles: 0 };
  // Construct all batches before mutating source visibility, so failure is atomic.
  try {
    for (const entries of buckets.values()) {
      if (entries.length < 2) continue;
      const geometries = [];
      let geometry;
      try {
        for (const { mesh, transform } of entries) {
          const copy = mesh.geometry.clone();
          geometries.push(copy);
          copy.clearGroups();
          const count = copy.attributes.position.count;
          const colors = new Float32Array(count * 3), original = mesh.geometry.attributes.color;
          const tint = mesh.material.color;
          for (let i = 0; i < count; i++) {
            colors[i * 3] = tint.r * (mesh.material.vertexColors && original ? original.getX(i) : 1);
            colors[i * 3 + 1] = tint.g * (mesh.material.vertexColors && original ? original.getY(i) : 1);
            colors[i * 3 + 2] = tint.b * (mesh.material.vertexColors && original ? original.getZ(i) : 1);
          }
          copy.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          copy.applyMatrix4(transform); // Includes inverse-transpose normal transform.
        }
        geometry = mergeGeometries(geometries, false);
        if (!geometry) throw new Error('Compatible decoration geometry could not be merged');
      } finally {
        for (const copy of geometries) copy.dispose();
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const first = entries[0].mesh;
      const material = first.material.clone();
      material.color.setRGB(1, 1, 1);
      material.vertexColors = true;
      const batch = new THREE.Mesh(geometry, material);
      batch.name = `decorBatch${batches.length}`;
      batch.castShadow = first.castShadow;
      batch.receiveShadow = first.receiveShadow;
      batch.layers.mask = first.layers.mask;
      batch.renderOrder = first.renderOrder;
      batch.frustumCulled = first.frustumCulled;
      batch.userData.decorBatch = true;
      batches.push(batch);
      for (const { mesh } of entries) {
        sources.push(mesh);
        visibility.push(mesh.visible);
        stats.sourceVertices += mesh.geometry.attributes.position.count;
        stats.sourceTriangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
      }
      stats.mergedVertices += geometry.attributes.position.count;
      stats.mergedTriangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3;
    }
  } catch (error) {
    for (const batch of batches) { batch.geometry.dispose(); batch.material.dispose(); }
    throw error;
  }
  for (const mesh of sources) mesh.visible = false;
  for (const batch of batches) decorRoot.add(batch);
  stats.batchedMeshes = sources.length;
  stats.batches = batches.length;
  stats.remainingMeshes = originalMeshes - sources.length + batches.length;
  let restored = false;
  const handle = { batches, sources, stats, restore() {
    if (restored) return;
    restored = true;
    for (const batch of batches) {
      batch.removeFromParent();
      batch.geometry.dispose();
      batch.material.dispose();
    }
    sources.forEach((mesh, i) => { mesh.visible = visibility[i]; });
    delete decorRoot.userData.decorBatchHandle;
  } };
  // Non-enumerable to keep Object3D.toJSON / userData cloning free of live cycles.
  Object.defineProperty(decorRoot.userData, 'decorBatchHandle', { value: handle, configurable: true });
  return handle;
}
