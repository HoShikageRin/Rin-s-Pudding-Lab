// Compile once in the background. Never delay scene startup for an optional asset.
let compiled;
if (typeof WebAssembly !== 'undefined' && typeof window !== 'undefined') {
  fetch(new URL('./physics/xpbd.wasm?v=1', import.meta.url))
    .then(response => {
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      return response.arrayBuffer(); // Also works on hosts without application/wasm.
    })
    .then(bytes => WebAssembly.compile(bytes))
    .then(module => { compiled = module; })
    .catch(error => console.warn('XPBD: using JavaScript', error));
}

// One instance per mesh. Copy immutable data once, material inputs once per
// substep, and only the live positions and multipliers across each iteration.
// Commit after both kernels succeed, so a trap can retry this pass in JS.
export function createMaterialPass(arrays) {
  if (!compiled) return null;
  const { memory, volume, distance } = new WebAssembly.Instance(compiled).exports;
  const views = {}, ptr = {};
  let end = 65536; // reserve the first page for the compiler
  for (const [key, src] of Object.entries(arrays)) {
    ptr[key] = end;
    end += Math.ceil(src.byteLength / 8) * 8;
  }
  const pages = Math.ceil((end - memory.buffer.byteLength) / 65536);
  if (pages > 0) memory.grow(pages);
  for (const [key, src] of Object.entries(arrays)) {
    views[key] = new src.constructor(memory.buffer, ptr[key], src.length);
    views[key].set(src);
  }
  return (first, edgeCount, bulk, resistance, thick) => {
    if (first) {
      views.invMass.set(arrays.invMass);
      views.edgeWeight.set(arrays.edgeWeight);
      views.edgeAlpha.set(arrays.edgeAlpha);
      views.restLen.set(arrays.restLen);
      views.tetFactor.set(arrays.tetFactor);
      if (thick) views.thickening.set(arrays.thickening);
    }
    views.x.set(arrays.x);
    views.edgeLambda.set(arrays.edgeLambda);
    views.tetLambda.set(arrays.tetLambda);
    if (first) views.compressionLambda.set(arrays.compressionLambda);
    volume(ptr.x, ptr.invMass, ptr.tets, ptr.sliverTet, ptr.restVol, ptr.tetFactor,
      ptr.tetLambda, ptr.compressionLambda, arrays.tetLambda.length, bulk, resistance);
    distance(ptr.x, ptr.invMass, ptr.edges, ptr.restLen, ptr.edgeWeight, ptr.edgeAlpha,
      ptr.edgeLambda, thick ? ptr.thickening : 0, edgeCount);
    arrays.x.set(views.x);
    arrays.edgeLambda.set(views.edgeLambda);
    arrays.tetLambda.set(views.tetLambda);
    arrays.compressionLambda.set(views.compressionLambda);
  };
}
