import * as THREE from 'three';
import {
  Fn, uniform, vec3, vec4, float, normalWorld, positionWorld, cameraPosition,
  diffuseContribution, attenuationColor, attenuationDistance, thickness, ior,
  modelWorldMatrix, materialEnvIntensity,
} from 'three/tsl';

/**
 * A low-frequency sky/room radiance field for jelly, without an extra scene render.
 * Ambient and hemisphere lights already illuminate the opaque transmission buffer.
 * This adds the missing environment reflection and fills only uncovered refraction
 * pixels; it never adds ambient to the directional caustic solver.
 */
export function createAmbientTransmission({ ambientLight, roomHemi }) {
  const sky = uniform(new THREE.Color(0, 0, 0));
  const ground = uniform(new THREE.Color(0, 0, 0));
  const bounce = new THREE.Color();
  const hemiTint = new THREE.Color();
  const enabled = uniform(1);
  let roomVisible = true;
  let attachedCount = 0;

  // The hemisphere profile is linear, so roughness convolution needs no texture
  // or repeated PMREM generation while the lamp/sky change every frame.
  const radiance = direction => ground.mix(sky, direction.y.mul(0.5).add(0.5).clamp()).mul(enabled);
  const environment = Fn(([], builder) => radiance(builder.context.getUV()))();

  function material(mat) {
    if (!mat?.isMeshPhysicalNodeMaterial || mat.userData.ambientTransmission) return mat;
    mat.userData.ambientTransmission = true;
    mat.envNode = environment;
    const nativeLightingModel = mat.setupLightingModel;
    mat.setupLightingModel = function(builder) {
      const model = nativeLightingModel.call(this, builder);
      const nativeStart = model.start;
      model.start = function(nodeBuilder) {
        nativeStart.call(this, nodeBuilder);
        if (!this.transmission || !nodeBuilder.context.backdrop) return;

        // Preserve Three's dispersion and projected opaque-scene refraction.
        // Only a ray with no rendered background receives the distant environment.
        const backdrop = nodeBuilder.context.backdrop;
        const view = cameraPosition.sub(positionWorld).normalize();
        const ray = view.negate().refract(normalWorld.normalize(), float(1).div(ior)).normalize();
        const scale = vec3(modelWorldMatrix[0].xyz.length(), modelWorldMatrix[1].xyz.length(), modelWorldMatrix[2].xyz.length());
        const distance = ray.mul(scale).length().mul(thickness.max(0));
        const absorption = attenuationColor.max(0.0001).pow(distance.div(attenuationDistance.max(0.0001)));
        const transmittance = diffuseContribution.mul(attenuationDistance.equal(0).select(vec3(1), absorption));
        const meanTransmittance = transmittance.dot(vec3(1 / 3)).max(0.0001);
        // Three encodes coverage after attenuation in backdrop.a.
        const uncovered = backdrop.a.oneMinus().div(meanTransmittance).clamp();
        const f0 = ior.sub(1).div(ior.add(1)).pow2();
        const fresnel = f0.add(float(1).sub(f0).mul(float(1).sub(normalWorld.dot(view).clamp()).pow(5)));
        const environmentRefraction = radiance(ray).mul(materialEnvIntensity, transmittance, fresnel.oneMinus(), uncovered);
        nodeBuilder.context.backdrop = vec4(backdrop.rgb.add(environmentRefraction), backdrop.a);
      };
      return model;
    };
    attachedCount++;
    return mat;
  }

  function update({ roomVisible: visible = true, lamp = null } = {}) {
    roomVisible = Boolean(visible);
    // Ambient irradiance / PI gives incoming radiance for a diffuse white room.
    // The current ambient/hemi levels already include daylight and curtain cover.
    const ambient = ambientLight.visible ? Math.max(0, ambientLight.intensity) / Math.PI : 0;
    const hemi = roomHemi.visible ? Math.max(0, roomHemi.intensity) : 0;
    sky.value.copy(ambientLight.color).multiplyScalar(ambient).add(hemiTint.copy(roomHemi.color).multiplyScalar(hemi));
    ground.value.copy(ambientLight.color).multiplyScalar(ambient).add(hemiTint.copy(roomHemi.groundColor).multiplyScalar(hemi));
    // A broad room bounce, not another point-light highlight. Follow the actual
    // interpolated lamp, and remove the room contribution when the room is hidden.
    if (roomVisible && lamp?.visible && lamp.intensity > 0) {
      const height = Math.max(2, lamp.position.y);
      bounce.copy(lamp.color).multiplyScalar(lamp.intensity / (height * height) * 0.035);
      sky.value.add(bounce);
      ground.value.add(bounce.multiplyScalar(0.65));
    }
  }

  update();
  return {
    material,
    update,
    get enabled() { return enabled.value > 0; },
    set enabled(value) { enabled.value = value ? 1 : 0; },
    get state() {
      return { enabled: enabled.value > 0, roomVisible, attachedCount, sky: sky.value.toArray(), ground: ground.value.toArray() };
    },
  };
}
