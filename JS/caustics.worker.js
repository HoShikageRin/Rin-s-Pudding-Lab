import { CausticEngine } from './caustics-engine.js';
const engine = new CausticEngine();
self.onmessage = ({ data }) => {
  const { id, revision, state } = data;
  try {
    const result = engine.trace(state);
    // Return the input storage too: the next snapshot can reuse it without
    // detaching any live BufferAttribute or retaining a queue of old frames.
    const transfer = result.targets.map(t => t.radiance.buffer);
    transfer.push(state.positions.buffer);
    if (state.normals) transfer.push(state.normals.buffer);
    if (state.colors) transfer.push(state.colors.buffer);
    self.postMessage({ id, revision, result, positions:state.positions, normals:state.normals, colors:state.colors }, transfer);
  } catch (error) {
    self.postMessage({ id, revision, error:String(error?.message || error) });
  }
};
