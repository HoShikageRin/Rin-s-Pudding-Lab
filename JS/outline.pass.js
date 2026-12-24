// 全局描边（屏幕空间深度边缘检测）
// 用 RenderPipeline + PassNode 把整个场景先渲染到一张贴图，再按「线性深度差」
// 在整幅画面上描边：房间、家具、兔子、果冻全部生效，而不只是果冻本体。
// 背景保持透明（alpha 0），底色仍由 CSS / 导出器的底色合成。
import * as THREE from 'three';
import { RenderPipeline } from 'three/webgpu';
import {
  pass, uv, screenSize, screenDPR, uniform, Fn, vec2, vec4, float,
  perspectiveDepthToViewZ, abs, max, smoothstep, mix,
} from 'three/tsl';

export function createGlobalOutline({ renderer, scene, camera, color = '#222222', thickness = 3 }) {
  const scenePass = pass(scene, camera);
  const colorNode = scenePass.getTextureNode('output');
  const depthNode = scenePass.getTextureNode('depth');

  const outlineColor = uniform(new THREE.Color(color));
  const thicknessNode = uniform(thickness);
  const cameraNear = uniform(camera.near);
  const cameraFar = uniform(camera.far);

  const depthAt = (uvNode) => perspectiveDepthToViewZ(depthNode.sample(uvNode), cameraNear, cameraFar);

  // 8 邻域方向（像素偏移，按厚度缩放）
  const DIRS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [-1, 1], [1, -1], [-1, -1],
  ];

  const outputNode = Fn(() => {
    const uv0 = uv();
    const texel = vec2(1, 1).div(screenSize).mul(screenDPR);
    const stepUV = texel.mul(thicknessNode);

    const centerColor = colorNode.sample(uv0);
    const centerDepth = depthAt(uv0);
    const absCenter = abs(centerDepth).max(0.001);

    let depthEdge = float(0);

    for (const [dx, dy] of DIRS) {
      const uvN = uv0.add(stepUV.mul(vec2(dx, dy)));

      // 深度边：只在较近（前景）一侧描边，避免背景也跟着描一圈
      const dN = depthAt(uvN);
      const rel = centerDepth.sub(dN).div(absCenter);
      depthEdge = max(depthEdge, smoothstep(0.02, 0.06, rel));
    }

    const edge = depthEdge.clamp(0.0, 1.0);
    const rgb = mix(centerColor.xyz, outlineColor, edge);
    const alpha = max(centerColor.w, edge);
    return vec4(rgb, alpha);
  })();

  const pipeline = new RenderPipeline(renderer, outputNode);

  return {
    pipeline,
    setColor(value) {
      if (value && value.isColor) outlineColor.value.copy(value);
      else outlineColor.value.set(value);
    },
    setThickness(value) {
      thicknessNode.value = value;
    },
    render() {
      pipeline.render();
    },
    dispose() {
      pipeline.dispose();
    },
  };
}
