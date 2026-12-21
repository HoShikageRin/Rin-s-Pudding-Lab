import { bindSurface } from './softbody.mesh.js';

// Append independently deformable swept solids to the existing body mesh. The
// global solver is unchanged: ear volumes and root links are ordinary XPBD data.
export function appendSoftParts(body, solids, center) {
  if (!solids?.length) return body;
  const nodes = Array.from(body.positions || body.nodes);
  const tets = Array.from(body.tets), restVol = Array.from(body.restVol);
  const edges = Array.from(body.edges), restLen = Array.from(body.restLen);
  const indices = Array.from(body.indices), skinEdges = Array.from(body.skinEdges);
  const depth = Array.from(body.nodeDepth || new Float64Array(body.nodeCount));
  const invMass = Array.from(body.invMass), surface = new Set(body.surfaceIndices);
  // Per-node compliance multiplier. 1 = ordinary jelly; a small value (e.g.
  // .04) makes that limb effectively rigid while still colliding and moving
  // with the body. Parts that do not ask for it repeat the default 1.
  const bodyNodeCount = body.nodeCount;
  // Keep this as a growing list: ear/antler nodes are appended below, and a
  // fixed Float64Array sized to the body alone silently dropped every solid's
  // compliance value (typed-array out-of-bounds writes are ignored), leaving
  // the whole part at jelly softness.
  const bodyScale = body.nodeComplianceScale || null;
  const complianceScale = [];
  for (let i = 0; i < bodyNodeCount; i++) {
    const v = bodyScale ? bodyScale[i] : 1;
    complianceScale.push(Number.isFinite(v) ? v : 1);
  }
  const bodyNodeCountBase = body.nodeCount, bodyTetCount = body.tetCount;
  const parts = new Map(), attachmentEdges = new Set(), attachmentPairs = new Set();
  const addAttachment = (ear, anchor, earX, earY, earZ) => {
    const lo = Math.min(ear, anchor), hi = Math.max(ear, anchor), key = `${lo},${hi}`;
    if (lo === hi || attachmentPairs.has(key)) return false;
    const length = Math.hypot(earX - nodes[anchor * 3], earY - nodes[anchor * 3 + 1], earZ - nodes[anchor * 3 + 2]);
    if (length < 1e-8) return false;
    attachmentPairs.add(key);
    attachmentEdges.add(restLen.length);
    edges.push(ear, anchor); restLen.push(length);
    return true;
  };
  const bodyRest = { ...body, _pos: nodes.slice() };
  const referenceMass = Array.from(body.invMass).reduce((sum, w) => sum + (w > 0 ? 1 / w : 0), 0) /
    body.restVol.reduce((sum, v) => sum + v, 0);
  for (const solid of solids) {
    const nodeStart = nodes.length / 3, tetStart = tets.length / 4;
    const local = solid.nodes.slice();
    // Body x/z are translated below by the host. Its y already uses centered
    // profile coordinates. Apply the same convention to the authored ears.
    for (let i = 1; i < local.length; i += 3) local[i] -= center.y;
    nodes.push(...local);
    const volumes = new Float64Array(local.length / 3), faces = new Map(), seen = new Set();
    const addEdge = (a, b, skin = false) => {
      const lo = Math.min(a, b), hi = Math.max(a, b), key = `${lo},${hi}`;
      if (skin) { skinEdges.push(lo + nodeStart, hi + nodeStart); return; }
      if (seen.has(key)) return;
      seen.add(key); edges.push(lo + nodeStart, hi + nodeStart);
      restLen.push(Math.hypot(local[a * 3] - local[b * 3], local[a * 3 + 1] - local[b * 3 + 1], local[a * 3 + 2] - local[b * 3 + 2]));
    };
    for (let t = 0; t < solid.tets.length; t += 4) {
      const ids = solid.tets.slice(t, t + 4);
      const [a, b, c, d] = ids.map(id => local.slice(id * 3, id * 3 + 3));
      const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]), w = d.map((x, k) => x - a[k]);
      let volume = (u[0] * (v[1] * w[2] - v[2] * w[1]) + u[1] * (v[2] * w[0] - v[0] * w[2]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
      if (!Number.isFinite(volume) || Math.abs(volume) < 1e-12) throw new Error('Ear solid contains a degenerate tetrahedron');
      if (volume < 0) { [ids[1], ids[2]] = [ids[2], ids[1]]; volume = -volume; }
      tets.push(...ids.map(id => id + nodeStart)); restVol.push(volume);
      for (let k = 0; k < 4; k++) {
        volumes[ids[k]] += volume / 4;
        for (let j = k + 1; j < 4; j++) addEdge(ids[k], ids[j]);
      }
      const [i, j, k, l] = ids;
      for (const face of [[i, k, j], [i, j, l], [i, l, k], [j, k, l]]) {
        const key = face.slice().sort((a, b) => a - b).join(',');
        if (faces.has(key)) faces.get(key).count++;
        else faces.set(key, { face, count: 1 });
      }
    }
    const skinSeen = new Set();
    for (const { face, count } of faces.values()) if (count === 1) {
      indices.push(...face.map(id => id + nodeStart));
      for (let k = 0; k < 3; k++) {
        surface.add(face[k] + nodeStart);
        const a = face[k], b = face[(k + 1) % 3], key = [a, b].sort((a, b) => a - b).join(',');
        if (!skinSeen.has(key)) { skinSeen.add(key); addEdge(a, b, true); }
      }
    }
    const partScale = Number.isFinite(solid.complianceScale) ? Math.max(0, Math.min(1, solid.complianceScale)) : 1;
    // A solid may pass a function instead of one constant, so its rigidity can
    // decay smoothly from the root (stiff) to the free end (softer) without a
    // step between neighbouring nodes.
    const scaleAt = typeof solid.complianceScale === 'function' ? solid.complianceScale : null;
    const nodeT = solid.nodeT || null;
    for (let i = 0; i < volumes.length; i++) {
      if (!(volumes[i] > 0)) throw new Error('Ear solid contains an unconnected node');
      // Preserve body density even in a tiny branch tip. Capping inverse mass
      // made narrow horns disproportionately heavy, compressing their tets into
      // the inversion barrier and repeatedly driving the entire body at rest.
      invMass.push(1 / (volumes[i] * referenceMass));
      depth.push(surface.has(i + nodeStart) ? 0 : 1);
      const rawScale = scaleAt && nodeT ? scaleAt(nodeT[i]) : partScale;
      complianceScale.push(Number.isFinite(rawScale) ? Math.max(0, Math.min(1, rawScale)) : partScale);
    }
    // Root patch links use a surrounding body tetrahedron, rather than a single
    // anchor. Their rest distances constrain all three translations and rotation
    // and transmit the equal-and-opposite response through existing edge solves.
    const roots = Float64Array.from(solid.rootNodes.flatMap(id => local.slice(id * 3, id * 3 + 3)));
    // A branch attaches to the already appended stem, so its free end cannot
    // drift away while the stem bends. Ordinary roots still attach to the body.
    const parent = solid.parentPart == null ? null : parts.get(solid.parentPart);
    if (solid.parentPart != null && !parent) throw new Error('Soft branch parent must precede its branch');
    const rootBody = parent ? { ...bodyRest, _pos: nodes, tets: Int32Array.from(tets.slice(parent.tetStart * 4, (parent.tetStart + parent.tetCount) * 4)) } : bodyRest;
    const rootBinding = bindSurface(roots, rootBody);
    const rootLinks = [];
    for (let r = 0; r < solid.rootNodes.length; r++) {
      const ear = nodeStart + solid.rootNodes[r];
      for (let k = 0; k < 4; k++) {
        const anchor = rootBinding.ids[r * 4 + k];
        if (addAttachment(ear, anchor, nodes[ear * 3], nodes[ear * 3 + 1], nodes[ear * 3 + 2])) rootLinks.push([ear, anchor]);
      }
    }
    // The skin around an ear root is part of the same physical attachment.
    // Link the nearby body surface patch to the nearest root nodes so the
    // surrounding blocks follow the ear's swing instead of stretching a thin
    // seam at the root. Only ordinary body-surface nodes are included; ears,
    // branches and interior nodes keep their existing constraints.
    if (parent == null && solid.rootNodes.length) {
      let cx = 0, cy = 0, cz = 0;
      for (const id of solid.rootNodes) {
        const i = (nodeStart + id) * 3;
        cx += nodes[i]; cy += nodes[i + 1]; cz += nodes[i + 2];
      }
      cx /= solid.rootNodes.length; cy /= solid.rootNodes.length; cz /= solid.rootNodes.length;
      let patchRadius = 0;
      for (const id of solid.rootNodes) {
        const i = (nodeStart + id) * 3;
        patchRadius = Math.max(patchRadius, Math.hypot(nodes[i] - cx, nodes[i + 1] - cy, nodes[i + 2] - cz));
      }
      const catchRadius = Math.max(0.9, patchRadius * 2.6);
      const nearest = [];
      for (const anchor of body.surfaceIndices) {
        if (anchor >= bodyNodeCount) continue;
        const ax = nodes[anchor * 3], ay = nodes[anchor * 3 + 1], az = nodes[anchor * 3 + 2];
        if (Math.hypot(ax - cx, ay - cy, az - cz) > catchRadius) continue;
        nearest.length = 0;
        for (const id of solid.rootNodes) {
          const i = (nodeStart + id) * 3;
          const d = Math.hypot(nodes[i] - ax, nodes[i + 1] - ay, nodes[i + 2] - az);
          if (nearest.length < 3) { nearest.push({ id: nodeStart + id, d }); nearest.sort((a, b) => a.d - b.d); }
          else if (d < nearest[2].d) { nearest[2] = { id: nodeStart + id, d }; nearest.sort((a, b) => a.d - b.d); }
        }
        for (const { id: ear } of nearest) {
          if (addAttachment(ear, anchor, nodes[ear * 3], nodes[ear * 3 + 1], nodes[ear * 3 + 2])) rootLinks.push([ear, anchor]);
        }
      }
    }
    parts.set(solid.part, {
      nodeStart, nodeCount: local.length / 3, tetStart, tetCount: tets.length / 4 - tetStart, rootLinks,
      // Only the attachment patch may overlap the body. All free solid nodes,
      // including section centers, participate in body contact.
      rootNodes: Int32Array.from(solid.rootNodes, id => nodeStart + id),
      bodyContact: solid.bodyContact === true,
    });
  }
  return {
    ...body, positions: Float64Array.from(nodes), _pos: nodes,
    nodeCount: nodes.length / 3, bodyNodeCount, bodyTetCount, softParts: parts, attachmentEdges,
    tets: Int32Array.from(tets), tetCount: restVol.length, restVol: Float64Array.from(restVol),
    edges: Int32Array.from(edges), edgeCount: restLen.length, restLen: Float64Array.from(restLen),
    indices: Uint32Array.from(indices), skinEdges: Int32Array.from(skinEdges), skinEdgeCount: skinEdges.length / 2,
    surfaceIndices: Array.from(surface), surfaceNodeCount: surface.size,
    nodeDepth: Float64Array.from(depth), invMass: Float64Array.from(invMass),
    nodeComplianceScale: Float64Array.from(complianceScale),
  };
}
