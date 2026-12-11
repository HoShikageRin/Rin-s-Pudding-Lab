/**
 * Conforming XPBD solid: a relaxed, uniformly seeded Delaunay disc is
 * extruded along the measured body profile. Globally ordered prism diagonals
 * agree across all shared faces. The curved top and complete bottom disc use
 * the same solid nodes; there are no detached skins or anchored free nodes.
 * Surface triangles and wire edges are extracted from actual tetrahedron faces.
 * Public output fields remain compatible with the body and solver modules.
 */

function tetVol(px, i0, i1, i2, i3) {
  const ax = px[i1 * 3] - px[i0 * 3], ay = px[i1 * 3 + 1] - px[i0 * 3 + 1], az = px[i1 * 3 + 2] - px[i0 * 3 + 2];
  const bx = px[i2 * 3] - px[i0 * 3], by = px[i2 * 3 + 1] - px[i0 * 3 + 1], bz = px[i2 * 3 + 2] - px[i0 * 3 + 2];
  const cx = px[i3 * 3] - px[i0 * 3], cy = px[i3 * 3 + 1] - px[i0 * 3 + 1], cz = px[i3 * 3 + 2] - px[i0 * 3 + 2];
  return ((by * cz - bz * cy) * ax + (bz * cx - bx * cz) * ay + (bx * cy - by * cx) * az) / 6;
}

/* ---------------- 2D Delaunay（Bowyer-Watson） ---------------- */

/**
 * @param {number[]} px x 坐标数组
 * @param {number[]} pz z 坐标数组
 * @returns {number[][]} 三角形索引三元组（已去掉超级三角形）
 */
function delaunay2D(px, pz) {
  const n = px.length;
  if (n < 3) return [];

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    if (px[i] < minX) minX = px[i];
    if (px[i] > maxX) maxX = px[i];
    if (pz[i] < minZ) minZ = pz[i];
    if (pz[i] > maxZ) maxZ = pz[i];
  }
  const dmax = Math.max(maxX - minX, maxZ - minZ) || 1;
  const midX = (minX + maxX) / 2, midZ = (minZ + maxZ) / 2;

  // 点集：真实点 + 3 个超级三角形顶点
  const gx = px.slice();
  const gz = pz.slice();
  const s0 = n, s1 = n + 1, s2 = n + 2;
  gx.push(midX - 20 * dmax, midX + 20 * dmax, midX);
  gz.push(midZ - 20 * dmax, midZ - 20 * dmax, midZ + 20 * dmax);

  // 三角形存储：a,b,c, cx,cz,r2
  const tA = [], tB = [], tC = [], tCX = [], tCZ = [], tR2 = [];

  function circum(a, b, c) {
    const ax = gx[a], az = gz[a];
    const bx = gx[b], bz = gz[b];
    const cx = gx[c], cz = gz[c];
    const d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
    if (Math.abs(d) < 1e-14) {   // 退化三角形：给一个几乎无穷大的圆
      return [ax, az, 1e18];
    }
    const a2 = ax * ax + az * az;
    const b2 = bx * bx + bz * bz;
    const c2 = cx * cx + cz * cz;
    const ux = (a2 * (bz - cz) + b2 * (cz - az) + c2 * (az - bz)) / d;
    const uz = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    return [ux, uz, (ax - ux) * (ax - ux) + (az - uz) * (az - uz)];
  }

  function pushTri(a, b, c) {
    // 统一为逆时针（(b-a) × (c-a) > 0）
    const cross = (gx[b] - gx[a]) * (gz[c] - gz[a]) - (gz[b] - gz[a]) * (gx[c] - gx[a]);
    if (cross < 0) { const t = b; b = c; c = t; }
    const cc = circum(a, b, c);
    tA.push(a); tB.push(b); tC.push(c);
    tCX.push(cc[0]); tCZ.push(cc[1]); tR2.push(cc[2]);
  }

  pushTri(s0, s1, s2);

  const bad = [];
  const edgeKeys = new Map();

  for (let p = 0; p < n; p++) {
    const x = gx[p], z = gz[p];
    bad.length = 0;
    for (let t = 0; t < tA.length; t++) {
      const dx = x - tCX[t], dz = z - tCZ[t];
      if (dx * dx + dz * dz <= tR2[t] * (1 + 1e-9) + 1e-12) bad.push(t);
    }
    if (!bad.length) continue;   // 理论上不会发生

    edgeKeys.clear();
    for (let bi = 0; bi < bad.length; bi++) {
      const t = bad[bi];
      const tri = [tA[t], tB[t], tC[t]];
      for (let e = 0; e < 3; e++) {
        const u = tri[e], v2 = tri[(e + 1) % 3];
        const lo = u < v2 ? u : v2, hi = u < v2 ? v2 : u;
        const key = lo * 100003 + hi;
        const rec = edgeKeys.get(key);
        if (rec) rec.count++;
        else edgeKeys.set(key, { lo, hi, count: 1 });
      }
    }

    // 删掉坏三角形（从后往前删，避免索引错位）
    bad.sort((a, b) => b - a);
    for (let bi = 0; bi < bad.length; bi++) {
      const t = bad[bi];
      tA.splice(t, 1); tB.splice(t, 1); tC.splice(t, 1);
      tCX.splice(t, 1); tCZ.splice(t, 1); tR2.splice(t, 1);
    }

    // 空腔边界（只出现一次的边）→ 与 p 连成新三角形
    for (const rec of edgeKeys.values()) {
      if (rec.count !== 1) continue;
      pushTri(rec.lo, rec.hi, p);
    }
  }

  const out = [];
  for (let t = 0; t < tA.length; t++) {
    if (tA[t] >= n || tB[t] >= n || tC[t] >= n) continue;   // 含超级顶点
    out.push([tA[t], tB[t], tC[t]]);
  }
  return out;
}

/* ---------------- 确定性随机（让顶点分布自然一点） ---------------- */
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * 圆盘内「六方密排同心环」播种：环距 = spacing·(√3/2)，相邻环角度错开半格。
 *
 * 比随机抛点更接近正三角网格 —— 随机撒点在外圈附近必然出现「一圈大小不一的
 * 拉长三角形」，而同心环播种天生就是一格一格的六方格子，再配合 Lloyd 松弛
 * 就能做到「三角大小大体一致、没有中心放射辐条」。
 *
 * @param {number} R 圆盘半径（不含外圈那批固定点）
 * @param {number} spacing 目标点间距
 * @param {boolean} wantCenter 是否强制放一个圆心点
 */
export function seedDiscRings(R, spacing, wantCenter = true) {
  const out = [];
  if (wantCenter) out.push(0, 0);
  const h = Math.max(1e-4, spacing * Math.sqrt(3) / 2);   // 环距
  const maxR = Math.max(0, R - spacing * 0.42);           // 离外圈留一点，避免贴边刀片三角形
  let ring = 0;
  for (let r = h; r <= maxR + 1e-9; r += h) {
    ring++;
    const n = Math.max(3, Math.round((2 * Math.PI * r) / spacing));
    const off = (ring % 2) ? 0 : Math.PI / n;             // 相邻环错开半格
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * Math.PI * 2;
      out.push(Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  return out;
}

/**
 * 圆盘内「抛点法」撒出近均匀的点（不含外圈），返回 [x, z, ...] 交替数组。
 * 抛点法没有放射状结构，三角大小自然一致。
 *
 * @param {number} R 圆盘半径
 * @param {number} spacing 目标点间距
 * @param {() => number} rng 随机源
 * @param {boolean} wantCenter 是否强制放一个圆心点
 * @param {number} countHint 期望点数（不精确，给个大概即可）
 */
export function scatterDisc(R, spacing, rng, wantCenter = true, countHint = null) {
  const out = [];
  const s2 = spacing * 0.93;
  const s2sq = s2 * s2;
  const maxR = Math.max(0, R - spacing * 0.42);     // 离外圈留一点距离，避免贴边产生刀片三角形
  const cell = Math.max(1e-4, s2);
  const hash = new Map();
  const keyOf = (x, z) => (Math.floor(x / cell) * 73856093) ^ (Math.floor(z / cell) * 19349663);

  const tooClose = (x, z) => {
    const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = hash.get(((gx + dx) * 73856093) ^ ((gz + dz) * 19349663));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 2) {
          const ex = bucket[i] - x, ez = bucket[i + 1] - z;
          if (ex * ex + ez * ez < s2sq) return true;
        }
      }
    }
    return false;
  };
  const addPt = (x, z) => {
    const k = keyOf(x, z);
    let bucket = hash.get(k);
    if (!bucket) { bucket = []; hash.set(k, bucket); }
    bucket.push(x, z);
    out.push(x, z);
  };

  // 圆心必有一个点（去掉中心空洞，但不再是「放射轴」的极点）
  if (wantCenter) addPt(0, 0);

  const target = Math.max(0, countHint != null
    ? countHint
    : Math.round((Math.PI * maxR * maxR) / (spacing * spacing * 0.92)));
  const have = wantCenter ? 1 : 0;
  let guard = target * 60 + 4000;
  while (out.length / 2 < have + target && guard-- > 0) {
    const rr = Math.sqrt(rng()) * maxR;
    const aa = rng() * Math.PI * 2;
    const x = Math.cos(aa) * rr, z = Math.sin(aa) * rr;
    if (tooClose(x, z)) continue;
    addPt(x, z);
  }
  return out;
}

/**
 * 圆盘点集的 Lloyd（质心）松弛：让「撒出来的点」更接近正三角网格。
 *
 *   · 外圈点（前 fixedCount 个）固定不动 —— 它们要和主体环焊接；
 *   · 圆心点可选固定，避免松弛时被推偏、出现中心空洞；
 *   · 每个自由点被拉向「它相邻三角形重心的平均」，2~3 次就足够均匀。
 *
 * 这一步不动拓扑、只挪点，所以边界依旧严丝合缝，只是三角大小更一致、
 * 边缘不再出现细长刀片三角形。
 *
 * @param {number[]} px  x 坐标（原地修改）
 * @param {number[]} pz  z 坐标（原地修改）
 * @param {number} fixedCount 前多少个点固定（外圈）
 * @param {number} maxR 自由点允许的最大半径
 * @param {number} [iters=3] 迭代次数
 * @param {boolean} [pinCenter=true] 是否把第一个自由点钉在圆心
 */
function relaxDiscPoints(px, pz, fixedCount, maxR, iters = 8, pinCenter = true) {
  const n = px.length;
  const firstFree = fixedCount + (pinCenter ? 1 : 0);
  if (n - firstFree < 3) return;

  for (let it = 0; it < iters; it++) {
    const tris = delaunay2D(px, pz);
    if (!tris.length) return;

    const sx = new Float64Array(n);
    const sz = new Float64Array(n);
    const cnt = new Int32Array(n);
    for (let t = 0; t < tris.length; t++) {
      const a = tris[t][0], b = tris[t][1], c = tris[t][2];
      const cx = (px[a] + px[b] + px[c]) / 3;
      const cz = (pz[a] + pz[b] + pz[c]) / 3;
      sx[a] += cx; sz[a] += cz; cnt[a]++;
      sx[b] += cx; sz[b] += cz; cnt[b]++;
      sx[c] += cx; sz[c] += cz; cnt[c]++;
    }

    // 松弛强度：越靠外越小，避免点被推到外圈上产生退化三角形
    for (let i = firstFree; i < n; i++) {
      if (!cnt[i]) continue;
      let tx = sx[i] / cnt[i];
      let tz = sz[i] / cnt[i];
      const r = Math.hypot(tx, tz);
      if (r > maxR && r > 1e-9) { const k = maxR / r; tx *= k; tz *= k; }
      // 前期大步收敛，后期小步微调（配合更多迭代次数 → 三角更接近正三角）
      const w = it === 0 ? 0.85 : 0.62;
      px[i] += (tx - px[i]) * w;
      pz[i] += (tz - pz[i]) * w;
    }
  }
}

/** A shared disc triangulation extruded through the measured profile.
 * Every displayed triangle is an actual boundary face of the solid. */
export function buildJellyGrid(o) {
  const rows = Math.max(4, o.rows | 0), cols = Math.max(8, o.cols | 0);
  const radial = Math.max(2, o.radial | 0);
  const H = o.height, bottom = o.bottom == null ? 0 : o.bottom, top = bottom + H;
  const radiusAt = y => Math.max(0, o.radiusAt(Math.max(bottom, Math.min(top, y))));
  let Rmax = 0;
  for (let i = 0; i <= 64; i++) Rmax = Math.max(Rmax, radiusAt(bottom + H * i / 64));
  Rmax = Math.max(Rmax, 1e-4);
  // Keep the cap broad enough to avoid a ring of almost coincident tip nodes.
  const capY = bottom + H * 0.82;
  const Rcap = Math.max(radiusAt(capY), Rmax * 0.08);
  const px = [], pz = [];
  for (let i = 0; i < cols; i++) {
    const a = i * 2 * Math.PI / cols;
    px.push(Math.cos(a)); pz.push(Math.sin(a));
  }
  const spacing = Math.min(2 * Math.PI / cols, 1 / radial);
  const seed = seedDiscRings(1, spacing, true);
  for (let i = 0; i < seed.length; i += 2) { px.push(seed[i]); pz.push(seed[i + 1]); }
  relaxDiscPoints(px, pz, cols, 1 - spacing * 0.42, 6, true);
  const triangles = delaunay2D(px, pz).map(t => t.slice().sort((a,b) => a-b));
  const n = px.length, pos = [], nodeDepth = [];
  // The last layer follows the actual curved top; its rim meets the side at capY.
  for (let j = 0; j <= rows; j++) {
    const y = bottom + (capY - bottom) * j / rows;
    const R = j === rows ? Rcap : Math.max(radiusAt(y), Rmax * 1e-5);
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(px[i], pz[i]);
      let yy = y;
      if (j === rows) {
        const target = r * Rcap;
        let lo = capY, hi = top;
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          if (radiusAt(mid) > target) lo = mid; else hi = mid;
        }
        yy = r < 1e-10 ? top : (lo + hi) / 2;
      }
      pos.push(px[i] * R, yy, pz[i] * R);
      nodeDepth.push(j === rows || j === 0 || i < cols ? 0 : Math.min(1, 1-r));
    }
  }
  // Use the same diagonal on every shared vertical face, including the seam.
  const tets = [], restVol = [];
  const add = (a,b,c,d) => {
    let v = tetVol(pos,a,b,c,d);
    if (!Number.isFinite(v) || Math.abs(v) < H * Rmax * Rmax * 1e-13) throw new Error('Degenerate profile tetrahedron');
    if (v < 0) { const swap=b; b=c; c=swap; v=-v; }
    tets.push(a,b,c,d); restVol.push(v);
  };
  for (let j = 0; j < rows; j++) for (const tri of triangles) {
    const a=j*n+tri[0], b=j*n+tri[1], c=j*n+tri[2];
    const A=a+n, B=b+n, C=c+n;
    add(a,b,c,C); add(a,b,B,C); add(a,A,B,C);
  }
  const faceMap = new Map();
  for (let t=0;t<tets.length;t+=4) {
    const [a,b,c,d]=tets.slice(t,t+4);
    for (const face of [[a,c,b],[a,b,d],[a,d,c],[b,c,d]]) {
      const key=face.slice().sort((x,y)=>x-y).join(',');
      const old=faceMap.get(key);
      if (old) old.count++; else faceMap.set(key,{face,count:1});
    }
  }
  const indices=[], surfaceSet=new Set();
  for (const {face,count} of faceMap.values()) if(count===1) {
    indices.push(...face); for(const id of face) surfaceSet.add(id);
  }
  const nodeCount=pos.length/3, edges=[], restLen=[], skinEdges=[];
  const seen=new Set(), skinSeen=new Set();
  const edge=(a,b,skin=false)=>{
    const lo=Math.min(a,b),hi=Math.max(a,b),key=lo*nodeCount+hi;
    if(skin) { if(!skinSeen.has(key)){skinSeen.add(key);skinEdges.push(lo,hi);} return; }
    if(seen.has(key))return; seen.add(key); edges.push(lo,hi);
    restLen.push(Math.hypot(pos[a*3]-pos[b*3],pos[a*3+1]-pos[b*3+1],pos[a*3+2]-pos[b*3+2]));
  };
  const nodeVol=new Float64Array(nodeCount);
  for(let t=0;t<tets.length;t+=4) for(let a=0;a<4;a++) {
    nodeVol[tets[t+a]]+=restVol[t/4]/4;
    for(let b=a+1;b<4;b++)edge(tets[t+a],tets[t+b]);
  }
  for(let i=0;i<indices.length;i+=3) {edge(indices[i],indices[i+1],true);edge(indices[i+1],indices[i+2],true);edge(indices[i+2],indices[i],true);}
  const ref=nodeVol.reduce((a,b)=>a+b,0)/nodeCount;
  const invMass=Float64Array.from(nodeVol,v=>ref/v);
  const mean=invMass.reduce((a,b)=>a+b,0)/nodeCount;
  for(let i=0;i<nodeCount;i++)invMass[i]=Math.min(invMass[i],mean*4);
  const uvs=new Float32Array(nodeCount*2);
  for(let j=0;j<=rows;j++)for(let i=0;i<n;i++){uvs[(j*n+i)*2]=0.5+px[i]*0.5;uvs[(j*n+i)*2+1]=j/rows;}
  return {
    positions:Float32Array.from(pos), _pos:pos, indices:Uint32Array.from(indices),uvs,
    nodeCount, surfaceNodeCount:surfaceSet.size,surfaceIndices:Array.from(surfaceSet),
    rows,cols,radial,Rbot:radiusAt(bottom),Rcap,
    capTriCount:triangles.length,capNodeCount:n,bottomTriCount:triangles.length,bottomNodeCount:n,
    tets:Int32Array.from(tets),tetCount:restVol.length,restVol:Float64Array.from(restVol),
    edges:Int32Array.from(edges),edgeCount:restLen.length,restLen:Float64Array.from(restLen),
    skinEdges:Int32Array.from(skinEdges),skinEdgeCount:skinEdges.length/2,
    invMass,totalMass:1,nodeDepth:Float64Array.from(nodeDepth),dropped:0,anchoredFree:new Int32Array(0),
  };
}
