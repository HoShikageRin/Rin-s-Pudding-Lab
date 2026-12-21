// Local appendage/body contact. This is called from the body's existing contact
// callback, so the unchanged XPBD solver checks the corrected candidate for
// positive tetrahedron volumes and its existing edge-strain bounds.
// The .22 shell allowance covers the smooth rendered skin between the eight
// solid ring samples and the body's independently sampled curved boundary.
// It is a physical contact offset, applied to both solids with opposite forces.
export function createSoftPartContact(phys, solver, { margin = .22 } = {}) {
  if (!phys.softParts?.size || !phys.bodyNodeCount) return null;
  const contactParts = [...phys.softParts.values()].filter(part => part.bodyContact);
  if (!contactParts.length) return null;
  const x = solver.x, prev = solver.prev, weights = solver.invMass, triangles = [];
  for (let i = 0; i < phys.indices.length; i += 3) {
    const a = phys.indices[i], b = phys.indices[i + 1], c = phys.indices[i + 2];
    if (a < phys.bodyNodeCount && b < phys.bodyNodeCount && c < phys.bodyNodeCount)
      triangles.push([a, b, c]);
  }
  if (!triangles.length) return null;
  const candidates = [];
  for (const part of contactParts) {
    const roots = new Set(part.rootNodes);
    for (let i = part.nodeStart; i < part.nodeStart + part.nodeCount; i++)
      if (!roots.has(i)) candidates.push(i);
  }
  // A refitted hierarchy over the actual deforming body skin avoids testing
  // every ear node against every body face on every solver iteration.
  const tree = [];
  function build(ids) {
    const index = tree.length, node = { min: [0, 0, 0], max: [0, 0, 0], ids };
    tree.push(node);
    if (ids.length > 8) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const id of ids) for (let k = 0; k < 3; k++) {
        const t = triangles[id], center = (x[t[0] * 3 + k] + x[t[1] * 3 + k] + x[t[2] * 3 + k]) / 3;
        lo[k] = Math.min(lo[k], center); hi[k] = Math.max(hi[k], center);
      }
      let axis = 0;
      for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k;
      const center = id => triangles[id].reduce((sum, a) => sum + x[a * 3 + axis], 0);
      ids.sort((a, b) => center(a) - center(b));
      const middle = ids.length >> 1;
      node.left = build(ids.slice(0, middle)); node.right = build(ids.slice(middle)); node.ids = null;
    }
    return index;
  }
  build(triangles.map((_, i) => i));
  function refit() {
    for (let j = tree.length - 1; j >= 0; j--) {
      const node = tree[j];
      for (let k = 0; k < 3; k++) {
        let lo = Infinity, hi = -Infinity;
        if (node.ids) for (const id of node.ids) for (const a of triangles[id]) {
          const p = x[a * 3 + k]; lo = Math.min(lo, p); hi = Math.max(hi, p);
        } else {
          lo = Math.min(tree[node.left].min[k], tree[node.right].min[k]);
          hi = Math.max(tree[node.left].max[k], tree[node.right].max[k]);
        }
        node.min[k] = lo; node.max[k] = hi;
      }
    }
  }
  const closest = { triangle: null, distance2: Infinity, u: 0, v: 0, w: 0, nx: 0, ny: 0, nz: 0, signed: 0 };
  function boxDistance(node, px, py, pz) {
    const dx = Math.max(node.min[0] - px, 0, px - node.max[0]);
    const dy = Math.max(node.min[1] - py, 0, py - node.max[1]);
    const dz = Math.max(node.min[2] - pz, 0, pz - node.max[2]);
    return dx * dx + dy * dy + dz * dz;
  }
  function faceDistance(id, px, py, pz) {
    const t = triangles[id], a = t[0] * 3, b = t[1] * 3, c = t[2] * 3;
    const ax = x[a], ay = x[a + 1], az = x[a + 2];
    const abx = x[b] - ax, aby = x[b + 1] - ay, abz = x[b + 2] - az;
    const acx = x[c] - ax, acy = x[c + 1] - ay, acz = x[c + 2] - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    const bpx = px - x[b], bpy = py - x[b + 1], bpz = pz - x[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - x[c], cpy = py - x[c + 1], cpz = pz - x[c + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
    let v = 0, w = 0;
    if (d1 <= 0 && d2 <= 0) { /* closest to a */ }
    else if (d3 >= 0 && d4 <= d3) v = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + d5 - d6); v = 1 - w;
    } else { const sum = va + vb + vc; if (Math.abs(sum) < 1e-24) return; v = vb / sum; w = vc / sum; }
    const dx = apx - v * abx - w * acx, dy = apy - v * aby - w * acy, dz = apz - v * abz - w * acz;
    const distance2 = dx * dx + dy * dy + dz * dz;
    if (distance2 >= closest.distance2) return;
    let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const norm = Math.hypot(nx, ny, nz); if (norm < 1e-12) return;
    nx /= norm; ny /= norm; nz /= norm;
    const sign = dx * nx + dy * ny + dz * nz < 0 ? -1 : 1;
    // The nearest-feature direction handles side edges without sliding a node
    // through a neighboring triangle when the shoulder bends.
    const distance = Math.sqrt(distance2);
    if (distance > 1e-10) { nx = sign * dx / distance; ny = sign * dy / distance; nz = sign * dz / distance; }
    Object.assign(closest, { triangle: t, distance2, u: 1 - v - w, v, w, nx, ny, nz, signed: sign * distance });
  }
  function search(index, px, py, pz) {
    const node = tree[index];
    if (boxDistance(node, px, py, pz) > closest.distance2) return;
    if (node.ids) { for (const id of node.ids) faceDistance(id, px, py, pz); return; }
    const dl = boxDistance(tree[node.left], px, py, pz), dr = boxDistance(tree[node.right], px, py, pz);
    if (dl < dr) { search(node.left, px, py, pz); search(node.right, px, py, pz); }
    else { search(node.right, px, py, pz); search(node.left, px, py, pz); }
  }
  const rayHits = [];
  function ray(index, px, py, pz) {
    const node = tree[index];
    if (node.max[0] < px || py < node.min[1] || py > node.max[1] || pz < node.min[2] || pz > node.max[2]) return;
    if (!node.ids) { ray(node.left, px, py, pz); ray(node.right, px, py, pz); return; }
    for (const id of node.ids) {
      const t = triangles[id], a = t[0] * 3, b = t[1] * 3, c = t[2] * 3;
      const by = x[b + 1] - x[a + 1], bz = x[b + 2] - x[a + 2];
      const cy = x[c + 1] - x[a + 1], cz = x[c + 2] - x[a + 2];
      const determinant = by * cz - bz * cy;
      if (Math.abs(determinant) < 1e-14) continue;
      const dy = py - x[a + 1], dz = pz - x[a + 2];
      const v = (dy * cz - dz * cy) / determinant, w = (by * dz - bz * dy) / determinant;
      if (v < -1e-10 || w < -1e-10 || v + w > 1 + 1e-10) continue;
      const hit = x[a] + v * (x[b] - x[a]) + w * (x[c] - x[a]);
      if (hit > px + 1e-10) rayHits.push(hit);
    }
  }
  function nearest(i) {
    closest.distance2 = Infinity; closest.triangle = null;
    const px = x[i * 3], py = x[i * 3 + 1], pz = x[i * 3 + 2];
    const boundDistance = boxDistance(tree[0], px, py, pz);
    if (boundDistance > margin * margin) { closest.signed = Math.sqrt(boundDistance); return closest; }
    search(0, px, py, pz);
    // A face normal alone gives a false inside sign beside a concave edge.
    // Count crossings of the closed body, using the same hierarchy; collapse
    // coincident hits where the ray meets a shared triangle edge.
    rayHits.length = 0;
    ray(0, px, py + 1.37e-8, pz + 2.71e-8);
    rayHits.sort((a, b) => a - b);
    let crossings = 0, last = -Infinity;
    for (const hit of rayHits) if (hit - last > 1e-7) { crossings++; last = hit; }
    const sign = crossings % 2 ? -1 : 1;
    if (closest.signed * sign < 0) { closest.nx *= -1; closest.ny *= -1; closest.nz *= -1; }
    closest.signed = sign * Math.sqrt(closest.distance2);
    return closest;
  }
  // Only nodes that start outside the contact shell take part. Nodes buried in
  // the body at rest are supposed to stay inside: pushing them out on every
  // body wobble tears the stiff part loose and makes ears/antlers plunge.
  // Keeping the base nodes out of `free` also means the first frame never
  // shoves an already-seated appendage off its rest shape.
  // (Refit the boxes first: build() leaves them zeroed until the first refit.)
  refit();
  const restSigned = candidates.map(i => { const c = nearest(i); return { id: i, signed: c.signed }; });
  const free = restSigned.filter(c => c.signed > margin).map(c => c.id);
  function project() {
    refit();
    let contacts = 0;
    for (const i of free) {
      const c = nearest(i);
      if (!c.triangle || c.signed >= margin) continue;
      const [a, b, d] = c.triangle, u = c.u, v = c.v, w = c.w;
      const denominator = weights[i] + weights[a] * u * u + weights[b] * v * v + weights[d] * w * w;
      if (!(denominator > 0)) continue;
      const lambda = Math.min(.12, margin - c.signed) / denominator;
      const ids = [i, a, b, d], gradients = [1, -u, -v, -w];
      for (let j = 0; j < 4; j++) {
        const k = ids[j] * 3, correction = weights[ids[j]] * gradients[j] * lambda;
        const dx = c.nx * correction, dy = c.ny * correction, dz = c.nz * correction;
        x[k] += dx; x[k + 1] += dy; x[k + 2] += dz;
        // A contact is a non-penetration correction, not a spring impulse. If
        // only x moves, the solver's (x - prev) / dt velocity turns this tiny
        // positional fix into a 10-20 unit/s kick that pumps energy into the
        // stiff ears and folds them over. Moving prev along keeps the velocity
        // unchanged; the edge/tet constraints still respond on the next pass.
        if (prev) { prev[k] += dx; prev[k + 1] += dy; prev[k + 2] += dz; }
      }
      contacts++;
    }
    return contacts;
  }
  function measure() {
    refit();
    let intrusion = 0, count = 0;
    for (const i of free) { const c = nearest(i); if (c.signed < 0) { intrusion = Math.max(intrusion, -c.signed); count++; } }
    return { intrusion, count, freeNodes: free.length };
  }
  return { project, measure, restSigned };
}
