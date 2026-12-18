// Pure photon tracer: no DOM, Three.js, import maps, or rendering backend.
import { Vec3 } from './caustics.math.js';
import { refract, fresnel, sampleNormal } from './caustics-optics.js';
import { rayGridDegree, reconstructRayGrid } from './caustics-reconstruction.js';
const clamp01 = v => Math.max(0, Math.min(1, v));

// Concentric square-to-disk mapping has constant area density and preserves
// grid neighbors. The equal-area sphere map below makes source cells uniform
// in solid angle without a polar seam or a collapsed row at the light axis.
function lightDisk(u, v) {
  if (u === 0 && v === 0) return [0, 0];
  const r = Math.abs(u) > Math.abs(v) ? u : v;
  const angle = Math.abs(u) > Math.abs(v) ? Math.PI/4*(v/u) : Math.PI/2-Math.PI/4*(u/v);
  return [r*Math.cos(angle),r*Math.sin(angle)];
}
function blur(src, dst, res) {
  // Zero outside the texture: filtering never creates energy at its edges.
  for (let z = 0; z < res; z++) for (let x = 0; x < res; x++) {
    let sum = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, zz = z + dz;
      // A small unit-weight binomial filter antialiases reconstructed cell
      // edges. Continuity comes from projected ray footprints, not this blur.
      const weight = (dx === 0 ? 2 : 1) * (dz === 0 ? 2 : 1);
      if (xx >= 0 && zz >= 0 && xx < res && zz < res) sum += src[zz * res + xx] * weight;
    }
    dst[z * res + x] = sum / 16;
  }
}


function attribute(array) { return { array, count: array.length, getX(i) {return this.array[i * (this.itemSize || 1)]}, getY(i) {return this.array[i*3+1]}, getZ(i) {return this.array[i*3+2]}, itemSize: 1 }; }
function xyzAttribute(array) { const a = attribute(array); a.count = array.length / 3; a.itemSize = 3; return a; }
export class CausticEngine {
  constructor() {
    for (const key of ['origin','dir','out','normal','geoNormal','point','center','axis','basisU','basisV','tangent','bitangent','mapNormal']) this['_' + key] = new Vec3();
    this._stack = []; this._hit = {t:Infinity, triangle:-1,u:0,v:0};
    this._geometry = {attributes:{position:xyzAttribute(new Float32Array())}, index:null};
  }
  _prepareMesh(state) {
    const geometry = this._geometry;
    geometry.attributes.position.array = state.positions;
    geometry.attributes.position.count = state.positions.length / 3;
    geometry.attributes.normal = state.normals ? xyzAttribute(state.normals) : null;
    if (state.indices) {
      // Keep the attribute object stable while the topology is unchanged.
      if (!geometry.index) geometry.index = attribute(state.indices);
      else { geometry.index.array = state.indices; geometry.index.count = state.indices.length; }
    }
    if (state.uvs) this._uvs = state.uvs;
    if (state.triangleParts) this._triangleParts = state.triangleParts;
    const map = state.normalMap;
    if (map?.data) this._normalPixels = {key:map.key, data:map.data};
    if (map && !map.data && this._normalPixels?.key !== map.key) throw new Error('Normal texture pixels were not supplied for this upload');
    this._normalMap = map ? {...map, data:map.data ?? this._normalPixels.data} : null;
    this._colors = state.vertexColors && state.colors ? state.colors : null;
    this._materialColor = state.materialColor || {r:1,g:1,b:1};
    const mesh = { matrixWorld: {elements: state.matrix}, updateWorldMatrix() {} };
    const position = geometry?.attributes?.position;
    if (!position || position.count < 3) return false;
    mesh.updateWorldMatrix(true, false);
    const index = geometry.index;
    const count = Math.floor((index ? index.count : position.count) / 3);
    if (!count) return false;
    let b = this._bvh;
    // Rebuild only for topology changes. Deformation/world transforms refit bounds.
    const rebuild = !b || b.geometry !== geometry || b.position !== position ||
      b.index !== index || b.indexVersion !== index?.version || b.count !== count || b.vertices.length !== position.count * 3;
    if (rebuild) {
      b = this._bvh = {
        geometry, position, index, indexVersion: index?.version, count,
        vertices: new Float64Array(position.count * 3),
        normals: new Float64Array(position.count * 3),
        triangles: new Uint32Array(count * 3),
        bounds: new Float64Array(count * 6), centers: new Float64Array(count * 3),
        order: Array.from({ length: count }, (_, i) => i), nodes: [], sign: 1,
      };
      for (let i = 0; i < count * 3; i++) b.triangles[i] = index ? index.getX(i) : i;
    }
    const v = b.vertices, normals = b.normals;
    const nAttr = geometry.attributes.normal;
    const m = mesh.matrixWorld.elements;
    const nm = state.normalMatrix;
    for (let i = 0; i < position.count; i++) {
      const j = i * 3, x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      v[j] = m[0] * x + m[4] * y + m[8] * z + m[12];
      v[j + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      v[j + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (nAttr) {
        const nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
        normals[j] = nm[0] * nx + nm[3] * ny + nm[6] * nz;
        normals[j + 1] = nm[1] * nx + nm[4] * ny + nm[7] * nz;
        normals[j + 2] = nm[2] * nx + nm[5] * ny + nm[8] * nz;
        const len = Math.hypot(normals[j], normals[j + 1], normals[j + 2]) || 1;
        normals[j] /= len; normals[j + 1] /= len; normals[j + 2] /= len;
      }
    }
    b.hasNormals = Boolean(nAttr);
    let volume = 0;
    const partVolumes = new Map();
    // Each closed part can have its own winding (mirrored ears reverse it).
    // Relative coordinates keep the winding test stable far from the origin.
    const rx = v[0], ry = v[1], rz = v[2];
    for (let i = 0; i < count; i++) {
      const a = b.triangles[i * 3] * 3, c = b.triangles[i * 3 + 1] * 3, d = b.triangles[i * 3 + 2] * 3;
      const k = i * 6, j = i * 3;
      for (let axis = 0; axis < 3; axis++) {
        b.bounds[k + axis] = Math.min(v[a + axis], v[c + axis], v[d + axis]);
        b.bounds[k + axis + 3] = Math.max(v[a + axis], v[c + axis], v[d + axis]);
        b.centers[j + axis] = (v[a + axis] + v[c + axis] + v[d + axis]) / 3;
      }
      const ax = v[a] - rx, ay = v[a + 1] - ry, az = v[a + 2] - rz;
      const bx = v[c] - rx, by = v[c + 1] - ry, bz = v[c + 2] - rz;
      const cx = v[d] - rx, cy = v[d + 1] - ry, cz = v[d + 2] - rz;
      const signedVolume = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      volume += signedVolume;
      const part = this._triangleParts?.[i] ?? 0;
      partVolumes.set(part, (partVolumes.get(part) ?? 0) + signedVolume);
    }
    b.sign = volume < 0 ? -1 : 1;
    b.partSigns = new Map(Array.from(partVolumes, ([part, value]) => [part, value < 0 ? -1 : 1]));
    if (rebuild) this._buildNode(0, count);
    this._refit(0);
    const root = b.nodes[0];
    this._center.set((root.min[0] + root.max[0]) / 2, (root.min[1] + root.max[1]) / 2, (root.min[2] + root.max[2]) / 2);
    b.radius = Math.hypot(root.max[0] - root.min[0], root.max[1] - root.min[1], root.max[2] - root.min[2]) * 0.5;
    b.epsilon = Math.max(1e-7, b.radius * 1e-6);
    return b.radius > 0;
  }


  _buildNode(start, end) {
    const b = this._bvh, id = b.nodes.length;
    const node = { start, end, left: -1, right: -1, min: [0, 0, 0], max: [0, 0, 0] };
    b.nodes.push(node);
    if (end - start > 8) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = start; i < end; i++) for (let a = 0; a < 3; a++) {
        const c = b.centers[b.order[i] * 3 + a];
        min[a] = Math.min(min[a], c); max[a] = Math.max(max[a], c);
      }
      let axis = 0;
      if (max[1] - min[1] > max[axis] - min[axis]) axis = 1;
      if (max[2] - min[2] > max[axis] - min[axis]) axis = 2;
      const sorted = b.order.slice(start, end).sort((a, c) => b.centers[a * 3 + axis] - b.centers[c * 3 + axis]);
      for (let i = 0; i < sorted.length; i++) b.order[start + i] = sorted[i];
      const mid = (start + end) >> 1;
      node.left = this._buildNode(start, mid);
      node.right = this._buildNode(mid, end);
    }
    return id;
  }

  _refit(id) {
    const b = this._bvh, n = b.nodes[id];
    n.min.fill(Infinity); n.max.fill(-Infinity);
    if (n.left >= 0) {
      this._refit(n.left); this._refit(n.right);
      const l = b.nodes[n.left], r = b.nodes[n.right];
      for (let a = 0; a < 3; a++) { n.min[a] = Math.min(l.min[a], r.min[a]); n.max[a] = Math.max(l.max[a], r.max[a]); }
    } else {
      for (let i = n.start; i < n.end; i++) {
        const j = b.order[i] * 6;
        for (let a = 0; a < 3; a++) { n.min[a] = Math.min(n.min[a], b.bounds[j + a]); n.max[a] = Math.max(n.max[a], b.bounds[j + a + 3]); }
      }
    }
  }

  _intersect(origin, dir, maxDistance, stats) {
    const b = this._bvh, stack = this._stack, hit = this._hit;
    hit.t = maxDistance; hit.triangle = -1;
    stack.length = 0; stack.push(0);
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;
    while (stack.length) {
      const node = b.nodes[stack.pop()];
      stats.bvhTests++;
      let near = 0, far = hit.t;
      // Explicit parallel-ray handling avoids 0 * Infinity NaNs at slab faces.
      for (let axis = 0; axis < 3 && far >= near; axis++) {
        const o = axis === 0 ? ox : axis === 1 ? oy : oz;
        const d = axis === 0 ? dx : axis === 1 ? dy : dz;
        if (Math.abs(d) < 1e-15) {
          if (o < node.min[axis] || o > node.max[axis]) far = -1;
        } else {
          let t0 = (node.min[axis] - o) / d, t1 = (node.max[axis] - o) / d;
          if (t0 > t1) { const swap = t0; t0 = t1; t1 = swap; }
          near = Math.max(near, t0); far = Math.min(far, t1);
        }
      }
      if (far < near) continue;
      if (node.left >= 0) { stack.push(node.left, node.right); continue; }
      const v = b.vertices;
      for (let i = node.start; i < node.end; i++) {
        stats.triangleTests++;
        const tri = b.order[i], a = b.triangles[tri * 3] * 3;
        const c = b.triangles[tri * 3 + 1] * 3, d = b.triangles[tri * 3 + 2] * 3;
        const e1x = v[c] - v[a], e1y = v[c + 1] - v[a + 1], e1z = v[c + 2] - v[a + 2];
        const e2x = v[d] - v[a], e2y = v[d + 1] - v[a + 1], e2z = v[d + 2] - v[a + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12 * Math.hypot(e1x, e1y, e1z) * Math.hypot(e2x, e2y, e2z)) continue;
        const inv = 1 / det, tx = ox - v[a], ty = oy - v[a + 1], tz = oz - v[a + 2];
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const w = (dx * qx + dy * qy + dz * qz) * inv;
        if (w < -1e-9 || u + w > 1 + 1e-9) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > b.epsilon * 0.25 && t < hit.t) { hit.t = t; hit.triangle = tri; hit.u = u; hit.v = w; }
      }
    }
    return hit.triangle >= 0 ? hit : null;
  }

  _hitNormal(hit) {
    const b = this._bvh, v = b.vertices, ns = b.normals;
    const a = b.triangles[hit.triangle * 3] * 3;
    const c = b.triangles[hit.triangle * 3 + 1] * 3, d = b.triangles[hit.triangle * 3 + 2] * 3;
    const ex = v[c] - v[a], ey = v[c + 1] - v[a + 1], ez = v[c + 2] - v[a + 2];
    const fx = v[d] - v[a], fy = v[d + 1] - v[a + 1], fz = v[d + 2] - v[a + 2];
    const sign = b.partSigns.get(this._triangleParts?.[hit.triangle] ?? 0) ?? b.sign;
    const g = this._geoNormal.set(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx).multiplyScalar(sign).normalize();
    const n = this._normal.copy(g);
    if (b.hasNormals) {
      const w = 1 - hit.u - hit.v;
      n.set(ns[a] * w + ns[c] * hit.u + ns[d] * hit.v,
        ns[a + 1] * w + ns[c + 1] * hit.u + ns[d + 1] * hit.v,
        ns[a + 2] * w + ns[c + 2] * hit.u + ns[d + 2] * hit.v).normalize();
      if (n.dot(g) < 0) n.negate();
      if (n.dot(g) < 0.2) n.copy(g);
    }
    const map = this._normalMap, uv = this._uvs;
    if (!map?.data || !uv || !(map.width > 0 && map.height > 0) ||
      (map.scale?.[0] === 0 && map.scale?.[1] === 0)) return n;
    const ai = a / 3 * 2, ci = c / 3 * 2, di = d / 3 * 2;
    const m = map.matrix ?? [1,0,0,0,1,0,0,0,1];
    const transformU = i => m[0] * uv[i] + m[3] * uv[i + 1] + m[6];
    const transformV = i => m[1] * uv[i] + m[4] * uv[i + 1] + m[7];
    const ua = transformU(ai), va = transformV(ai);
    const uc = transformU(ci), vc = transformV(ci), ud = transformU(di), vd = transformV(di);
    if (Math.abs((uc - ua) * (vd - va) - (ud - ua) * (vc - va)) < 1e-12) return n;
    // Three's derivative cotangent frame, evaluated on the deformed world
    // triangle. It preserves mirrored UV handedness and smooth shading normals.
    const q1x = fy * n.z - fz * n.y, q1y = fz * n.x - fx * n.z, q1z = fx * n.y - fy * n.x;
    const q0x = n.y * ez - n.z * ey, q0y = n.z * ex - n.x * ez, q0z = n.x * ey - n.y * ex;
    const t = this._tangent.set(q1x * (uc - ua) + q0x * (ud - ua),
      q1y * (uc - ua) + q0y * (ud - ua), q1z * (uc - ua) + q0z * (ud - ua));
    const bt = this._bitangent.set(q1x * (vc - va) + q0x * (vd - va),
      q1y * (vc - va) + q0y * (vd - va), q1z * (vc - va) + q0z * (vd - va));
    const length = Math.max(t.length(), bt.length());
    if (!(length > 1e-12)) return n;
    const w = 1 - hit.u - hit.v;
    const mapped = sampleNormal(map, ua * w + uc * hit.u + ud * hit.v,
      va * w + vc * hit.u + vd * hit.v, this._mapNormal);
    t.multiplyScalar(sign / length); bt.multiplyScalar(sign / length);
    n.multiplyScalar(mapped.z).addScaledVector(t, mapped.x).addScaledVector(bt, mapped.y).normalize();
    // An inverted shading normal cannot change which side is solid.
    if (n.dot(g) <= 0) n.copy(g);
    return n;
  }


  // The first solid receiver wins. Plate sides stop a ray rather than letting
  // floor light shine through an opaque plate. Hidden plates do not intercept.
  _receiver(origin, dir, state, eps, entered) {
    if (dir.y >= -1e-10) return null;
    let result = null;
    const plane = (target, circular) => {
      if (!target) return;
      let t = (target.y - origin.y) / dir.y;
      if (t < 0 && !(entered && origin.y >= target.y - 2 * eps)) return;
      t = Math.max(0, t);
      const hx = origin.x + dir.x * t, hz = origin.z + dir.z * t;
      if (hx < target.minX || hx > target.minX + target.width || hz < target.minZ || hz > target.minZ + target.depth) return;
      if (circular && (hx - state.plateX) ** 2 + (hz - state.plateZ) ** 2 > state.plateRadius ** 2) return;
      if (!result || t < result.t) result = {t, hx, hz, target};
    };
    plane(this._plateTarget, true); plane(this._floorTarget, false);
    if (state.plateVisible && result?.target === this._floorTarget) {
      const dx = origin.x - state.plateX, dz = origin.z - state.plateZ;
      const a = dir.x * dir.x + dir.z * dir.z;
      const b = 2 * (dx * dir.x + dz * dir.z), c = dx * dx + dz * dz - state.plateRadius ** 2;
      const discriminant = b * b - 4 * a * c;
      if (a > 1e-15 && discriminant >= 0) {
        const root = Math.sqrt(discriminant);
        for (const t of [(-b - root) / (2 * a), (-b + root) / (2 * a)]) {
          const y = origin.y + dir.y * t;
          if (t >= 0 && t < result.t && y <= state.plateTop && y >= state.plateBottom) result = {t, blocked:true};
        }
      }
    }
    return result;
  }

  trace(state) {
    const started = performance.now();
    this.res = state.res;
    if (this._topology !== state.topology) { this._bvh = null; this._geometry.index = null; this._uvs = null; this._triangleParts = null; this._topology = state.topology; }
    if (!this._prepareMesh(state)) return {stats:{hits:0}, targets:[], traceMs:performance.now()-started};
    const amount = clamp01(state.transmission), index = Math.max(1, Math.min(3, state.ior));
    const intensity = Math.max(0, state.lightIntensity), absorptionDistance = state.absorbDistance;
    const absorbDistance = absorptionDistance;
    const columns = Math.max(2, Math.floor(Math.sqrt(state.samples)));
    const rows = Math.max(2, Math.floor(state.samples / columns));
    const S = columns * rows, cells = (columns-1)*(rows-1), res = state.res;
    const rays = new Array(S);
    const st = {total:S, requestedSamples:state.samples, gridColumns:columns, gridRows:rows, hits:0, noEntry:0, noExit:0, tir:0, bounded:0, missPlate:0,
      outOfRim:0, blockedPlate:0, bvhTests:0, triangleTests:0, triangles:this._bvh.count,
      emittedEnergy:0, entryEnergy:0, transmittedEnergy:0, fresnelEnergy:0,
      absorbedEnergy:0, landedEnergy:0, escapedEnergy:0, discardedEnergy:0, boundedEnergy:0};
    const target = (kind, x, z, width, depth, y) => ({kind, minX:x, minZ:z, width, depth, y,
      rgb:Array.from({length:3},()=>new Float32Array(res*res)), hits:0, energy:0, weightX:0, weightZ:0, weightXX:0, weightZZ:0});
    const R = state.plateRadius;
    this._plateTarget = state.plateVisible ? target('plate',state.plateX-R,state.plateZ-R,2*R,2*R,state.plateTop) : null;
    const fb = state.floorBounds;
    this._floorTarget = Number.isFinite(state.floorY) ? target('floor',fb.minX,fb.minZ,fb.maxX-fb.minX,fb.maxZ-fb.minZ,state.floorY) : null;
    const origin = this._origin, dir = this._dir, out = this._out, point = this._point;
    const b = this._bvh, eps = b.epsilon;
    const axis = this._axis.copy(this._center).sub(state.lightPos);
    const distance = axis.length();
    if (distance > eps) axis.multiplyScalar(1 / distance); else axis.set(0, -1, 0);
    this._basisU.set(Math.abs(axis.y) < 0.9 ? 0 : 1, Math.abs(axis.y) < 0.9 ? 1 : 0, 0).cross(axis).normalize();
    this._basisV.crossVectors(axis, this._basisU);
    const cosMax = distance > b.radius ? Math.sqrt(Math.max(0, 1 - (b.radius / distance) ** 2)) : -1;
    const solidAngle = 2 * Math.PI * (1 - cosMax);
    // Fixed point-source radiant intensity. Uniform solid-angle photon sampling
    // supplies inverse-square falloff naturally (no per-frame peak normalization).
    const photonEnergy = 12 * solidAngle * amount * intensity / S;
    const triangleEnergy = 12 * solidAngle * amount * intensity / (2*cells);
    st.photonEnergy = photonEnergy; st.solidAngle = solidAngle;
    const absorption = 1 / Math.max(0.01, absorbDistance);
    const sigma = [state.tint?.r ?? 1, state.tint?.g ?? 1, state.tint?.b ?? 1].map(c => -Math.log(Math.max(1e-4, clamp01(c))) * absorption);
    const lamp = state.lightColor;
    const lr = Math.max(0, lamp?.r ?? 1), lg = Math.max(0, lamp?.g ?? 1), lb = Math.max(0, lamp?.b ?? 1);
    const luminance = (r,g,b) => .2126*r + .7152*g + .0722*b;
    st.emittedEnergy = photonEnergy * S * luminance(lr,lg,lb);
    const occupied = new Set();
    let hits = 0;
    for (let i = 0; i < S && amount > 0; i++) {
      const gx = i % columns, gy = Math.floor(i / columns);
      const degree = rayGridDegree(gx,gy,columns,rows);
      const rayEnergy = triangleEnergy * degree / 3;
      const [du,dv] = lightDisk(2*gx/(columns-1)-1,2*gy/(rows-1)-1);
      const cos = 1 - (du*du+dv*dv) * (1 - cosMax);
      const scale = Math.sqrt(Math.max(0,(1-cosMax)*(1+cos)));
      dir.copy(axis).multiplyScalar(cos).addScaledVector(this._basisU,du*scale).addScaledVector(this._basisV,dv*scale).normalize();
      origin.copy(state.lightPos); occupied.clear();
      let inside = false, entered = false, tirCount = 0, path = '';
      let exitX=0,exitY=0,exitZ=0;
      let er = rayEnergy * lr, eg = rayEnergy * lg, eb = rayEnergy * lb;
      const mediumColor = {...this._materialColor};
      const nextMediumColor = {...this._materialColor};
      const attenuate = length => {
        const before = luminance(er,eg,eb);
        er *= Math.exp(-(sigma[0]-Math.log(Math.max(1e-4,clamp01(mediumColor.r)))*absorption)*length);
        eg *= Math.exp(-(sigma[1]-Math.log(Math.max(1e-4,clamp01(mediumColor.g)))*absorption)*length);
        eb *= Math.exp(-(sigma[2]-Math.log(Math.max(1e-4,clamp01(mediumColor.b)))*absorption)*length);
        st.absorbedEnergy += before - luminance(er,eg,eb);
      };
      // Window panes and the opening between curtains clip incoming rays.
      const blocked = state.apertures?.some(a => {
        if (!a || (!a.rects && !a.bands)) return false;
        const t = (a.z - origin.z) / dir.z;
        // Light starts room-side of its own aperture plane: only test planes
        // strictly between the source and jelly, in the travel direction.
        if (!(t > eps) || !Number.isFinite(t)) return false;
        const x = origin.x + dir.x * t, y = origin.y + dir.y * t;
        // An explicit empty opening blocks all rays. Missing aperture data
        // means unrestricted light; those two states must remain distinct.
        if (a.bands) return !a.bands.some(b => {
          if (y < b[0] || y > b[1]) return false;
          const v = (y-b[0])/(b[1]-b[0]);
          const left=b[2]+(b[4]-b[2])*v, right=b[3]+(b[5]-b[3])*v;
          return x >= left && x <= right;
        });
        return !a.rects.some(r => x >= r[0] && x <= r[1] && y >= r[2] && y <= r[3]);
      });
      if (blocked) {
        st.blockedAperture = (st.blockedAperture || 0) + 1;
        st.discardedEnergy += luminance(er,eg,eb);
        continue;
      }
      // Bound every interface, including internal overlap boundaries and TIR.
      for (let step = 0; step < 24; step++) {
        const receiver = !inside ? this._receiver(origin, dir, state, eps, entered) : null;
        const hit = this._intersect(origin, dir, receiver ? Math.max(0, receiver.t) : Infinity, st);
        if (!hit) {
          const remaining = luminance(er,eg,eb);
          if (!entered) { st.noEntry++; st.escapedEnergy += remaining; break; }
          if (inside) { st.noExit++; st.discardedEnergy += remaining; break; }
          if (!receiver) { st.missPlate++; st.escapedEnergy += remaining; break; }
          if (receiver.blocked) { st.blockedPlate++; st.discardedEnergy += remaining; break; }
          const {hx, hz, target} = receiver;
          // One unresolved source cell remains a finite ray bundle. Project its
          // angular extent to the receiver, including the grazing-plane stretch.
          const sourcePitch=2*b.radius/Math.min(columns-1,rows-1);
          const bundleRadius=Math.min(4*sourcePitch,Math.sqrt(solidAngle/(cells*Math.PI)) *
            (Math.hypot(exitX-state.lightPos.x,exitY-state.lightPos.y,exitZ-state.lightPos.z)+receiver.t) /
            Math.sqrt(Math.max(.1,-dir.y)));
          rays[i] = {hx,hz,target,degree,path,exitX,exitY,exitZ,bundleRadius,
            dx:dir.x,dy:dir.y,dz:dir.z,r:er,g:eg,b:eb};
          target.hits++; target.energy += remaining;
          target.weightX += hx * remaining; target.weightZ += hz * remaining;
          target.weightXX += hx * hx * remaining; target.weightZZ += hz * hz * remaining;
          st.landedEnergy += remaining; hits++; break;
        }
        point.copy(origin).addScaledVector(dir, hit.t);
        const n = this._hitNormal(hit), g = this._geoNormal;
        const entering = dir.dot(g) < 0, part = this._triangleParts?.[hit.triangle] ?? 0;
        if (this._colors) {
          const bvh = this._bvh, a=bvh.triangles[hit.triangle*3]*3, c=bvh.triangles[hit.triangle*3+1]*3, d=bvh.triangles[hit.triangle*3+2]*3, w=1-hit.u-hit.v;
          nextMediumColor.r=this._materialColor.r*(this._colors[a]*w + this._colors[c]*hit.u + this._colors[d]*hit.v);
          nextMediumColor.g=this._materialColor.g*(this._colors[a+1]*w + this._colors[c+1]*hit.u + this._colors[d+1]*hit.v);
          nextMediumColor.b=this._materialColor.b*(this._colors[a+2]*w + this._colors[c+2]*hit.u + this._colors[d+2]*hit.v);
        }
        // Each closed body/ear is one volume. Overlap belongs to their union:
        // crossing a hidden interior wall must not invent an air interface.
        if (!entered && !entering && !occupied.has(part)) {
          occupied.add(part); inside = true;
          Object.assign(mediumColor,nextMediumColor);
        }
        if (inside) attenuate(hit.t);
        const nextCount = occupied.size + (entering ? (occupied.has(part) ? 0 : 1) : (occupied.has(part) ? -1 : 0));
        const nextInside = nextCount > 0;
        if (inside === nextInside) {
          if (entering) occupied.add(part); else occupied.delete(part);
          out.copy(dir);
        } else {
          const n1 = inside ? index : 1, n2 = nextInside ? index : 1;
          if (!entering) n.negate();
          if (dir.dot(n) >= -1e-6) n.copy(g).multiplyScalar(entering ? 1 : -1);
          let transmitted = refract(dir, n, n1 / n2, out);
          // A shading normal cannot send a transmitted ray into the old solid.
          if (transmitted && out.dot(g) * (entering ? -1 : 1) <= 0) {
            n.copy(g).multiplyScalar(entering ? 1 : -1);
            transmitted = refract(dir, n, n1 / n2, out);
          }
          if (transmitted) {
            const before = luminance(er,eg,eb), pass = 1 - fresnel(Math.max(0, -dir.dot(n)), n1, n2);
            er *= pass; eg *= pass; eb *= pass; st.fresnelEnergy += before - luminance(er,eg,eb);
            if (nextInside && !inside) Object.assign(mediumColor,nextMediumColor);
            if (nextInside && !entered) st.entryEnergy += luminance(er,eg,eb);
            if (!nextInside) {
              st.transmittedEnergy += luminance(er,eg,eb);
              exitX=point.x; exitY=point.y; exitZ=point.z;
            }
            path += nextInside ? `i${part};` : `o${part};`;
            if (entering) occupied.add(part); else occupied.delete(part);
            inside = nextInside; entered = true;
          } else {
            out.copy(dir).addScaledVector(n, -2 * dir.dot(n));
            if (out.dot(g) * (entering ? 1 : -1) <= 0) {
              n.copy(g).multiplyScalar(entering ? 1 : -1);
              out.copy(dir).addScaledVector(n, -2 * dir.dot(n));
            }
            st.tir++; tirCount++; path += `r${part};`;
          }
        }
        const remaining = luminance(er,eg,eb);
        if (tirCount > 4 || remaining < rayEnergy * 1e-8 || step === 23) {
          st.bounded++; st.boundedEnergy += remaining; st.discardedEnergy += remaining; break;
        }
        dir.copy(out).normalize();
        // Moving along the ray preserves its exact line at IOR=1. Include the
        // skipped internal segment in Beer attenuation so path length is stable.
        origin.copy(point).addScaledVector(dir, eps);
        if (inside) attenuate(eps);
      }
    }

    Object.assign(st,reconstructRayGrid(rays,columns,rows,res,{
      sourcePitch:2*b.radius/Math.min(columns-1,rows-1),
      acceptsFootprint:(ray,hx,hz)=> {
        // Follow the finite bundle to this pixel. The first solid receiver must
        // still be the same one, so floor footprints cannot cross an opaque rim.
        this._origin.set(ray.exitX,ray.exitY,ray.exitZ);
        this._dir.set(hx-ray.exitX,ray.target.y-ray.exitY,hz-ray.exitZ).normalize();
        if (Math.abs(ray.target.y-ray.exitY)<eps) return Math.hypot(hx-ray.hx,hz-ray.hz)<2*b.radius/Math.min(columns-1,rows-1);
        const receiver=this._receiver(this._origin,this._dir,state,eps,true);
        return receiver && !receiver.blocked && receiver.target===ray.target;
      },
    }));
    st.hits = hits;
    const targets = [this._plateTarget, this._floorTarget].filter(Boolean);
    for (const target of targets) {
      const scratch = new Float32Array(res*res);
      for (const channel of target.rgb) for(let pass=0;pass<Math.max(1,Math.round(res/96));pass++) {
        scratch.set(channel); blur(scratch,channel,res);
      }
      // Clip reconstruction to the physical receiver; it cannot bleed over the rim.
      const area = target.width * target.depth / (res * res);
      const radiance = new Float32Array(res*res*3);
      let peak=0, sum=0, litPixels=0, peakX=0, peakZ=0;
      for (let z=0;z<res;z++) for (let x=0;x<res;x++) {
        const i=z*res+x, wx=target.minX+(x+.5)*target.width/res, wz=target.minZ+(z+.5)*target.depth/res;
        const onPlate = (wx-state.plateX)**2+(wz-state.plateZ)**2 <= R*R;
        const masked = target.kind==='plate' && !onPlate;
        let lum=0;
        if (!masked) for (let c=0;c<3;c++) { const v=target.rgb[c][i]/area; radiance[i*3+c]=v; lum+=v*[.2126,.7152,.0722][c]; }
        if(lum>peak){peak=lum;peakX=wx;peakZ=wz;} if(lum>1e-9)litPixels++; sum+=lum*area;
      }
      target.radiance=radiance; target.peak=peak; target.sum=sum;
      target.peakPosition={x:peakX,z:peakZ};target.litArea=litPixels*area;
      target.peakToLitMean=peak/Math.max(1e-12,sum/Math.max(area,target.litArea));
      target.centroid=target.energy>0 ? {x:target.weightX/target.energy,z:target.weightZ/target.energy} : null;
      target.spotVariance = target.energy > 0 ? Math.max(0,
        (target.weightXX + target.weightZZ) / target.energy - target.centroid.x ** 2 - target.centroid.z ** 2) : 0;
      delete target.rgb;
    }
    st.plateHits=this._plateTarget?.hits??0; st.floorHits=this._floorTarget?.hits??0;
    st.receivedEnergy=targets.reduce((s,t)=>s+t.sum,0);
    st.reconstructionLoss = st.landedEnergy - st.receivedEnergy;
    st.energyBalanceError = st.emittedEnergy - st.fresnelEnergy - st.absorbedEnergy - st.landedEnergy - st.escapedEnergy - st.discardedEnergy;
    return {stats:st, targets, traceMs:performance.now()-started};
  }
}

