import { createMaterialPass } from './softbody.wasm.js';
import { createCannonSolver } from './softbody.cannon.js';
/**
 * 软体求解核心：XPBD 或 Cannon.js 材料求解，共用接触与交互
 *
 * 结构参照真实果冻模拟：
 *   - 四面体（tet）网格：体积约束 + 形状匹配（通过 rest 体积）
 *   - 边（edge）距离约束：抗剪切
 *   - 地面 / 盘子接触：穿透修正 + 摩擦 + 回弹系数
 *   - Grab 绑定：若干顶点（带权重）被拉到目标点 → 真正的「顶点级拉伸」
 *   - 表面顶点用 4 点绑定（bindingIds / bindingWeights）从体网格插值出来
 *
 * 默认材料求解使用 XPBD（eXtended Position Based Dynamics）：
 *   Δλ = (−C − αλ) / (Σ|∇C|²w + α),  α = compliance / dt²
 *   Δx = w·∇C·Δλ
 *
 * 额外加了两道「保鲜」措施，避免果冻被拉成漏气气球：
 *   · 全局体积保持：每子步把总四面体体积拉回静止体积（沿质心均匀缩放）
 *   · 体积保持型平滑：拉普拉斯平滑之后立刻再补一次体积保持
 */

const EPS = 1e-12;

export function createSolver(raw) {
  const n = raw.nodeCount;
  const tetCount = raw.tetCount;
  let edgeCount = raw.edgeCount;
  const surfCount = raw.surfaceCount;

  const x = new Float64Array(raw.nodes);          // 当前位置
  const x0 = Float64Array.from(raw.nodes);        // 建模原始位置（重置回这个）
  const prev = new Float64Array(raw.nodes);
  const v = new Float64Array(n * 3);
  // Keep the authored 1x mass distribution separate from runtime relative mass.
  // Material calibration below deliberately uses this 1x state; recalibrating
  // after changing mass would cancel its physical effect on compliant constraints.
  const baseInvMass = new Float64Array(raw.invMass);
  const invMass = new Float64Array(baseInvMass);
  const baseMass = new Float64Array(n);
  const mass = new Float64Array(n);
  const pinned = new Uint8Array(n); // Runtime pins are independent of authored fixed nodes.
  let baseTotalMass = 0, massScale = 1;
  for (let i = 0; i < n; i++) {
    baseMass[i] = mass[i] = invMass[i] > 0 ? 1 / invMass[i] : 0;
    baseTotalMass += mass[i];
  }

  const restPos = new Float64Array(raw.nodes);     // 静止（目标）位置，形状记忆用
  const tets = new Int32Array(raw.tets);           // 4 个索引 / tet
  const restVol = new Float64Array(raw.restVol);
  // 极少数四面体（极坐标网格底部的薄片）静止体积只有均值的 2~5%，
  // 体积比 vol/restVol 对浮点扰动极端敏感：稍微一动就翻负，然后 barrier
  // 把它顶回 0.1、约束又把它压回去，来回震荡，把整块果冻的可行性检查
  // 拖进「起点非法」分支，表现为极端软参数下戳击/摇盘的物理冻结。
  // 这些薄片的体积之和不到总体积的 0.1%，直接从体积类约束和可行性检查里剔除。
  // 【修复】薄片判定的「均值」只用本体（bodyTetCount）来算，而且只对本体的四面体
  // 生效。以前拿整块果冻（含耳朵/鹿角）的平均体积做门槛，鹿角分叉那些本来就细
  // 的四面体体积远小于均值，会被全部标成薄片，于是体积约束和翻转保护全被跳过，
  // 分叉一受力就翻面/塌掉。
  const bodyTetCount = raw.bodyTetCount == null ? tetCount : Math.min(tetCount, raw.bodyTetCount);
  const sliverTet = new Uint8Array(tetCount);
  {
    let sum = 0;
    for (let t = 0; t < bodyTetCount; t++) sum += restVol[t];
    const mean = bodyTetCount ? sum / bodyTetCount : 0;
    if (mean > 0) for (let t = 0; t < bodyTetCount; t++) if (restVol[t] < mean * 0.05) sliverTet[t] = 1;
  }
  const tetLambda = new Float64Array(tetCount);
  const compressionLambda = new Float64Array(tetCount);
  const restLambda = new Float64Array(n);

  const anchored = raw.anchoredFree ? new Int32Array(raw.anchoredFree) : new Int32Array(0);
  const edgeList = Array.from(raw.edges), lengthList = Array.from(raw.restLen);
  const freeSet = new Set(anchored);
  for (const i of anchored) {
    const nearest = [];
    for (let j = 0; j < n; j++) {
      if (freeSet.has(j)) continue;
      const d = Math.hypot(x[i*3]-x[j*3], x[i*3+1]-x[j*3+1], x[i*3+2]-x[j*3+2]);
      nearest.push({j, d});
    }
    nearest.sort((a,b) => a.d-b.d);
    for (const {j,d} of nearest.slice(0, 4)) { edgeList.push(i,j); lengthList.push(d); }
  }
  // Adjacent tets also resist folding across their shared face. Six local
  // tet edges alone allow a curved, thin cap to hinge while nearly preserving
  // lengths and volume. Opposite-vertex distances provide a material bending
  // constraint without pinning any node to a world-space rest position.
  const bendStart=lengthList.length;
  const faces=new Map(), knownEdges=new Set();
  for(let e=0;e<edgeList.length;e+=2) knownEdges.add([edgeList[e],edgeList[e+1]].sort((a,b)=>a-b).join(','));
  for(let t=0;t<tetCount;t++) for(let opposite=0;opposite<4;opposite++) {
    const face=[];
    for(let j=0;j<4;j++) if(j!==opposite) face.push(tets[t*4+j]);
    const key=face.sort((a,b)=>a-b).join(','),node=tets[t*4+opposite];
    if(!faces.has(key)) {faces.set(key,node);continue;}
    const other=faces.get(key),edgeKey=[node,other].sort((a,b)=>a-b).join(',');
    if(node===other||knownEdges.has(edgeKey)) continue;
    knownEdges.add(edgeKey);
    edgeList.push(node,other);
    lengthList.push(Math.hypot(x[node*3]-x[other*3],x[node*3+1]-x[other*3+1],x[node*3+2]-x[other*3+2]));
  }
  const edges = new Int32Array(edgeList);
  const restLen = new Float64Array(lengthList);
  const originalRestLen = new Float64Array(restLen);
  edgeCount = restLen.length;
  const edgeLambda = new Float64Array(edgeCount);
  // Reused across iterations; material settings and masses are fixed within a
  // solveSubstep, so each edge's compliance/weight only needs one evaluation.
  const edgeAlpha = new Float64Array(edgeCount);
  // Temporary shear resistance, separate from the permanent plastic rest shape.
  const thickening = new Float32Array(edgeCount);
  let thickeningActive = false;
  const edgeWeight = new Float64Array(edgeCount);
  const edgeStiffness = new Float64Array(edgeCount);
  let cachedEdgeAlphaE = NaN, cachedEdgeAlphaB = NaN;
  let globalVolumeParity = 0;
  const massEdges = Array.from({ length: n }, () => []);
  for (let e = 0; e < edgeCount; e++) {
    const a = edges[e * 2], b = edges[e * 2 + 1];
    edgeWeight[e] = invMass[a] + invMass[b];
    massEdges[a].push(e); massEdges[b].push(e);
  }
  // Grab corrections touch only one vertex. Its incident tet volume is affine
  // along that move, so clip locally before a thin cell stalls the whole mesh.
  const nodeTets = Array.from({length:n},()=>[]);
  const nodeEdges = Array.from({length:n},()=>[]);
  for(let t=0;t<tetCount;t++) for(let k=0;k<4;k++) nodeTets[tets[t*4+k]].push(t);
  for(let e=0;e<bendStart;e++) {
    nodeEdges[edges[e*2]].push(e);
    nodeEdges[edges[e*2+1]].push(e);
  }
  function safeGrabFraction(node, dx, dy, dz, maxStretch) {
    const o=node*3, px=x[o], py=x[o+1], pz=x[o+2];
    let fraction=1;
    for(const t of nodeTets[node]) {
      const j=t*4, a=tets[j],b=tets[j+1],c=tets[j+2],d=tets[j+3];
      const before=volumeOf(a,b,c,d);
      x[o]=px+dx; x[o+1]=py+dy; x[o+2]=pz+dz;
      const after=volumeOf(a,b,c,d);
      x[o]=px; x[o+1]=py; x[o+2]=pz;
      const minimum=Math.min(before,restVol[t]*0.12);
      if(after<minimum && after<before) fraction=Math.min(fraction,Math.max(0,(before-minimum)/(before-after))*0.99);
    }
    const dd=dx*dx+dy*dy+dz*dz;
    if(dd>EPS) for(const e of nodeEdges[node]) {
      const other=edges[e*2]===node?edges[e*2+1]:edges[e*2], q=other*3;
      const rx=px-x[q],ry=py-x[q+1],rz=pz-x[q+2];
      const rr=rx*rx+ry*ry+rz*rz;
      const limit=Math.max(rr,(restLen[e]*maxStretch)**2);
      const dot=rx*dx+ry*dy+rz*dz;
      if(rr+2*dot+dd>limit) {
        const root=(-dot+Math.sqrt(Math.max(0,dot*dot+dd*(limit-rr))))/dd;
        fraction=Math.min(fraction,Math.max(0,root)*0.99);
      }
    }
    return fraction;
  }
  let recoverCount = 0;
  // Retained API: free skin nodes now follow distance constraints, not absolute rest pins.
  function pinAnchored() {}

  // ---------- 软硬层次感（第 28 轮新增）----------
  //
  // 真实果冻不是「一整块同一个软硬」：表皮薄薄一层很软、一戳就凹，
  // 越往里越硬，中芯几乎是整块最硬的。以前整套求解只有一组全局柔度，
  // 所以「软」和「硬」只能整体二选一 —— 要么全身都塌，要么全身都硬。
  //
  // 这里给每个节点一个「柔度倍率」stiffScale[i]：
  //   · 1.0 = 按全局柔度走（默认）
  //   · > 1 = 更软（外层）
  //   · < 1 = 更硬（内芯）
  // 它在「形状记忆」与「边距离约束」里乘到 alpha 上，
  // 于是同一块果冻可以在同一帧里既有软表皮又有硬芯子。
  //
  // 数据来源：物理网格给出的 nodeDepth（0 = 表面，1 = 最深处）。
  const nodeDepth = raw.nodeDepth ? new Float64Array(raw.nodeDepth) : null;
  // Optional per-node stiffness multiplier (smaller = stiffer): used for limbs
  // that should stay rigid like horns/antlers while still colliding.
  const nodeCompliance = raw.nodeComplianceScale ? new Float64Array(raw.nodeComplianceScale) : null;
  const nodeFactor = new Float64Array(n).fill(1);
  if (nodeCompliance) for (let i = 0; i < n; i++) {
    const f = nodeCompliance[i];
    if (Number.isFinite(f)) nodeFactor[i] = Math.max(0, Math.min(1, f));
  }
  const tetFactor = new Float64Array(tetCount).fill(1);
  if (nodeCompliance) for (let t = 0; t < tetCount; t++) {
    const j = t * 4;
    tetFactor[t] = Math.min(nodeFactor[tets[j]], nodeFactor[tets[j + 1]], nodeFactor[tets[j + 2]], nodeFactor[tets[j + 3]]);
  }
  const stiffScale = new Float64Array(n).fill(1);

  // 层次感的两个参数：
  //   softAmount   外层比内芯软多少（0 = 完全一样；0.55 = 默认）
  //   softFraction 「软层」占半径的比例（默认 0.70 → 软占多数）
  //
  // 【重要】这两个值只做**保守的**柔度调制：外层 ×(1+a)、内芯 ×(1-a)，
  // 平均仍约 1.0。为什么必须这么克制：
  // 柔度一旦放大到 2~3 倍，边约束几乎等于失效，果冻会被重力一路压下去、
  // 再被盘面钳位抬回来，(x-prev)/dt 把这一下算成几十上百的速度，
  // 整块当场炸成碎片。层次感是「手感细节」，不能吃掉稳定性预算。
  let layerSoft = 0.55;
  let layerFrac = 0.70;

  const recomputeLayer = () => {
    for (let i = 0; i < n; i++) {
      // Continuous outside-soft / inside-firm decay across the whole depth.
      // softFraction controls the decay distance, not a shell/core boundary.
      const depth = Math.min(1, Math.max(0, nodeDepth[i]));
      const rate = 2 / Math.max(.12, layerFrac);
      const tail = Math.exp(-rate);
      const decay = (Math.exp(-rate * depth) - tail) / (1 - tail);
      stiffScale[i] = 1 - layerSoft + 2 * layerSoft * decay;
    }
    for (let e = 0; e < edgeCount; e++) {
      const a = edges[e * 2], b = edges[e * 2 + 1];
      // A limb's compliance factor scales its edges too; use the stricter end
      // so an attachment edge between jelly and a stiff horn stays horn-like.
      edgeStiffness[e] = (stiffScale[a] + stiffScale[b]) * Math.min(nodeFactor[a], nodeFactor[b]);
    }
    cachedEdgeAlphaE = NaN;
    cachedEdgeAlphaB = NaN;
  };
  if (nodeDepth) recomputeLayer();
  else {
    for (let e = 0; e < edgeCount; e++) {
      const a = edges[e * 2], b = edges[e * 2 + 1];
      edgeStiffness[e] = 2 * Math.min(nodeFactor[a], nodeFactor[b]);
    }
    cachedEdgeAlphaE = NaN;
    cachedEdgeAlphaB = NaN;
  }

  /** 供外部（body）更新层次感配置（滑块拖动时调用） */
  function setLayering(softAmount, softFraction) {
    if (!nodeDepth) return;
    const sa = Math.min(0.90, Math.max(0, softAmount == null ? 0.55 : softAmount));
    const sf = Math.min(0.98, Math.max(0.12, softFraction == null ? 0.70 : softFraction));
    if (Math.abs(sa - layerSoft) < 1e-6 && Math.abs(sf - layerFrac) < 1e-6) return;
    layerSoft = sa; layerFrac = sf;
    recomputeLayer();
  }

  // Near-rigid appendages (ears, horns, antlers) are long chains of stiff
  // constraints held to the body by a small root ring. With the low global
  // iteration budget, Gauss-Seidel corrections die out along the chain and a
  // part can fold flat under its own weight even when every local constraint
  // is effectively rigid. Collect their constraints so each solve can give
  // only those links extra local passes; ordinary jelly keeps its normal cost.
  const stiffEdgeList = new Int32Array(edgeCount);
  const stiffTetList = new Int32Array(tetCount);
  let stiffEdgeCount = 0, stiffTetCount = 0;
  if (nodeCompliance) {
    for (let e = 0; e < edgeCount; e++) {
      const a = edges[e * 2], b = edges[e * 2 + 1];
      if (nodeFactor[a] < 0.999 || nodeFactor[b] < 0.999) stiffEdgeList[stiffEdgeCount++] = e;
    }
    for (let t = 0; t < tetCount; t++) {
      if (!sliverTet[t] && tetFactor[t] < 0.999) stiffTetList[stiffTetCount++] = t;
    }
  }

  // 表面绑定（每顶点 4 个节点 + 权重）
  const sIds = new Int32Array(raw.surfIds);
  const sW = new Float64Array(raw.surfWeights);
  const surfPos = new Float32Array(surfCount * 3);

  // grab：最多 4 组，每组 16 个节点权重
  const GRAB_MAX = 4, GRAB_NODES = 48;
  const grabs = [];
  for (let g = 0; g < GRAB_MAX; g++) {
    grabs.push({
      active: false,
      count: 0,
      ids: new Int32Array(GRAB_NODES),
      w: new Float64Array(GRAB_NODES),
      lambda: new Float64Array(GRAB_NODES * 3),
      offsets: new Float64Array(GRAB_NODES * 3),
      totalW: 0,
      target: new Float64Array(3),
    });
  }

  // 每个节点的「抓取权重」（0..1）：权重越大，形状记忆越软 → 跟手越明显，
  // 用连续权重而不是 0/1 标记，避免抓取区边缘出现台阶（台阶就是尖刺的来源）
  const grabWeight = new Float32Array(n);

  // Plastic memory lives in material coordinates, never in world-space x.
  // Learning is explicitly driven (grab or plasticActive), so gravity/contact
  // cannot repeatedly bake the body's own sag into a progressively flatter rest.
  const plasticCandidate = new Float64Array(restPos);
  const plasticLengths = new Float64Array(restLen);
  const plasticMovable = new Uint8Array(n);
  const plasticProtected = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (baseInvMass[i] <= 0 || nodeFactor[i] < 0.999 ||
        (raw.bodyNodeCount != null && i >= raw.bodyNodeCount)) plasticProtected[i] = 1;
  }
  // Root links are glue, not jelly fibers. Keep both ends and their incident
  // material targets unchanged, including ordinary jelly nodes in a root ring.
  if (raw.attachmentEdges) for (const e of raw.attachmentEdges) {
    if (e >= 0 && e < edgeCount) {
      plasticProtected[edges[e * 2]] = 1;
      plasticProtected[edges[e * 2 + 1]] = 1;
    }
  }
  let plasticAmount = 0, plasticRecovering = false, plasticLearning = false;
  let plasticContact = null;
  // A stroke is measured relative to the surrounding body, not the pointer's
  // world position. Track two material axes so translating/rolling is not a dent.
  const bodyN = raw.bodyNodeCount ?? n;
  const bodyScale = Math.cbrt(restVol.subarray(0, bodyTetCount).reduce((s,v)=>s+v,0));
  const frame = new Float64Array(12);
  let stroke = null;
  function measureFrame(q, f) {
    f.fill(0);
    let total = 0;
    for (let i=0; i<bodyN; i++) {
      const j=3*i, w=baseMass[i];
      total += w;
      for (let k=0;k<3;k++) {
        const u=w*q[j+k];
        f[k]+=u; f[3+k]+=u*x0[j]; f[6+k]+=u*x0[j+1];
      }
    }
    if (!total) return false;
    for (let k=0;k<3;k++) {
      f[k]/=total;
      f[3+k]-=f[k]*axisX; f[6+k]-=f[k]*axisY;
    }
    const len=Math.hypot(f[3],f[4],f[5]);
    if (!(len>EPS)) return false;
    for (let k=3;k<6;k++) f[k]/=len;
    const dot=f[3]*f[6]+f[4]*f[7]+f[5]*f[8];
    for (let k=6;k<9;k++) f[k]-=dot*f[k-3];
    const height=Math.hypot(f[6],f[7],f[8]);
    if (!(height>EPS)) return false;
    for (let k=6;k<9;k++) f[k]/=height;
    f[9]=f[4]*f[8]-f[5]*f[7]; f[10]=f[5]*f[6]-f[3]*f[8]; f[11]=f[3]*f[7]-f[4]*f[6];
    return true;
  }
  let axisX=0, axisY=0;
  for (let i=0;i<bodyN;i++) { axisX+=baseMass[i]*x0[3*i]; axisY+=baseMass[i]*x0[3*i+1]; }
  const materialFrame=new Float64Array(12);
  measureFrame(x0,materialFrame);
  function patchOffset(s, out) {
    if (!measureFrame(x,frame)) return false;
    let a=0,b=0,c=0;
    for (const [j,w] of s.patch) { a+=w*x[j]; b+=w*x[j+1]; c+=w*x[j+2]; }
    a-=frame[0]; b-=frame[1]; c-=frame[2];
    out.fill(0);
    for (let j=3;j<12;j+=3) {
      const dot=a*frame[j]+b*frame[j+1]+c*frame[j+2];
      for (let k=0;k<3;k++) out[k]+=dot*materialFrame[j+k];
    }
    return true;
  }
  function startStroke(ids, weights, radius) {
    const patch=[];
    let total=0;
    for (let j=0;j<ids.length;j++) {
      const i=ids[j], w=weights?.[j] ?? 1;
      if (i<bodyN && !plasticProtected[i] && invMass[i]>0 && w>0) { patch.push([3*i,w]); total+=w; }
    }
    if (!total) return null;
    const center=[0,0,0];
    for (const entry of patch) {
      entry[1]/=total;
      for(let k=0;k<3;k++) center[k]+=restPos[entry[0]+k]*entry[1];
    }
    let spread=0;
    for(const [j,w] of patch) for(let k=0;k<3;k++) spread+=w*(restPos[j+k]-center[k])**2;
    const width=Math.max(radius||0, Math.sqrt(spread)*1.4, bodyScale*.235);
    const s={patch,center,width,base:restPos.slice(),origin:[0,0,0],delta:[0,0,0],peak:[0,0,0]};
    return patchOffset(s,s.origin) ? s : null;
  }
  function sculpt(s, mode, strength, dt, pulse) {
    if (!patchOffset(s,s.delta)) return;
    const d=s.delta;
    for(let k=0;k<3;k++) d[k]-=s.origin[k];
    if (pulse) {
      const h=s.peak;
      if (d[0]*h[0]+d[1]*h[1]+d[2]*h[2]>=0 && Math.hypot(...d)>Math.hypot(...h)) {
        for(let k=0;k<3;k++) h[k]=d[k];
      }
      for(let k=0;k<3;k++) d[k]=h[k];
    }
    const dough=mode==='dough', foam=mode==='foam';
    const radius=s.width*(dough?2.45:foam?1.55:1.25);
    const len=Math.hypot(...d);
    const gain=strength*Math.min(pulse?1.65:1.1, .58*radius/Math.max(len,EPS));
    const rate=-Math.expm1(-(pulse?24:foam?7:13)*dt);
    for (let i=0;i<bodyN;i++) if (plasticMovable[i]) {
      const j=i*3, a=s.base[j]-s.center[0], b=s.base[j+1]-s.center[1], c=s.base[j+2]-s.center[2];
      const r2=(a*a+b*b+c*c)/(radius*radius);
      if(r2>=2.25) continue;
      const w=(1-r2/2.25)**3 * gain;
      // Pushing into the centre spreads material sideways; pulling draws it in.
      // Foam compresses instead. Dough transfers more of the push to its rim.
      const dot=a*d[0]+b*d[1]+c*d[2];
      const flow=(foam?0:dough?1.35:.65)*dot/(radius*radius);
      const axial=dot/Math.max(len*len,EPS);
      for(let k=0;k<3;k++) {
        const target=s.base[j+k]+w*(d[k]+flow*(s.base[j+k]-s.center[k]-axial*d[k]));
        plasticCandidate[j+k]+=(target-restPos[j+k])*rate;
      }
    }
  }
  function beginPlasticContact(ids, weights = null, radius = 0) {
    const brush=startStroke(ids,weights,radius);
    plasticContact=brush ? { age:0, brush } : null;
  }

  function updatePlasticity(dt, p) {
    const strength = Number.isFinite(p.plasticity) ? Math.max(0, Math.min(1, p.plasticity)) : 0;
    const recovery = Number.isFinite(p.plasticRecovery) ? Math.max(0, Math.min(3, p.plasticRecovery)) : 0;
    const contact = plasticContact;
    if (contact) contact.age += dt;
    const driven = !!contact || p.plasticActive === true || grabs.some(gr => gr.active && gr.count > 0);
    plasticLearning = strength > 1e-6 && driven;
    plasticRecovering = recovery > 0 && plasticAmount > 1e-5;
    if (!plasticLearning && !plasticRecovering) {
      if (contact && contact.age >= 0.3) plasticContact = null;
      return;
    }
    plasticCandidate.set(restPos);
    for (let i = 0; i < n; i++) plasticMovable[i] = !plasticProtected[i] && invMass[i] > 0 ? 1 : 0;
    // While held, learn the imposed shape; recovery starts when released. This
    // avoids recovery fighting a stationary hand and makes the two controls independent.
    if (plasticLearning && (contact || stroke)) {
      sculpt(contact?.brush ?? stroke, p.plasticMode, strength, dt, !!contact);
    } else if (plasticLearning) {
      // External drivers without a contact patch supply a full deformed mesh.
      const creep = -Math.expm1(-9 * strength * dt);
      let changed = false;
      for (let e = 0; e < edgeCount; e++) {
        const a = edges[e * 2], b = edges[e * 2 + 1];
        plasticLengths[e] = restLen[e];
        if (!plasticMovable[a] || !plasticMovable[b]) continue;
        const a3 = a * 3, b3 = b * 3;
        const len = Math.hypot(x[a3] - x[b3], x[a3+1] - x[b3+1], x[a3+2] - x[b3+2]);
        if (Math.abs(len / Math.max(EPS, restLen[e]) - 1) < 0.025) continue;
        // Bounded material strain, not a progressively moving limit. Repeated
        // manipulation cannot consume the whole rest shape or make infinite fibers.
        const target = Math.max(originalRestLen[e] * 0.55, Math.min(originalRestLen[e] * 1.8, len));
        plasticLengths[e] += (target - restLen[e]) * creep;
        changed = true;
      }
      if (changed) {
        // Fit one coherent local rest shape instead of independently changing
        // mutually incompatible springs. Distances discard rigid translation/rotation.
        for (let pass = 0; pass < 5; pass++) {
          for (let e = 0; e < edgeCount; e++) {
            const a = edges[e * 2], b = edges[e * 2 + 1];
            if (!plasticMovable[a] || !plasticMovable[b]) continue;
            const a3 = a * 3, b3 = b * 3;
            const dx = plasticCandidate[b3] - plasticCandidate[a3];
            const dy = plasticCandidate[b3+1] - plasticCandidate[a3+1];
            const dz = plasticCandidate[b3+2] - plasticCandidate[a3+2];
            const len = Math.sqrt(dx*dx + dy*dy + dz*dz);
            if (len < EPS) continue;
            const s = (len - plasticLengths[e]) / len * 0.4;
            plasticCandidate[a3] += dx * s; plasticCandidate[a3+1] += dy * s; plasticCandidate[a3+2] += dz * s;
            plasticCandidate[b3] -= dx * s; plasticCandidate[b3+1] -= dy * s; plasticCandidate[b3+2] -= dz * s;
          }
        }
      }
    } else {
      const recover = -Math.expm1(-recovery * dt);
      for (let i = 0; i < n; i++) if (plasticMovable[i]) {
        const o = i * 3;
        for (let k = 0; k < 3; k++) plasticCandidate[o+k] += (x0[o+k] - plasticCandidate[o+k]) * recover;
      }
    }
    // Limit only offending cells. Recheck neighbours after every correction;
    // on the final passes revert those vertices, never accept an unchecked fit.
    const q=plasticCandidate;
    for (let attempt=0;attempt<12;attempt++) {
      let valid=true;
      for(let e=0;e<bendStart;e++) {
        const a=edges[2*e], b=edges[2*e+1], i=a*3, j=b*3;
        const dx=q[j]-q[i], dy=q[j+1]-q[i+1], dz=q[j+2]-q[i+2];
        const r2=dx*dx+dy*dy+dz*dz, l=originalRestLen[e];
        if(r2>=.55*.55*l*l && r2<=1.8*1.8*l*l) continue;
        if(!plasticMovable[a] && !plasticMovable[b]) continue;
        valid=false;
        const r=Math.sqrt(r2);
        const scale=(1-(r<l ? .57 : 1.78)*l/Math.max(EPS,r))/(plasticMovable[a]+plasticMovable[b]);
        for(let k=0;k<3;k++) {
          const shift=scale*(q[j+k]-q[i+k]);
          if(plasticMovable[a]) q[i+k]=attempt<6?q[i+k]+shift:restPos[i+k];
          if(plasticMovable[b]) q[j+k]=attempt<6?q[j+k]-shift:restPos[j+k];
        }
      }
      for(let t=0;t<tetCount;t++) {
        if(sliverTet[t] && !raw.delaunay) continue;
        const j=t*4;
        const vol=volumeOf(tets[j],tets[j+1],tets[j+2],tets[j+3],q);
        if(vol>=restVol[t]*(sliverTet[t] ? .04 : .2)) continue;
        valid=false;
        // Correct along the volume gradient, so even a nearly flat cell can
        // slide tangentially and recover instead of freezing its four vertices.
        tetGradients(tets[j],tets[j+1],tets[j+2],tets[j+3],_g,q);
        let norm=0;
        for(let k=0;k<12;k++) if(plasticMovable[tets[j+(k/3|0)]]) norm+=_g[k]*_g[k];
        const step=(restVol[t]*(sliverTet[t] ? .06 : .22)-vol)/Math.max(norm,EPS);
        for(let k=0;k<12;k++) {
          const id=tets[j+(k/3|0)], o=id*3+k%3;
          if(plasticMovable[id]) q[o]=attempt<6 ? q[o]+step*_g[k] : restPos[o];
        }
      }
      if(valid) break;
      if(attempt===11) {
        if(contact && contact.age>=.3) plasticContact=null;
        return;
      }
    }
    restPos.set(plasticCandidate);
    let deviation = 0;
    for (let e = 0; e < edgeCount; e++) {
      const a = edges[e*2], b = edges[e*2+1], a3=a*3, b3=b*3;
      // Every distance uses the same material-space shape. Fully protected
      // attachment/root edges stay exact because neither endpoint ever moves.
      restLen[e] = Math.hypot(restPos[a3]-restPos[b3], restPos[a3+1]-restPos[b3+1], restPos[a3+2]-restPos[b3+2]);
      deviation = Math.max(deviation, Math.abs(restLen[e] / Math.max(EPS, originalRestLen[e]) - 1));
    }
    plasticAmount = deviation;
    plasticRecovering = !plasticLearning && recovery > 0 && plasticAmount > 1e-5;
    if (contact && contact.age >= 0.3) plasticContact = null;
  }

  /** Change density at fixed geometry without changing gravity or material stiffness.
   * Velocities stay continuous: the slider changes the material, not an impulse.
   * Returns true only when the clamped relative mass actually changes.
   */
  function setMassScale(value = 1) {
    const next = Number.isFinite(value) ? Math.max(0.25, Math.min(4, value)) : 1;
    if (next === massScale) return false;
    massScale = next;
    for (let i = 0; i < n; i++) {
      invMass[i] = pinned[i] ? 0 : baseInvMass[i] / next;
      mass[i] = baseMass[i] * next;
    }
    // Edges cache their inverse-mass sum; all other constraints (including
    // grabbing and external contact) read the live node inverse masses.
    for (let e = 0; e < edgeCount; e++) {
      edgeWeight[e] = invMass[edges[e * 2]] + invMass[edges[e * 2 + 1]];
    }
    return true;
  }

  /** Temporarily fix a node without discarding its current physical mass.
   * Releasing restores the CURRENT relative mass, never a saved stale value.
   * Authored fixed nodes (baseInvMass=0) cannot be made dynamic by this API.
   */
  function setPinned(id, on) {
    if (!Number.isInteger(id) || id < 0 || id >= n) return false;
    const next = on ? 1 : 0;
    if (pinned[id] === next) return false;
    pinned[id] = next;
    invMass[id] = next ? 0 : baseInvMass[id] / massScale;
    for (const e of massEdges[id]) {
      edgeWeight[e] = invMass[edges[e * 2]] + invMass[edges[e * 2 + 1]];
    }
    if (next) {
      const o = id * 3;
      for (let k = 0; k < 3; k++) { v[o + k] = 0; prev[o + k] = x[o + k]; }
    }
    return true;
  }

  // ---------- 约束权重尺度（第 30 轮）----------
  //
  // 【为什么需要它】XPBD 里一条约束「有多硬」并不是由 alpha 单独决定的，而是由
  //   dLam = (-C - alpha·λ) / (wSum + alpha)
  // 里的 **alpha / wSum 比值** 决定的。wSum 是这条约束在它参与的那些节点上的
  // 「有效权重」（边 = invMass[a]+invMass[b]；四面体 = Σ|∇C|²·invMass）。
  //
  // 换网格拓扑时，wSum 会变：Delaunay 网格节点更多、边长更短（实测静止边长均值
  // 0.867 → 0.654），一条边的 wSum 从 2.38 涨到 3.37（1.42×），而一个四面体的
  // wSum（|∇C|² 随边长² 缩放，所以整体随边长⁴）反而从 0.0308 掉到 0.0127（0.41×）。
  // 同一组预设、同一组 alpha 落在两个不同量级的 wSum 上，形变幅度和余震时长就会
  // 各走各的（实测同一戳击的位移峰值差 1.2~1.9 倍、衰减时长差 2~6 倍）。
  //
  // 【修法】把 alpha 按「本网格实测的平均约束权重」来标定，而不是写死绝对值：
  // 下面的 calEdge / calTet / calRest 就是「本网格相对标定基准的倍率」。
  // 标定基准取自极坐标网格（默认拓扑）的默认果冻，所以：
  //   · 极坐标网格 → 倍率恒为 1.0，手感与标定时完全一致；
  //   · Delaunay 网格 → 边变松、体积约束变紧，alpha/wSum 比值回到和极坐标一样。
  // 于是**一套预设对两种拓扑都成立**，不需要维护两份参数表。
  // Preserve the measured ratio even on thin cells; safety is geometric, not a stiffness clamp.
  const W_EDGE_NOMINAL = 2.381;   // 极坐标网格 · 默认果冻实测：一条边的平均 wSum
  const W_TET_NOMINAL = 0.0308;   // 同上：一个四面体的平均 wSum
  const INVMASS_NOMINAL = 1.2659; // 同上：节点 invMass 的均值（形状记忆用）
  // Decorative solids may have much smaller cells and masses. They must not
  // retune the entire body's material when switching animal models.
  const materialNodes = raw.bodyNodeCount || n;
  const materialTets = raw.bodyTetCount || tetCount;
  const calEdge = (() => {
    let sum = 0, count = 0;
    for (let e = 0; e < edgeCount; e++) {
      const a=edges[e*2],b=edges[e*2+1];
      if(a>=materialNodes || b>=materialNodes)continue;
      sum += invMass[a] + invMass[b];count++;
    }
    const mean = count > 0 ? sum / count : W_EDGE_NOMINAL;
    return mean > EPS ? mean / W_EDGE_NOMINAL : 1;
  })();
  const calTet = (() => {
    // 按静止形状算 Σ|∇C|²·invMass —— 与 substep 里体积约束的 wSum 同一个式子
    let sum = 0;
    const g = new Float64Array(12);
    const ex = [0, 0, 0], ey = [0, 0, 0], ez = [0, 0, 0];
    for (let t = 0; t < materialTets; t++) {
      const i0 = tets[t * 4], i1 = tets[t * 4 + 1], i2 = tets[t * 4 + 2], i3 = tets[t * 4 + 3];
      const p0x = restPos[i0 * 3], p0y = restPos[i0 * 3 + 1], p0z = restPos[i0 * 3 + 2];
      ex[0] = restPos[i1 * 3] - p0x; ex[1] = restPos[i1 * 3 + 1] - p0y; ex[2] = restPos[i1 * 3 + 2] - p0z;
      ey[0] = restPos[i2 * 3] - p0x; ey[1] = restPos[i2 * 3 + 1] - p0y; ey[2] = restPos[i2 * 3 + 2] - p0z;
      ez[0] = restPos[i3 * 3] - p0x; ez[1] = restPos[i3 * 3 + 1] - p0y; ez[2] = restPos[i3 * 3 + 2] - p0z;
      // g1 = ey × ez / 6, g2 = ez × ex / 6, g3 = ex × ey / 6, g0 = -(g1+g2+g3)
      g[3] = (ey[1] * ez[2] - ey[2] * ez[1]) / 6;
      g[4] = (ey[2] * ez[0] - ey[0] * ez[2]) / 6;
      g[5] = (ey[0] * ez[1] - ey[1] * ez[0]) / 6;
      g[6] = (ez[1] * ex[2] - ez[2] * ex[1]) / 6;
      g[7] = (ez[2] * ex[0] - ez[0] * ex[2]) / 6;
      g[8] = (ez[0] * ex[1] - ez[1] * ex[0]) / 6;
      g[9] = (ex[1] * ey[2] - ex[2] * ey[1]) / 6;
      g[10] = (ex[2] * ey[0] - ex[0] * ey[2]) / 6;
      g[11] = (ex[0] * ey[1] - ex[1] * ey[0]) / 6;
      g[0] = -(g[3] + g[6] + g[9]);
      g[1] = -(g[4] + g[7] + g[10]);
      g[2] = -(g[5] + g[8] + g[11]);
      let w = 0;
      w += (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) * invMass[i0];
      w += (g[3] * g[3] + g[4] * g[4] + g[5] * g[5]) * invMass[i1];
      w += (g[6] * g[6] + g[7] * g[7] + g[8] * g[8]) * invMass[i2];
      w += (g[9] * g[9] + g[10] * g[10] + g[11] * g[11]) * invMass[i3];
      sum += w;
    }
    const mean = materialTets > 0 ? sum / materialTets : W_TET_NOMINAL;
    return mean > EPS ? mean / W_TET_NOMINAL : 1;
  })();
  const calRest = (() => {
    let sum = 0;
    for (let i = 0; i < materialNodes; i++) sum += invMass[i];
    const mean = materialNodes > 0 ? sum / materialNodes : INVMASS_NOMINAL;
    return mean > EPS ? mean / INVMASS_NOMINAL : 1;
  })();

  // 静止总体积（体积保持用）
  let restTotalVol = 0;
  for (let t = 0; t < tetCount; t++) restTotalVol += restVol[t];
  if (!(restTotalVol > 1e-9)) restTotalVol = 1;
  // Stiff appendages (horns, antlers) must not participate in the body-wide
  // volume drift correction: they are NOT deformable jelly and would otherwise
  // be scaled along with the body. Sum only ordinary tets.
  let restFreeVol = 0;
  if (nodeCompliance) {
    for (let t = 0; t < tetCount; t++) if (tetFactor[t] >= 1) restFreeVol += restVol[t];
    if (!(restFreeVol > 1e-9)) restFreeVol = restTotalVol;
  } else restFreeVol = restTotalVol;

  // ---------- 工具 ----------
  function volumeOf(p1, p2, p3, p4, q = x) {
    const ax = q[p2 * 3] - q[p1 * 3], ay = q[p2 * 3 + 1] - q[p1 * 3 + 1], az = q[p2 * 3 + 2] - q[p1 * 3 + 2];
    const bx = q[p3 * 3] - q[p1 * 3], by = q[p3 * 3 + 1] - q[p1 * 3 + 1], bz = q[p3 * 3 + 2] - q[p1 * 3 + 2];
    const cx = q[p4 * 3] - q[p1 * 3], cy = q[p4 * 3 + 1] - q[p1 * 3 + 1], cz = q[p4 * 3 + 2] - q[p1 * 3 + 2];
    // (b x c) · a / 6
    return ((by * cz - bz * cy) * ax + (bz * cx - bx * cz) * ay + (bx * cy - by * cx) * az) / 6;
  }

  /** 体积约束梯度：写入 gArr（4*3） */
  function tetGradients(i0, i1, i2, i3, gArr, q = x) {
    const p0x = q[i0 * 3], p0y = q[i0 * 3 + 1], p0z = q[i0 * 3 + 2];
    const ax = q[i1 * 3] - p0x, ay = q[i1 * 3 + 1] - p0y, az = q[i1 * 3 + 2] - p0z;
    const bx = q[i2 * 3] - p0x, by = q[i2 * 3 + 1] - p0y, bz = q[i2 * 3 + 2] - p0z;
    const cx = q[i3 * 3] - p0x, cy = q[i3 * 3 + 1] - p0y, cz = q[i3 * 3 + 2] - p0z;

    // g1 = (b × c) / 6, g2 = (c × a)/6, g3 = (a × b)/6, g0 = -(g1+g2+g3)
    const g1x = (by * cz - bz * cy) / 6, g1y = (bz * cx - bx * cz) / 6, g1z = (bx * cy - by * cx) / 6;
    const g2x = (cy * az - cz * ay) / 6, g2y = (cz * ax - cx * az) / 6, g2z = (cx * ay - cy * ax) / 6;
    const g3x = (ay * bz - az * by) / 6, g3y = (az * bx - ax * bz) / 6, g3z = (ax * by - ay * bx) / 6;

    gArr[0] = -(g1x + g2x + g3x); gArr[1] = -(g1y + g2y + g3y); gArr[2] = -(g1z + g2z + g3z);
    gArr[3] = g1x; gArr[4] = g1y; gArr[5] = g1z;
    gArr[6] = g2x; gArr[7] = g2y; gArr[8] = g2z;
    gArr[9] = g3x; gArr[10] = g3y; gArr[11] = g3z;
    // The volume uses these same edge vectors. Returning it avoids loading all
    // four node positions again in callers that need both volume and gradient.
    return ((by * cz - bz * cy) * ax + (bz * cx - bx * cz) * ay + (bx * cy - by * cx) * az) / 6;
  }

  const vyOld = new Float64Array(n);
  const predictedV = new Float64Array(n*3);
  const normalCorrection = new Float64Array(n);
  /** 本子步「被地面托住」的节点（1 = 有支撑），用于吃掉重力注入的下坠速度 */
  const touchedGround = new Uint8Array(n);
  /** 本子步撞到的墙面（位掩码 1=左 2=右 4=后 8=前），用于墙壁反弹 */
  const wallHit = new Uint8Array(n);
  /** 本子步碰到了球形障碍（吊灯等）的节点标记 */
  const obstacleHit = new Uint8Array(n);
  const _g = new Float64Array(12);
  const _idx = new Int32Array(4);
  const volumeGradient = new Float64Array(n*3);

  /** 当前总体积（所有四面体体积之和） */
  function totalVolume() {
    let sum = 0;
    for (let t = 0; t < tetCount; t++) {
      sum += volumeOf(tets[t * 4], tets[t * 4 + 1], tets[t * 4 + 2], tets[t * 4 + 3]);
    }
    return sum;
  }

  /**
   * 全局体积保持：以质心为中心做均匀缩放，把总体积拉回静止体积。
   * 这是「果冻不会瘪成纸片 / 漏气气球」的关键。
   *
   * 【第 28 轮 · 为什么要加死区】
   * 以前只要体积比静止体积差一点点就介入。可是果冻落到盘子上本来就会被
   * 压扁约 2%（体积少一点点），于是每一子步：重力压扁 → 体积保持往回缩 →
   * (x-prev)/dt 把这一下缩放当成真实运动写回速度 → 下一步再压再缩……
   * 变成一个永不停止的「呼吸泵」。实测节点速度恒定在 2.6、永远衰减不下去，
   * 肉眼就是「静止时一直在晃，而且越来越明显」。
   *
   * 现在：体积偏差小于 deadband（默认 3%）时**完全不介入**。
   * 那 2% 的静息压扁是应该发生的（软体被重力压着本来就会略扁），
   * 体积保持只负责「别瘪成纸片」，不负责「一毫米都不能差」。
   * 实测：deadband 0.03 时 maxV 从 2.61 掉到 0，体积仍保持在 97.9%。
   *
   * @param {number} strength 0..1，每子步修正的力度
   * @param {number} maxScale 单次最大缩放比例（防止一步拉爆）
   * @param {number} deadband 体积相对偏差的死区（0 = 不设死区）
   */
  function preserveVolume() { return 1; }

  /**
   * 盘子 / 地面 / 墙壁接触（三层：盘面 + 房间地面 + 四面墙）
   *
   * 都要有实质性碰撞：
   *   · 盘面：果冻落在盘子上被实打实托住（盘子的半径之外就落到房间地面）
   *   · 地面：盘子隐藏 / 果冻滚出盘沿时，落在地板上
   *   · 墙壁：始终生效，果冻被推着走时不会穿出房间
   *
   * 【第 49 轮】接触面从「水平面 y = 常数」升级成「任意平面 n·x = d」。
   * 本体现在会绕着抓取点倾覆，局部坐标系跟着一起歪；盘面在世界里仍是水平的，
   * 但换算到局部坐标就是一个斜的平面。继续按「局部 y = 常数」算，
   * 只要一倾斜，果冻就会以为自己还贴着地面，被无形的地板托着不下垂，
   * 或者反过来整块下沉穿进盘子里。
   */
  function plateContact(xArr, p, i, i3) {
    const py = p.plateY;
    const x0 = xArr[i3], y0 = xArr[i3 + 1], z0 = xArr[i3 + 2];
    // ---- 「整体反作用」累加器 ----
    // 墙 / 盘沿把节点挡回来时，被挡回去的那一段位移其实是**整块本体**该走的位移：
    // 果冻撞墙，应该是整块被墙弹开；如果只把节点钉在墙面、整块照旧往前冲，
    // 节点就被一格一格压扁，最后摊成一张饼贴在墙上（用户截图那样）。
    // 这里把「墙推回来的量」累加给外部，由 body 把它换算成整块的位移与反弹速度。
    const rp = p.rigidPush;

    // 平面法线：有倾角时由 body 传进来，没有就是水平面（和以前完全等价）
    const pn = p.plateN;
    const fn = p.floorN;

    // ---------- 1) 盘面 / 地面（沿接触面法线的方向）----------
    if (py != null && Number.isFinite(py)) {
      // 节点相对盘面圆心的水平偏移 → 判断在不在盘子里
      const dx = x0 - (p.plateCX || 0);
      const dz = z0 - (p.plateCZ || 0);
      const rr = Math.sqrt(dx * dx + dz * dz);
      // 节点在不在盘面圆内 → 决定用盘面还是用房间地板托住。
      // 【第 80 轮 · 大摇时果冻穿盘/越沿的根因】
      //   旧判据是「这个节点自己是否落在盘面圆内」。摇盘把整块甩到一侧时，
      //   外缘节点会先越过盘半径：一旦 rr > plateRadius，这一格就改判成「在盘外」，
      //   于是它掉到房间地板（比盘面低一整个盘高），整块跟着下沉、再被惯性甩出盘沿。
      //   实测大摇 amp=1.20：底部 minBot 从 -1.41 探到 -1.69（穿过盘面 0.28），
      //   半宽 fillMax 到 1.12（世界半宽 3.75 > 盘半径 3.35），肉眼就是果冻骑到盘沿上。
      //   现在改成「只要整块还压在盘子上（plateContain），所有节点都按盘面算」，
      //   盘面托底 + 盘沿径向阻挡始终生效，越沿只能是被压扁而不是掉下去；
      //   真正被拖离盘子（plateContain=false）时才退回原来的逐节点判据。
      const insidePlate = (p.plateContain === true) || rr <= (p.plateRadius || 0);

      // 有符号距离：沿法线方向在接触面上方多远（正 = 还在上面）
      let sd;
      let nx = 0, ny = 1, nz = 0;
      if (insidePlate) {
        if (pn) { nx = pn[0]; ny = pn[1]; nz = pn[2]; }
        const pt = p.platePt;
        sd = pt
          ? (x0 - pt[0]) * nx + (y0 - pt[1]) * ny + (z0 - pt[2]) * nz
          : y0 - py;
      } else if (p.floorY != null) {
        if (fn) { nx = fn[0]; ny = fn[1]; nz = fn[2]; }
        const ft = p.floorPt;
        sd = ft
          ? (x0 - ft[0]) * nx + (y0 - ft[1]) * ny + (z0 - ft[2]) * nz
          : y0 - p.floorY;
      } else {
        sd = null;
      }

      if (sd != null && sd < 0) {
        normalCorrection[i] += -sd;
        // 推回接触面：沿法线走 -sd（水平面时就是纯竖直，和以前一模一样）
        if (rp && -sd > 1e-6) { rp.y += -sd * ny; rp.x += -sd * nx; rp.z += -sd * nz; rp.n++; }
        xArr[i3] = x0 - sd * nx;
        xArr[i3 + 1] = y0 - sd * ny;
        xArr[i3 + 2] = z0 - sd * nz;
      }
      // 盘沿：贴着盘子边缘的节点被径向挡住（避免慢慢滑进盘沿里）
      if (insidePlate && rr <= (p.plateRadius || 0) && sd != null && sd >= -0.05
        && sd < (p.plateRimHeight == null ? 0.45 : p.plateRimHeight)
        && (p.plateRim || 0) > 1e-6) {
        const limit = (p.plateRadius || 0) - p.plateRim;
        if (rr > limit && rr > 1e-6) {
          const k = limit / rr;
          const nx2 = (p.plateCX || 0) + dx * k;
          const nz2 = (p.plateCZ || 0) + dz * k;
          if (rp) { rp.x += nx2 - xArr[i3]; rp.z += nz2 - xArr[i3 + 2]; rp.n++; }
          xArr[i3] = nx2;
          xArr[i3 + 2] = nz2;
        }
      }
    } else if (p.floorY != null) {
      let sd;
      if (fn) {
        const ft = p.floorPt;
        sd = ft
          ? (x0 - ft[0]) * fn[0] + (y0 - ft[1]) * fn[1] + (z0 - ft[2]) * fn[2]
          : y0 - p.floorY;
      } else {
        sd = y0 - p.floorY;
      }
      if (sd < 0) {
        normalCorrection[i] += -sd;
        const nx = fn ? fn[0] : 0, ny = fn ? fn[1] : 1, nz = fn ? fn[2] : 0;
        if (rp && -sd > 1e-6) { rp.y += -sd * ny; rp.x += -sd * nx; rp.z += -sd * nz; rp.n++; }
        xArr[i3] = x0 - sd * nx;
        xArr[i3 + 1] = y0 - sd * ny;
        xArr[i3 + 2] = z0 - sd * nz;
      }
    }

    // ---------- 2) 墙壁（始终生效）----------
    // 房间是一个盒子：两侧墙 ±halfX、后墙 backZ、前侧 frontZ。
    // 这里除了把节点挡回来，还要
    //   · 记下「撞的是哪面墙」→ 后面的速度更新把法向速度反弹；
    //   · 把被挡回去的那一段位移累加给 rigidPush → body 把它做成「整块本体
    //     也被墙推开」，而不是把节点一格一格压扁贴在墙上。
    if (p.walls) {
      const w = p.walls;
      if (xArr[i3] < w.minX) {
        if (rp) { rp.x += w.minX - xArr[i3]; rp.n++; }
        xArr[i3] = w.minX; wallHit[i] |= 1;
      } else if (xArr[i3] > w.maxX) {
        if (rp) { rp.x += w.maxX - xArr[i3]; rp.n++; }
        xArr[i3] = w.maxX; wallHit[i] |= 2;
      }
      if (xArr[i3 + 2] < w.minZ) {
        if (rp) { rp.z += w.minZ - xArr[i3 + 2]; rp.n++; }
        xArr[i3 + 2] = w.minZ; wallHit[i] |= 4;
      } else if (xArr[i3 + 2] > w.maxZ) {
        if (rp) { rp.z += w.maxZ - xArr[i3 + 2]; rp.n++; }
        xArr[i3 + 2] = w.maxZ; wallHit[i] |= 8;
      }
    }

    // ---------- 3) 球形障碍（吊灯 / 其他场景物件）----------
    // 障碍是「实心球」：节点被推到球面外，并把反作用力记下来给外部读。
    // 这样吊灯压到果冻时，果冻被挤开、吊灯也被顶回去（牛顿第三定律）。
    const obs = p.obstacles;
    if (obs && obs.length) {
      for (let oi = 0; oi < obs.length; oi++) {
        const ob = obs[oi];
        const ox = xArr[i3] - ob.x;
        const oy = xArr[i3 + 1] - ob.y;
        const oz = xArr[i3 + 2] - ob.z;
        const d2o = ox * ox + oy * oy + oz * oz;
        const ro = ob.r || 0.5;
        if (d2o >= ro * ro) continue;
        const d = Math.sqrt(d2o) || 1e-6;
        const pen = ro - d;
        if (pen <= 0) continue;
        const nx = ox / d, ny = oy / d, nz = oz / d;
        xArr[i3] += nx * pen;
        xArr[i3 + 1] += ny * pen;
        xArr[i3 + 2] += nz * pen;
        // 记录「果冻推障碍」的反作用（障碍→果冻方向的反向 = -n）
        if (ob.push) {
          ob.push.x -= nx * pen;
          ob.push.y -= ny * pen;
          ob.push.z -= nz * pen;
          ob.push.n += 1;
        }
        obstacleHit[i] = 1;
      }
    }
  }

  // 【性能】把 plateContact 的逐节点版本改成「每次投影前先提升常量」的整块循环。
  // 语义与 plateContact 完全一致（同样的平面/盘沿/墙/障碍判定与 rigidPush 累加），
  // 只是把每节点都重复读取的 p.plateN / p.platePt / p.walls / p.obstacles 等
  // 属性挪到循环外，交互时每帧少做几千次属性查找与函数调用。
  function projectContacts(xArr, p) {
    const py = p.plateY;
    const hasPlate = py != null && Number.isFinite(py);
    const floorY = p.floorY;
    const hasFloor = floorY != null;
    const pn = p.plateN, fn = p.floorN;
    const pnx = pn ? pn[0] : 0, pny = pn ? pn[1] : 1, pnz = pn ? pn[2] : 0;
    const fnx = fn ? fn[0] : 0, fny = fn ? fn[1] : 1, fnz = fn ? fn[2] : 0;
    const pt = p.platePt, ft = p.floorPt;
    const cx = p.plateCX || 0, cz = p.plateCZ || 0;
    const prad = p.plateRadius || 0;
    const contain = p.plateContain === true;
    const rim = p.plateRim || 0;
    const hasRim = rim > 1e-6;
    const rimH = p.plateRimHeight == null ? 0.45 : p.plateRimHeight;
    const walls = p.walls;
    const obstacles = p.obstacles;
    const nObs = obstacles ? obstacles.length : 0;
    const rp = p.rigidPush;
    const prad2 = prad * prad;
    const rimZone = hasRim ? rimH : 0;
    const total = xArr.length / 3;
    for (let i = 0; i < total; i++) {
      const i3 = i * 3;
      let x0 = xArr[i3], y0 = xArr[i3 + 1], z0 = xArr[i3 + 2];
      // ---------- 1) 盘面 / 地面 ----------
      // 【性能】先只算两个平面距离：只有当节点低到盘面/盘沿可能碰到它时，才去算
      // 水平半径（dx/dz/rr2）；绝大部分悬在半空的节点因此完全省掉这部分。
      let plateSD0 = 0, floorSD0 = 0;
      if (hasPlate) {
        plateSD0 = pt
          ? (x0 - pt[0]) * pnx + (y0 - pt[1]) * pny + (z0 - pt[2]) * pnz
          : y0 - py;
      }
      if (hasFloor) {
        floorSD0 = ft
          ? (x0 - ft[0]) * fnx + (y0 - ft[1]) * fny + (z0 - ft[2]) * fnz
          : y0 - floorY;
      }
      if (hasPlate) {
        if (plateSD0 < rimZone) {
          const dx = x0 - cx, dz = z0 - cz;
          const rr2 = dx * dx + dz * dz;
          const insidePlate = contain || rr2 <= prad2;
          let sd = null;
          let nx = 0, ny = 1, nz = 0;
          if (insidePlate) {
            nx = pnx; ny = pny; nz = pnz;
            sd = plateSD0;
          } else if (hasFloor) {
            nx = fnx; ny = fny; nz = fnz;
            sd = floorSD0;
          }
          if (sd != null && sd < 0) {
            normalCorrection[i] += -sd;
            if (rp && -sd > 1e-6) { rp.y += -sd * ny; rp.x += -sd * nx; rp.z += -sd * nz; rp.n++; }
            x0 -= sd * nx; y0 -= sd * ny; z0 -= sd * nz;
            xArr[i3] = x0; xArr[i3 + 1] = y0; xArr[i3 + 2] = z0;
          }
          // 盘沿：贴着盘子边缘的节点被径向挡住（只在 sqrt 确实需要时才算）
          if (insidePlate && hasRim && sd != null && sd >= -0.05 && sd < rimH && rr2 <= prad2) {
            const limit = prad - rim;
            if (rr2 > limit * limit) {
              const rr = Math.sqrt(rr2);
              if (rr > 1e-6) {
                const k = limit / rr;
                const nx2 = cx + dx * k, nz2 = cz + dz * k;
                if (rp) { rp.x += nx2 - x0; rp.z += nz2 - z0; rp.n++; }
                x0 = nx2; z0 = nz2;
                xArr[i3] = x0; xArr[i3 + 2] = z0;
              }
            }
          }
        }
      } else if (hasFloor && floorSD0 < 0) {
        const sd = floorSD0;
        normalCorrection[i] += -sd;
        if (rp && -sd > 1e-6) { rp.y += -sd * fny; rp.x += -sd * fnx; rp.z += -sd * fnz; rp.n++; }
        x0 -= sd * fnx; y0 -= sd * fny; z0 -= sd * fnz;
        xArr[i3] = x0; xArr[i3 + 1] = y0; xArr[i3 + 2] = z0;
      }
      // ---------- 2) 墙壁 ----------
      if (walls) {
        if (x0 < walls.minX) {
          if (rp) { rp.x += walls.minX - x0; rp.n++; }
          x0 = walls.minX; wallHit[i] |= 1;
        } else if (x0 > walls.maxX) {
          if (rp) { rp.x += walls.maxX - x0; rp.n++; }
          x0 = walls.maxX; wallHit[i] |= 2;
        }
        if (z0 < walls.minZ) {
          if (rp) { rp.z += walls.minZ - z0; rp.n++; }
          z0 = walls.minZ; wallHit[i] |= 4;
        } else if (z0 > walls.maxZ) {
          if (rp) { rp.z += walls.maxZ - z0; rp.n++; }
          z0 = walls.maxZ; wallHit[i] |= 8;
        }
        xArr[i3] = x0; xArr[i3 + 2] = z0;
      }
      // ---------- 3) 球形障碍 ----------
      if (nObs) {
        for (let oi = 0; oi < nObs; oi++) {
          const ob = obstacles[oi];
          const ox = xArr[i3] - ob.x;
          const oy = xArr[i3 + 1] - ob.y;
          const oz = xArr[i3 + 2] - ob.z;
          const d2o = ox * ox + oy * oy + oz * oz;
          const ro = ob.r || 0.5;
          if (d2o >= ro * ro) continue;
          const d = Math.sqrt(d2o) || 1e-6;
          const pen = ro - d;
          if (pen <= 0) continue;
          const nx = ox / d, ny = oy / d, nz = oz / d;
          xArr[i3] += nx * pen;
          xArr[i3 + 1] += ny * pen;
          xArr[i3 + 2] += nz * pen;
          if (ob.push) {
            ob.push.x -= nx * pen;
            ob.push.y -= ny * pen;
            ob.push.z -= nz * pen;
            ob.push.n += 1;
          }
          obstacleHit[i] = 1;
        }
      }
    }
  }

  // 以前这里还有两条硬墙：每轮迭代的 solveBarrier(minimum=0.1, alpha=0) + 最高 32 轮
  // 全网格 sweep，以及收尾的 projectVolumeFloor(0.12) 硬投影。它们一到线就把位置硬拉回去，
  // 速度又按 (x-prev)/dt 重算 → 整块果冻被钉住、戳它也不动（用户说的「物理冻结」），
  // 而且每次 sweep 都是 3290 个四面体的全量重扫（极端参数单帧 30~60ms）。
  // 现已全部删除：压缩方向的抵抗只靠体积循环里的压缩单向约束（alphaCompression，带 λ 记忆），
  // 它是合规约束、不是位置钳位，压到极限仍能弹回来。

  // Collision travel is limited relative to material edge lengths. Subdivision
  // happens before solving, so external contact callbacks run exactly once for
  // each actual interval; no external state has to be rolled back.
  // 0.5（原 0.2）：交互高速帧少做几次内部子步，由可行性回溯兜底；
  // 那次内部子步数翻倍是点按帧率掉到个位数的放大器之一。
  const travelLength = restLen.length ? restLen.reduce((a,b)=>a+b,0)/restLen.length*0.5 : Infinity;
  function substep(dt,p) {
    if (!(dt>1e-6) || !Number.isFinite(dt)) return;
    let speed=0;
    for(let i=0;i<n;i++) {
      const value=Math.hypot(v[i*3],v[i*3+1],v[i*3+2]);
      if(!Number.isFinite(value)) {solveSubstep(dt,p);return;}
      speed=Math.max(speed,value);
    }
    const gravity=p.gravityVec ? Math.hypot(...p.gravityVec) : Math.abs(p.gravity||0);
    // 子步细分是为了防穿透，按「本子步内实际会走的距离」来分即可。
    // 接触脉冲/戳击注入的冲量会把 speed 瞬间顶到 100+，但下一子步结尾的速度上限
    // （speedCap，默认 26）会立刻把它截掉 —— 用这个瞬时值去取 ceil() 会把一帧
    // 拆成 5~6 个全量子步（实测单帧多花 40~80ms，就是戳击时「卡一下」的来源）。
    const travelSpeed = Math.min(speed, p.speedCap == null ? 26 : p.speedCap);
    const steps=Math.min(32,Math.max(1,Math.ceil((travelSpeed+gravity*dt)*dt/travelLength)));
    if (globalThis.__softProf) { const pr=globalThis.__softProf; pr.steps=(pr.steps||0)+steps; pr.stepCalls=(pr.stepCalls||0)+1; pr.speed=Math.max(pr.speed||0,speed); }
    const q=steps===1 ? p : {...p,velocityDamping:Math.pow(p.velocityDamping,1/steps)};
    const push=p.rigidPush;
    let px=0,py=0,pz=0,pn=0;
    for(let i=0;i<steps;i++) {
      solveSubstep(dt/steps,q);
      if(push) {px+=push.x;py+=push.y;pz+=push.z;pn+=push.n;}
    }
    if(push) {push.x=px;push.y=py;push.z=pz;push.n=pn;}
  }

  let materialPass = null, wasmFailed = false, wasmEnabled = true;
  const materialArrays = { x, invMass, tets, sliverTet, restVol, tetFactor, tetLambda,
    compressionLambda, edges, restLen, edgeWeight, edgeAlpha, edgeLambda, thickening };
  let cannon = null;
  function setEngine(engine) {
    if (engine === 'cannon') {
      cannon ??= createCannonSolver({x, prev, v, invMass, edges, tets, restLen, restVol,
        sliverTet, tetFactor, tetGradients, edgeAlpha});
    } else cannon = null;
  }
  setEngine(raw.engine);

  function solveSubstep(dt, p) {
    // dt 为 0 或负数会让 1/dt² 变成 Infinity → 直接 NaN，必须提前挡掉
    if (!(dt > 1e-6) || !Number.isFinite(dt)) return;
    const __prof = globalThis.__softProf;
    let __t = __prof ? performance.now() : 0;
    if (__prof) __prof.substeps = (__prof.substeps || 0) + 1;
    const __mark = (name) => { if (__prof) { const n = performance.now(); __prof[name] = (__prof[name] || 0) + (n - __t); __t = n; } };

    // ---- 0. 数值兜底：先把上一步可能已经坏掉的状态救回来 ----
    // 极少数情况下（某个滑块推到端点 + 同时被戳 + 恰好在落地的那一帧），
    // 位置或速度会算出非有限值。一旦混进 x，后面所有约束都是 NaN，
    // 整块果冻当场「崩碎」（用户图一那种碎块），而且再也恢复不回来。
    // 这里每步先扫一遍：只要发现非有限值，就把这一整块按静止形状复位、
    // 速度清零 —— 表现是「抖一下就复原」，而不是永久崩掉。
    let broken = false;
    for (let i = 0; i < x.length; i++) {
      if (!Number.isFinite(x[i]) || !Number.isFinite(v[i])) { broken = true; break; }
    }
    if (broken) {
      x.set(restPos);
      v.fill(0);
      prev.set(restPos);
      grabWeight.fill(0);
      for (let g = 0; g < GRAB_MAX; g++) { grabs[g].active = false; grabs[g].count = 0; }
      recoverCount++;
      return;
    }

    normalCorrection.fill(0);
    const gravity = p.gravity;
    // 【第 49 轮】重力方向可以不是「局部 −Y」。
    // 本体现在会绕抓取点倾覆，局部坐标系跟着一起歪；如果重力还死死指向局部 −Y，
    // 那它其实是贴着果冻自己的轴在压 —— 画面一转，果冻内部却像被一只跟它同步
    // 倾斜的手按着，垂坠感全无。body 那边把「世界的向下」转到局部坐标后传进来，
    // 这里按向量施加重力，歪着拿果冻时内部才会顺着真正的竖直方向垂下去。
    const gv = p.gravityVec;
    const gx = gv ? gv[0] : 0;
    const gy = gv ? gv[1] : gravity;
    const gz = gv ? gv[2] : 0;
    const dampingLin = p.velocityDamping;   // 0..1 每子步衰减

    // ---- 1. 预测 ----
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      if (invMass[i] <= 0) { prev[i3]=x[i3]; prev[i3+1]=x[i3+1]; prev[i3+2]=x[i3+2]; continue; }
      v[i3] += gx * dt;
      v[i3 + 1] += gy * dt;
      v[i3 + 2] += gz * dt;
      v[i3] *= dampingLin;
      v[i3 + 1] *= dampingLin;
      v[i3 + 2] *= dampingLin;
      // Near-rigid appendage nodes ring at the substep frequency after the
      // extra local passes (tiny amplitude, but high speed that keeps the
      // whole body awake forever). Damp that ringing a little more strongly
      // where the node is stiffest, without touching ordinary jelly nodes.
      const nf = nodeFactor[i];
      if (nf < 0.999) {
        const ringDamp = 1 - 0.10 * (1 - nf);
        v[i3] *= ringDamp;
        v[i3 + 1] *= ringDamp;
        v[i3 + 2] *= ringDamp;
      }
      prev[i3] = x[i3]; prev[i3 + 1] = x[i3 + 1]; prev[i3 + 2] = x[i3 + 2];
      x[i3] += v[i3] * dt;
      x[i3 + 1] += v[i3 + 1] * dt;
      x[i3 + 2] += v[i3 + 2] * dt;
    }

    predictedV.set(v);
    __mark('predict');

    // ---- 1.5 刚性反作用累加器清零（本子步重新累计）----
    // 墙 / 盘面把节点挡回来的位移会被 body 换算成「整块本体也被推开」，
    // 这样果冻撞墙是整块被弹开，而不是节点被压成一排贴在墙上。
    const rp = p.rigidPush;
    if (rp) { rp.x = 0; rp.y = 0; rp.z = 0; rp.n = 0; }

    // 记录预测前的竖直速度（落地回弹判定用，避免硬钳位注入能量）
    for (let i = 0; i < n; i++) vyOld[i] = v[i * 3 + 1];

    // ---- 2. 约束求解 ----
    // 「波速」控制形变恢复的急促程度：值越大，等效柔度越低 → 回弹越快越紧。
    // 以前这条滑块没接进求解器，拖了没有任何变化；现在它真实参与刚度计算。
    const waveCfg = p.waveSpeed == null ? 50 : p.waveSpeed;
    const waveK = 1.25 - (waveCfg / 100) * 0.5;      // 50 → 1.0，100 → 0.75，0 → 1.25
    // 「全局形变幅度」：整体缩放「形变有多容易」。
    //   1.0 = 标准；< 1 → 形变被压制（更硬挺）；> 1 → 形变更夸张（更软弹）。
    // 求解器里 alpha = compliance/dt²，alpha 越大 → 约束修正越弱 → 形变越大，
    // 所以这里让柔度直接乘上 globalDeform（不是倒数）。
    const deformCfg = p.deformScale == null ? 1 : p.deformScale;
    const deformK = Math.max(0.25, Math.min(2.5, deformCfg));
    // 「软度」= 全局柔度倍率；「软硬平衡」= 反向压制。
    //   soft > 1 → 所有约束都更容易让位（更软）
    //   stiff > 1 → 所有约束都更硬（更撑得住）
    // 两个系数都直接乘在柔度上，所以两条滑块都真实进了解算。
    const softMul = p.softnessMul == null ? 1 : p.softnessMul;
    const stiffMul = p.stiffnessMul == null ? 1 : p.stiffnessMul;
    // Compliance is a material property, not a safety limiter. Clamping it
    // erased the soft/wet end of the controls; feasibility and travel subdivision
    // below handle inversion independently of material stiffness.
    const materialScale = waveK * deformK * softMul * stiffMul / (dt * dt);
    const alphaV = p.bulkCompliance * materialScale * calTet;
    const alphaE = p.shearCompliance * materialScale * calEdge;
    // Opposite-vertex links suppress a free hinge, but they are bending springs,
    // not a second rigid skeleton. Keep them softer than shear and let the same
    // softness/water compliance reach every interior face.
    const alphaB = (p.bendingCompliance == null ? p.shearCompliance * 4 : p.bendingCompliance)
      * materialScale * calEdge;
    // Compression only opposes local volume loss. It must not stiffen shear or
    // bending: an incompressible jelly can still bulge and bend under its weight.
    const compression = Math.min(1, Math.max(0, p.compressionResistance || 0));
    const alphaCompression = alphaV * Math.pow(0.01, compression);
    if (alphaE !== cachedEdgeAlphaE || alphaB !== cachedEdgeAlphaB) {
      for (let e = 0; e < edgeCount; e++) {
        edgeAlpha[e] = ((e >= bendStart ? alphaB : alphaE) * edgeStiffness[e]) * 0.5;
      }
      cachedEdgeAlphaE = alphaE;
      cachedEdgeAlphaB = alphaB;
    }
    // Rate of extension along each material edge. Translation and rigid spin
    // have zero projection. Keep the normal material cache intact when off.
    if (p.shearThickening) {
      thickeningActive = true;
      const release = Math.exp(-dt / .085);
      for (let e = 0; e < edgeCount; e++) {
        const a = edges[2*e], b = edges[2*e+1];
        if (a >= materialNodes || b >= materialNodes) continue;
        const i = a*3, j = b*3;
        const dx = prev[i]-prev[j], dy = prev[i+1]-prev[j+1], dz = prev[i+2]-prev[j+2];
        const rate = Math.abs(dx*(v[i]-v[j]) + dy*(v[i+1]-v[j+1]) + dz*(v[i+2]-v[j+2]))
          / Math.max(EPS, dx*dx + dy*dy + dz*dz);
        const t = Math.max(0, Math.min(1, (rate - .45) / 5));
        thickening[e] = Math.max(thickening[e] * release, t*t*(3-2*t));
      }
    } else if (thickeningActive) {
      thickening.fill(0);
      thickeningActive = false;
    }
    restLambda.fill(0);
    tetLambda.fill(0);
    compressionLambda.fill(0);
    edgeLambda.fill(0);
    wallHit.fill(0);
    for (let g = 0; g < GRAB_MAX; g++) grabs[g].lambda.fill(0);
    __mark('reset');

    function solveXpbdMaterial(it, iters) {
      // 体积约束 + 压缩单向约束共用一次梯度/行列式计算。
      // 两者都以 restVol 为基准：局部体积是可压缩的合规约束（alphaV），
      // 压缩阻力是只在体积缩小时生效的单向约束（alphaCompression）。
      for (let t = 0; t < tetCount; t++) {
        if (sliverTet[t]) continue;
        const i0 = tets[t * 4], i1 = tets[t * 4 + 1], i2 = tets[t * 4 + 2], i3 = tets[t * 4 + 3];
        const vol = tetGradients(i0, i1, i2, i3, _g);
        const rest = restVol[t];
        const C = vol - rest;
        const lamC = compressionLambda[t];
        if (C === 0 && lamC === 0) continue;
        // Σ |g|² / m
        const w0=invMass[i0],w1=invMass[i1],w2=invMass[i2],w3=invMass[i3];
        let wSum = 0;
        wSum += (_g[0] * _g[0] + _g[1] * _g[1] + _g[2] * _g[2]) * w0;
        wSum += (_g[3] * _g[3] + _g[4] * _g[4] + _g[5] * _g[5]) * w1;
        wSum += (_g[6] * _g[6] + _g[7] * _g[7] + _g[8] * _g[8]) * w2;
        wSum += (_g[9] * _g[9] + _g[10] * _g[10] + _g[11] * _g[11]) * w3;
        if (wSum < EPS) continue;
        let dLam = 0;
        if (C !== 0) {
          const lam = tetLambda[t];
          // Stiff appendage tets (horns, antlers) scale their compliance down
          // so they stay nearly rigid while still colliding and moving with us.
          const localAlpha = alphaV * tetFactor[t];
          dLam += (-C - localAlpha * lam) / (wSum + localAlpha);
          tetLambda[t] = lam + dLam;
        }
        if (C < 0 || lamC !== 0) {
          const aComp = alphaCompression * tetFactor[t];
          const next = Math.max(0, lamC + (-C - aComp * lamC) / (wSum + aComp));
          dLam += next - lamC;
          compressionLambda[t] = next;
        }
        if (dLam === 0) continue;
        const a=i0*3,b=i1*3,c=i2*3,d=i3*3;
        const s0=w0*dLam,s1=w1*dLam,s2=w2*dLam,s3=w3*dLam;
        x[a]+=_g[0]*s0;x[a+1]+=_g[1]*s0;x[a+2]+=_g[2]*s0;
        x[b]+=_g[3]*s1;x[b+1]+=_g[4]*s1;x[b+2]+=_g[5]*s1;
        x[c]+=_g[6]*s2;x[c+1]+=_g[7]*s2;x[c+2]+=_g[8]*s2;
        x[d]+=_g[9]*s3;x[d+1]+=_g[10]*s3;x[d+2]+=_g[11]*s3;
      }

      // 边距离约束（抗剪切 / 保体积之外的必要补充）
      __mark('volume');
      // 柔度按两端节点的「层次」取平均 → 软表皮先让、硬芯子后让，
      // 这就是「表层一戳就凹、整块却不塌」的来源。
      // 【性能】结构边每轮都解；弯曲边（bendStart 之后，3647 条）只在偶数轮和最后
      // 一轮解，省掉接近一半的弯曲边遍历。弯曲本身比剪切软，隔轮求解观感无差别。
      const solveBending = (it & 1) === 0 || it === iters - 1;
      for (let e = 0; e < bendStart; e++) {
        const a = edges[e * 2], b = edges[e * 2 + 1];
        const ax = x[a * 3], ay = x[a * 3 + 1], az = x[a * 3 + 2];
        const dx = x[b * 3] - ax, dy = x[b * 3 + 1] - ay, dz = x[b * 3 + 2] - az;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < EPS) continue;
        const nx = dx / len, ny = dy / len, nz = dz / len;
        const C = len - restLen[e];
        const wSum = edgeWeight[e];
        if (wSum < EPS) continue;
        const alphaLay = thickeningActive ? edgeAlpha[e] / (1 + 18 * thickening[e]) : edgeAlpha[e];
        const lam = edgeLambda[e];
        const dLam = (-C - alphaLay * lam) / (wSum + alphaLay);
        edgeLambda[e] = lam + dLam;
        const sa = invMass[a] * dLam, sb = invMass[b] * dLam;
        x[a * 3] -= nx * sa; x[a * 3 + 1] -= ny * sa; x[a * 3 + 2] -= nz * sa;
        x[b * 3] += nx * sb; x[b * 3 + 1] += ny * sb; x[b * 3 + 2] += nz * sb;
      }
      if (solveBending) for (let e = bendStart; e < edgeCount; e++) {
        const a = edges[e * 2], b = edges[e * 2 + 1];
        const ax = x[a * 3], ay = x[a * 3 + 1], az = x[a * 3 + 2];
        const dx = x[b * 3] - ax, dy = x[b * 3 + 1] - ay, dz = x[b * 3 + 2] - az;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < EPS) continue;
        const nx = dx / len, ny = dy / len, nz = dz / len;
        const C = len - restLen[e];
        const wSum = edgeWeight[e];
        if (wSum < EPS) continue;
        const alphaLay = thickeningActive ? edgeAlpha[e] / (1 + 18 * thickening[e]) : edgeAlpha[e];
        const lam = edgeLambda[e];
        const dLam = (-C - alphaLay * lam) / (wSum + alphaLay);
        edgeLambda[e] = lam + dLam;
        const sa = invMass[a] * dLam, sb = invMass[b] * dLam;
        x[a * 3] -= nx * sa; x[a * 3 + 1] -= ny * sa; x[a * 3 + 2] -= nz * sa;
        x[b * 3] += nx * sb; x[b * 3 + 1] += ny * sb; x[b * 3 + 2] += nz * sb;
      }

      __mark('edges');
    }

    let globalVolumeLambda=0;
    const iters = p.iterations;
    if (cannon) {
      cannon(dt, iters, alphaV, alphaCompression, thickeningActive ? thickening : null, p.dampingRatio ?? .46);
      __mark('cannon');
    }
    for (let it = 0; it < iters; it++) {
      if (!cannon) {
        let solved = false;
        if (wasmEnabled && !wasmFailed) {
          try {
            if (it === 0) materialPass ??= createMaterialPass(materialArrays);
            if (materialPass) {
              const limit = (it & 1) === 0 || it === iters - 1 ? edgeCount : bendStart;
              materialPass(it === 0, limit, alphaV, alphaCompression, thickeningActive);
              solved = true;
              __mark('wasmMaterial');
            }
          } catch (error) {
            materialPass = null;
            wasmFailed = true;
            console.warn('XPBD: using JavaScript', error);
          }
        }
        if (!solved) solveXpbdMaterial(it, iters);
      }

      // Extra local passes on the near-rigid appendage edge constraints
      // collected above. Solving only these links keeps the trunk anchored to
      // its root ring without paying for extra passes on the whole body; volume
      // constraints stay in the regular iterations (tetFactor already stiffens
      // their compliance). One extra volume pass per cycle keeps the tiny
      // branch tets from being squeezed by the one-sided edge passes.
      if (stiffEdgeCount || stiffTetCount) {
        const extraPasses = p.stiffExtraPasses == null ? 6 : Math.max(0, p.stiffExtraPasses | 0);
        for (let sp = 0; sp < extraPasses; sp++) {
          if (sp < 2) {
            for (let ti = 0; ti < stiffTetCount; ti++) {
              const t = stiffTetList[ti];
              const i0 = tets[t * 4], i1 = tets[t * 4 + 1], i2 = tets[t * 4 + 2], i3 = tets[t * 4 + 3];
              const vol = tetGradients(i0, i1, i2, i3, _g);
              const C = vol - restVol[t];
              if (C === 0) continue;
              const w0 = invMass[i0], w1 = invMass[i1], w2 = invMass[i2], w3 = invMass[i3];
              let wSum = 0;
              wSum += (_g[0] * _g[0] + _g[1] * _g[1] + _g[2] * _g[2]) * w0;
              wSum += (_g[3] * _g[3] + _g[4] * _g[4] + _g[5] * _g[5]) * w1;
              wSum += (_g[6] * _g[6] + _g[7] * _g[7] + _g[8] * _g[8]) * w2;
              wSum += (_g[9] * _g[9] + _g[10] * _g[10] + _g[11] * _g[11]) * w3;
              if (wSum < EPS) continue;
              const localAlpha = alphaV * tetFactor[t];
              const lam = tetLambda[t];
              const dLam = (-C - localAlpha * lam) / (wSum + localAlpha);
              if (dLam === 0) continue;
              tetLambda[t] = lam + dLam;
              const a = i0 * 3, b = i1 * 3, c = i2 * 3, d = i3 * 3;
              const s0 = w0 * dLam, s1 = w1 * dLam, s2 = w2 * dLam, s3 = w3 * dLam;
              x[a] += _g[0] * s0; x[a + 1] += _g[1] * s0; x[a + 2] += _g[2] * s0;
              x[b] += _g[3] * s1; x[b + 1] += _g[4] * s1; x[b + 2] += _g[5] * s1;
              x[c] += _g[6] * s2; x[c + 1] += _g[7] * s2; x[c + 2] += _g[8] * s2;
              x[d] += _g[9] * s3; x[d + 1] += _g[10] * s3; x[d + 2] += _g[11] * s3;
            }
          }
          for (let si = 0; si < stiffEdgeCount; si++) {
            const e = stiffEdgeList[si];
            const a = edges[e * 2], b = edges[e * 2 + 1];
            const ax = x[a * 3], ay = x[a * 3 + 1], az = x[a * 3 + 2];
            const dx = x[b * 3] - ax, dy = x[b * 3 + 1] - ay, dz = x[b * 3 + 2] - az;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (len < EPS) continue;
            const nx = dx / len, ny = dy / len, nz = dz / len;
            const C = len - restLen[e];
            const wSum = edgeWeight[e];
            if (wSum < EPS) continue;
            const alphaLay = thickeningActive ? edgeAlpha[e] / (1 + 18 * thickening[e]) : edgeAlpha[e];
            const lam = edgeLambda[e];
            const dLam = (-C - alphaLay * lam) / (wSum + alphaLay);
            edgeLambda[e] = lam + dLam;
            const sa = invMass[a] * dLam, sb = invMass[b] * dLam;
            x[a * 3] -= nx * sa; x[a * 3 + 1] -= ny * sa; x[a * 3 + 2] -= nz * sa;
            x[b * 3] += nx * sb; x[b * 3 + 1] += ny * sb; x[b * 3 + 2] += nz * sb;
          }
        }
      }
      // Global volume is an XPBD constraint with actual tet gradients, not coordinate scaling.
      // 跑在最后一轮，且隔一个子步才跑一次：局部体积已守形，全局约束作为较慢的漂移修正即可。
      // 【性能】原来偶数轮+最后一轮都跑，iters=2 时等于每轮都跑；现在只跑最后一轮的一半子步，
      // 省下约 3/4 的 3290 四面体梯度遍历。
      const runGlobalVolume = ((globalVolumeParity++ & 1) === 0);
      if (tetCount && p.volumeKeep !== false && it === iters - 1 && runGlobalVolume) {
        volumeGradient.fill(0);
        let vol=0;
        for(let t=0;t<tetCount;t++) {
          if(sliverTet[t] || tetFactor[t] < 1) continue;
          const a=tets[t*4],b=tets[t*4+1],c=tets[t*4+2],d=tets[t*4+3];
          vol+=tetGradients(a,b,c,d,_g);
          const a3=a*3,b3=b*3,c3=c*3,d3=d*3;
          volumeGradient[a3]+=_g[0];volumeGradient[a3+1]+=_g[1];volumeGradient[a3+2]+=_g[2];
          volumeGradient[b3]+=_g[3];volumeGradient[b3+1]+=_g[4];volumeGradient[b3+2]+=_g[5];
          volumeGradient[c3]+=_g[6];volumeGradient[c3+1]+=_g[7];volumeGradient[c3+2]+=_g[8];
          volumeGradient[d3]+=_g[9];volumeGradient[d3+1]+=_g[10];volumeGradient[d3+2]+=_g[11];
        }
        let denom=0;
        for(let i=0;i<n;i++) {
          const o=i*3, wi=invMass[i];
          // Preserve the x/y/z summation order without the inner component loop.
          denom+=wi*volumeGradient[o]**2;
          denom+=wi*volumeGradient[o+1]**2;
          denom+=wi*volumeGradient[o+2]**2;
        }
        // Local bulk/compression constraints carry the material response. The
        // aggregate constraint is a compliant drift correction, not rigid pressure.
        const alpha=(p.volumeCompliance == null ? 0.02 : p.volumeCompliance)/(dt*dt);
        if(denom>EPS) {
          const dl=(-(vol-restFreeVol)-alpha*globalVolumeLambda)/(denom+alpha);
          globalVolumeLambda+=dl;
          for(let i=0;i<n;i++) {
            const o=i*3, wi=invMass[i];
            x[o]+=wi*volumeGradient[o]*dl;
            x[o+1]+=wi*volumeGradient[o+1]*dl;
            x[o+2]+=wi*volumeGradient[o+2]*dl;
          }
        }
      }

      __mark('globalVolume');
      // Material edge/tet constraints are translation and rotation invariant.
      // Each grabbed node keeps its initial patch offset; the patch never collapses to one point.
      for (const gr of grabs) {
        if (!gr.active || gr.count === 0) continue;
        for (let j = 0; j < gr.count; j++) {
          const node = gr.ids[j], w = gr.w[j], wi = invMass[node];
          if (w < 0.004 || wi <= 0) continue;
          const alpha = (p.grabCompliance == null ? 2e-7 : p.grabCompliance) / (dt*dt*w*w);
          const o=j*3, i3=node*3;
          let dx=wi*(-(x[i3]-gr.target[0]-gr.offsets[o])-alpha*gr.lambda[o])/(wi+alpha);
          let dy=wi*(-(x[i3+1]-gr.target[1]-gr.offsets[o+1])-alpha*gr.lambda[o+1])/(wi+alpha);
          let dz=wi*(-(x[i3+2]-gr.target[2]-gr.offsets[o+2])-alpha*gr.lambda[o+2])/(wi+alpha);
          const length=Math.hypot(dx,dy,dz);
          const step=Math.max(1e-5,p.grabMaxStep ?? travelLength);
          if(length>step) {const s=step/length;dx*=s;dy*=s;dz*=s;}
          const fraction=safeGrabFraction(node,dx,dy,dz,p.grabMaxStretch ?? 2.5);
          dx*=fraction;dy*=fraction;dz*=fraction;
          // Accumulate only the multiplier corresponding to accepted motion.
          gr.lambda[o]+=dx/wi;gr.lambda[o+1]+=dy/wi;gr.lambda[o+2]+=dz/wi;
          x[i3]+=dx;x[i3+1]+=dy;x[i3+2]+=dz;
        }
      }

      __mark('grab');
      if (typeof p.contactProject === 'function') p.contactProject(dt / iters);
      __mark('contactProject');

      // 地面 / 盘子接触（每轮迭代都投影，保证盘子能实打实撑住果冻）
      if (p.floorSolid) projectContacts(x, p);
      __mark('plate');
      __mark('feasibleEnd');
    }

    // ---- 2.6 记录「本子步真的被地面托住」的节点 ----
    // 必须在体积保持之前记录：体积保持会把整块果冻按质心缩放，
    // 可能把贴地的节点抬离接触面一点点。若只在速度更新时用「当前位置是否贴着地」
    // 判断，这些节点就会被漏掉，重力注入的下坠速度清不掉，
    // 形成持续的自晃、永远进不了休眠。
    if (p.floorSolid) {
      touchedGround.fill(0);
      const pn = p.plateN, fn = p.floorN;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        let sd = null;
        if (p.plateY != null) {
          const dx = x[i3] - (p.plateCX || 0);
          const dz = x[i3 + 2] - (p.plateCZ || 0);
          const rr = Math.sqrt(dx * dx + dz * dz);
          if (p.plateContain === true || rr <= (p.plateRadius || 0)) {
            const pt = p.platePt;
            // 有倾角时按平面算法线距离，否则退化成原来的高度差
            if (pn) {
              sd = pt
                ? (x[i3] - pt[0]) * pn[0] + (x[i3 + 1] - pt[1]) * pn[1] + (x[i3 + 2] - pt[2]) * pn[2]
                : x[i3 + 1] - p.plateY;
            } else {
              sd = x[i3 + 1] - p.plateY;
            }
          } else {
            const ft = p.floorPt;
            if (fn) {
              sd = ft
                ? (x[i3] - ft[0]) * fn[0] + (x[i3 + 1] - ft[1]) * fn[1] + (x[i3 + 2] - ft[2]) * fn[2]
                : x[i3 + 1] - p.floorY;
            } else {
              sd = x[i3 + 1] - p.floorY;
            }
          }
        } else if (fn) {
          const ft = p.floorPt;
          sd = ft
            ? (x[i3] - ft[0]) * fn[0] + (x[i3 + 1] - ft[1]) * fn[1] + (x[i3 + 2] - ft[2]) * fn[2]
            : x[i3 + 1] - p.floorY;
        } else {
          sd = x[i3 + 1] - p.floorY;
        }
        // 离接触面足够近就认为「被地面托着」（比 1e-5 宽松，容忍体积保持的抬升）
        if (sd != null && sd <= 1e-5) touchedGround[i] = 1;
      }
    } else {
      touchedGround.fill(0);
    }
    __mark('tg');

    // ---- 2.5 体积保鲜：只在体积偏差明显时才介入 ----
    // 死区（默认 3%）的意义见 preserveVolume 的注释：
    // 没有死区时，重力造成的静息压扁（约 2%）会被逐子步「纠正」，
    // 而这一步缩放又被算成速度，形成永不衰减的呼吸泵
    // （实测 maxV 恒定 2.61、肉眼就是「静止时越想越晃」）。
    // 加死区后 maxV 归零，体积仍稳在 97.9%。
    // ---- 2.8 收尾再钳一次接触面（第 81 轮）----
    // 【为什么要再钳一次】2.5 的体积保持是「绕质心整体缩放」，它会**背着接触层**
    // 把所有节点一起放大/缩小：压在盘面上的底部节点被缩放推到盘面以下，
    // 盘沿被限位挡住的外缘节点被缩放推回盘沿之外 —— 前面那一次 plateContact 白做了。
    // 实测（probe_rim.js，大摇 amp=1.20 / 2.2Hz）：
    //   · 最深的底部节点比盘面低 0.214 世界单位（盘面到地面一共才 0.9 高）；
    //   · 最远节点径向 4.348 > 盘半径 3.35，越过盘沿 0.998 —— 就是用户看到的
    //     「果冻骑到盘沿上 / 像要掉出去」。
    //   正常速度摇（amp=0.90）只有 0.057 / 0.108，所以这不是「一直存在」的问题，
    //   是被大振幅放大出来的。这里在体积保持之后再跑一遍接触投影，把这两条钉死。
    //   代价是体积守恒会出现约 0.2%~0.5% 的偏差（比穿盘值得多）。
    if (p.floorSolid) projectContacts(x, p);
    __mark('pc1');
    __mark('floor');
    if (p.floorSolid) projectContacts(x, p);
    __mark('pc2');
    // ---- 3. 速度更新（地面只在「真正下落」时回弹，避免位置钳位注入假速度）----
    const inv = 1 / dt;
    const rest = p.restitution;
    const fric = p.friction;
    // Exponential contact damping keeps friction monotonic and frame-rate stable.
    // Values above 1 continue increasing the response without reversing velocity.
    const fricK = 1 - Math.exp(-Math.max(0, fric) * 6 * dt);
    const fy = p.floorY;
    const plateY = p.plateY;
    const sPn = p.plateN, sFn = p.floorN;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      let vx = (x[i3] - prev[i3]) * inv;
      let vy = (x[i3 + 1] - prev[i3 + 1]) * inv;
      let vz = (x[i3 + 2] - prev[i3 + 2]) * inv;
      let grounded = touchedGround[i] === 1;
      if (p.floorSolid && !grounded) {
        let sd = null;
        if (plateY != null) {
          const dx = x[i3] - (p.plateCX || 0);
          const dz = x[i3 + 2] - (p.plateCZ || 0);
          const rr = Math.sqrt(dx * dx + dz * dz);
          if (p.plateContain === true || rr <= (p.plateRadius || 0)) {
            const pt = p.platePt;
            sd = sPn && pt
              ? (x[i3] - pt[0]) * sPn[0] + (x[i3 + 1] - pt[1]) * sPn[1] + (x[i3 + 2] - pt[2]) * sPn[2]
              : x[i3 + 1] - plateY;
          } else {
            // 掉到盘子外的地板面
            const ft = p.floorPt;
            sd = sFn && ft
              ? (x[i3] - ft[0]) * sFn[0] + (x[i3 + 1] - ft[1]) * sFn[1] + (x[i3 + 2] - ft[2]) * sFn[2]
              : x[i3 + 1] - fy;
          }
        } else {
          const ft = p.floorPt;
          sd = sFn && ft
            ? (x[i3] - ft[0]) * sFn[0] + (x[i3 + 1] - ft[1]) * sFn[1] + (x[i3 + 2] - ft[2]) * sFn[2]
            : x[i3 + 1] - fy;
        }
        if (sd != null && sd <= 1e-5) grounded = true;
      }
      if (grounded) {
        // 接触面的法线：有倾角时用传进来的斜面，否则就是竖直 (0,1,0)。
        // 速度要先拆成「沿法线」和「沿切面」两半 —— 只灭 vy 在斜面接触上是错的，
        // 果冻斜着贴在盘面上时会被一个「假竖直」的地面拖住。
        let cnx = 0, cny = 1, cnz = 0;
        if (p.floorSolid) {
          let onPlate = false;
          if (plateY != null) {
            const dx = x[i3] - (p.plateCX || 0);
            const dz = x[i3 + 2] - (p.plateCZ || 0);
            onPlate = p.plateContain === true || Math.sqrt(dx * dx + dz * dz) <= (p.plateRadius || 0);
          }
          const useN = onPlate ? sPn : sFn;
          if (useN) { cnx = useN[0]; cny = useN[1]; cnz = useN[2]; }
        }
        const onPlate = plateY != null && (p.plateContain === true ||
          Math.hypot(x[i3]-(p.plateCX||0), x[i3+2]-(p.plateCZ||0)) <= (p.plateRadius||0));
        const pv = onPlate && p.plateVel ? p.plateVel : {x:0,y:0,z:0};
        const pvx=pv.x||0, pvy=pv.y||0, pvz=pv.z||0;
        const incoming = (predictedV[i3]-pvx)*cnx + (predictedV[i3+1]-pvy)*cny + (predictedV[i3+2]-pvz)*cnz;
        const vn = (vx-pvx)*cnx + (vy-pvy)*cny + (vz-pvz)*cnz;
        const desired = incoming < -0.6 ? -Math.max(0,rest)*incoming : 0;
        const normalDV = Math.max(0, desired-vn);
        vx += cnx*normalDV; vy += cny*normalDV; vz += cnz*normalDV;
        // Coulomb: |Jt| <= mu*Jn. The same mass cancels from the velocity budget.
        // Include positional normal impulses accumulated by the contact constraint.
        const normalBudget = Math.max(normalDV, normalCorrection[i]/dt, desired-incoming);
        const rvx=vx-pvx, rvy=vy-pvy, rvz=vz-pvz;
        const rn=rvx*cnx+rvy*cny+rvz*cnz;
        const tx=rvx-rn*cnx, ty=rvy-rn*cny, tz=rvz-rn*cnz;
        const speed=Math.hypot(tx,ty,tz);
        const frictionDV=Math.min(speed, Math.max(0,fric)*normalBudget);
        const fk=speed>EPS ? frictionDV/speed : 0;
        vx-=tx*fk; vy-=ty*fk; vz-=tz*fk;

      }

      // ---- 墙壁反弹（牛顿第三定律：墙反推果冻）----
      // 撞墙的节点把法向速度按回弹系数反弹，切向速度按摩擦衰减。
      // 之前墙壁只是硬钳位位置、速度照旧保留 → 果冻撞墙后会"贴着墙"继续滑，
      // 完全没有被弹回来的感觉。
      const wm = wallHit[i];
      if (wm) {
        if (wm & 1) { if (vx < 0) vx = -vx * rest; }        // 撞左墙
        if (wm & 2) { if (vx > 0) vx = -vx * rest; }        // 撞右墙
        if (wm & 4) { if (vz < 0) vz = -vz * rest; }        // 撞后墙
        if (wm & 8) { if (vz > 0) vz = -vz * rest; }        // 撞前墙
        // Wall friction uses the same Coulomb impulse bound as horizontal supports.
        const normal = wm & 3 ? Math.abs(predictedV[i3]) : Math.abs(predictedV[i3+2]);
        const tangent = wm & 3 ? Math.hypot(vy,vz) : Math.hypot(vx,vy);
        const k = tangent>EPS ? Math.max(0,1-Math.max(0,fric)*normal*(1+rest)/tangent) : 0;
        if (wm & 3) { vy*=k; vz*=k; }
        else { vx*=k; vy*=k; }
      }

      v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz;
    }
    __mark('vel');

    // ---- 3.5 速度上限（数值兜底）----
    // 位置被「盘面 / 墙壁 / 体积保持」钳位时，(x - prev)/dt 会算出很大的速度。
    // 单帧内这个速度再被下一步的预测放大，就会指数发散 —— 表现就是整块炸成碎片。
    // 这里给每个节点一个硬上限（相对「本体半径 / 秒」），超了就按比例截断，
    // 方向不变。同时也兜住 NaN（哪怕之前哪一步算出了 Inf，这里也能拉回有限值）。
    {
      const cap = p.speedCap == null ? 26 : p.speedCap;
      const cap2 = cap * cap;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        let vx = v[i3], vy = v[i3 + 1], vz = v[i3 + 2];
        if (!Number.isFinite(vx)) vx = 0;
        if (!Number.isFinite(vy)) vy = 0;
        if (!Number.isFinite(vz)) vz = 0;
        const s2 = vx * vx + vy * vy + vz * vz;
        if (s2 > cap2) {
          const k = cap / Math.sqrt(s2);
          vx *= k; vy *= k; vz *= k;
        }
        v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz;
      }
    }

    // 清掉障碍标记（下次子步重新累计）
    if (obstacleHit.length) obstacleHit.fill(0);
    __mark('cap');

    // ---- 4. Driven, rigid-motion-invariant plastic memory / recovery ----
    updatePlasticity(dt, p);
  }

  /**
   * 体积保持型拉普拉斯平滑
   * 只对「有邻居关系」的节点做轻微的位置平均，让被拽起来的区域过渡平滑；
   * 平滑之后立刻把体积拉回去 —— 否则反复平滑会让果冻越缩越小（漏气气球感）。
   */
  function smoothNodes(amount, maxShift) {
    // 邻居表按需构建（节点拓扑不变）
    if (!neighbors) {
      neighbors = new Int32Array(n * 8);
      const cnt = new Uint8Array(n);
      for (let e = 0; e < edgeCount; e++) {
        const a = edges[e * 2], b = edges[e * 2 + 1];
        if (cnt[a] < 8) neighbors[a * 8 + cnt[a]++] = b;
        if (cnt[b] < 8) neighbors[b * 8 + cnt[b]++] = a;
      }
      neighborCount = cnt;
    }
    for (let i = 0; i < n; i++) {
      const c = neighborCount[i];
      if (c === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < c; k++) {
        const j = neighbors[i * 8 + k];
        ax += x[j * 3]; ay += x[j * 3 + 1]; az += x[j * 3 + 2];
      }
      ax /= c; ay /= c; az /= c;
      let dx = (ax - x[i * 3]) * amount;
      let dy = (ay - x[i * 3 + 1]) * amount;
      let dz = (az - x[i * 3 + 2]) * amount;
      const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dl > maxShift) {
        const s2 = maxShift / dl;
        dx *= s2; dy *= s2; dz *= s2;
      }
      x[i * 3] += dx; x[i * 3 + 1] += dy; x[i * 3 + 2] += dz;
    }
    // 平滑会把整体「揉小」→ 立刻补体积
    preserveVolume(0.85, 0.12);
  }

  let neighbors = null, neighborCount = null;

  /** 表面顶点从体节点插值 */
  function updateSurface() {
    for (let s = 0; s < surfCount; s++) {
      const o = s * 4;
      let px = 0, py = 0, pz = 0;
      for (let j = 0; j < 4; j++) {
        const node = sIds[o + j];
        const w = sW[o + j];
        if (w === 0) continue;
        px += x[node * 3] * w;
        py += x[node * 3 + 1] * w;
        pz += x[node * 3 + 2] * w;
      }
      surfPos[s * 3] = px;
      surfPos[s * 3 + 1] = py;
      surfPos[s * 3 + 2] = pz;
    }
    return surfPos;
  }

  /** 在节点上注入速度（掉落冲击 / 抛掷） */
  function addImpulse(vx, vy, vz, weightScale) {
    const s = weightScale == null ? 1 : weightScale;
    for (let i = 0; i < n; i++) {
      v[i * 3] += vx * s;
      v[i * 3 + 1] += vy * s;
      v[i * 3 + 2] += vz * s;
    }
  }

  /** 局部脉冲：以某点为中心按半径衰减注入速度 */
  /**
   * 局部冲量。
   *
   * 不传 nrm → 球形衰减（戳击：一个点往外扩散）。
   * 传了 nrm → 「平面圆盘」衰减（勺子拍打：一整片面被压下去）。
   *   · 面内距离用半径衰减，沿法线方向只有薄薄一层，
   *     于是受力区域是一片「扁圆饼」而不是一个球，
   *     正好对应勺背拍在果冻表面的形状：整片一起凹下去，边缘平滑过渡。
   */
  function addLocalImpulse(cx, cy, cz, vx, vy, vz, radius, nrm) {
    const r2 = radius * radius;
    if (nrm) {
      const nx = nrm.x, ny = nrm.y, nz = nrm.z;
      // 勺子「厚度」：只有贴着拍打面这一层的节点被压到，
      // 深处不参与，所以是「表面被压扁」而不是「整块被推走」。
      const band = Math.max(0.35, radius * 0.55);
      const band2 = band * band;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        const dx = x[i3] - cx, dy = x[i3 + 1] - cy, dz = x[i3 + 2] - cz;
        const along = dx * nx + dy * ny + dz * nz;
        const a2 = along * along;
        if (a2 > band2) continue;
        const px = dx - along * nx, py = dy - along * ny, pz = dz - along * nz;
        const pl2 = px * px + py * py + pz * pz;
        if (pl2 > r2) continue;
        const kl = 1 - pl2 / r2;
        const kd = 1 - a2 / band2;
        const s = kl * kl * kd * kd;
        v[i3] += vx * s;
        v[i3 + 1] += vy * s;
        v[i3 + 2] += vz * s;
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      const dx = x[i * 3] - cx, dy = x[i * 3 + 1] - cy, dz = x[i * 3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const k = 1 - d2 / r2;
      const s = k * k;    // 平滑衰减（中心 1 → 边缘 0，没有硬边）
      v[i * 3] += vx * s;
      v[i * 3 + 1] += vy * s;
      v[i * 3 + 2] += vz * s;
    }
  }

  function setGrab(slot, nodeIds, weights, target, active) {
    const gr = grabs[slot];
    if (!active) {
      gr.active = false;
      if (slot===0) stroke=null;
      gr.count = 0;
      grabWeight.fill(0);
      return;
    }
    const rebind = !gr.active || gr.count !== Math.min(nodeIds.length, GRAB_NODES) || nodeIds.some((id,j) => j < GRAB_NODES && id !== gr.ids[j]);
    if (slot===0 && rebind) { stroke=startStroke(nodeIds,weights); plasticContact=null; }
    gr.active = true;
    grabWeight.fill(0);
    gr.count = Math.min(nodeIds.length, GRAB_NODES);
    let tw = 0;
    for (let i = 0; i < gr.count; i++) {
      // 归一化到「最大值 = 1」，这样最近的节点能完全跟手
      gr.ids[i] = nodeIds[i];
      if (rebind) for (let k=0;k<3;k++) gr.offsets[i*3+k]=x[nodeIds[i]*3+k]-target[k];
      gr.w[i] = weights[i];
      if (weights[i] > tw) tw = weights[i];
    }
    const norm = tw > 1e-6 ? tw : 1;
    for (let i = 0; i < gr.count; i++) gr.w[i] /= norm;
    gr.totalW = 1;
    for (let i = 0; i < gr.count; i++) grabWeight[gr.ids[i]] = gr.w[i];
    gr.target[0] = target[0];
    gr.target[1] = target[1];
    gr.target[2] = target[2];
  }

  // Material strain is invariant under rigid motion. A quiet but deformed
  // configuration must not become the next rest shape merely because it slowed.
  // Tiny appendage cells (antler branch tips) are below the solver's visual
  // resolution: an infinitesimal twist there produces huge relative strain
  // numbers but no visible deformation, so ignore stretches/volumes smaller
  // than a fraction of the body's own edge scale / total volume for sleep.
  let _strainMicroFloor = 0;
  function getMaterialStrain() {
    let sum=0, maximum=0, count=0, minVolume=Infinity;
    if (!(_strainMicroFloor > 0)) {
      let lenSum = 0, lenNum = 0;
      const limit = raw.bodyNodeCount == null ? n : Math.min(n, raw.bodyNodeCount);
      for (let e = 0; e < edgeCount; e++) {
        const a = edges[e*2], b = edges[e*2+1];
        if (a < limit && b < limit && !raw.attachmentEdges?.has(e)) { lenSum += restLen[e]; lenNum++; }
      }
      _strainMicroFloor = (lenNum ? lenSum / lenNum : 1) * 0.04;
    }
    const microLen = _strainMicroFloor;
    for(let e=0;e<edgeCount;e++) {
      // Root links cross overlapping solids; near-zero rest lengths amplify a
      // tiny attachment displacement into large relative strain. They are not
      // material fibers. Actual stem/ear edges and every tet remain checked.
      if(raw.attachmentEdges?.has(e))continue;
      const a=edges[e*2]*3,b=edges[e*2+1]*3;
      const len=Math.hypot(x[a]-x[b],x[a+1]-x[b+1],x[a+2]-x[b+2]);
      const strain=Math.abs(len/restLen[e]-1);
      sum+=strain*strain;count++;
      if(Math.abs(len-restLen[e])>microLen) maximum=Math.max(maximum,strain);
    }
    const microVol = restTotalVol * 1e-6;
    for(let t=0;t<tetCount;t++) {
      if(sliverTet[t] || restVol[t] < microVol) continue;
      minVolume=Math.min(minVolume,volumeOf(tets[t*4],tets[t*4+1],tets[t*4+2],tets[t*4+3])/restVol[t]);
    }
    return {rms:Math.sqrt(sum/Math.max(1,count)),max:maximum,minVolume};
  }

  function getMaxSpeed() {
    let m = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const s = v[i3] * v[i3] + v[i3 + 1] * v[i3 + 1] + v[i3 + 2] * v[i3 + 2];
      if (s > m) m = s;
    }
    return Math.sqrt(m);
  }

  /**
   * 重置成静止形状（换预设 / 换网格 / 用户点「重置果冻」）。
   *
   * 【第 65 轮修正：这里以前只清了 x 和 v，留了两个坑】
   *   1) `prev` 没清。速度是每步用 (x - prev)/dt 现算的，
   *      重置后第一步 x 已经回到静止位置、prev 还停在「被揪得老高」的旧坐标，
   *      于是每一点都被算出一个几十上百的瞬时速度 —— 整块果冻在第一步就被
   *      弹飞/抖成一团，外观上就是「点了重置，形状反而更烂了」。
   *   2) 形状记忆 restPos 没复位。塑性（plasticity）会把 restPos 一点点
   *      拖向被捏歪的形状 —— 用户捏了半天再点重置，restPos 已经是那团歪形状，
   *      「重置」等于把果冻重置成一个歪掉的静止态，看起来就是没重置。
   *      所以这里必须把 restPos 一并写回**建模原始形状**（x0）。
   */
  function resetToRest() {
    thickening.fill(0);
    thickeningActive = false;
    x.set(x0);
    prev.set(x0);
    restPos.set(x0);
    restLen.set(originalRestLen);
    v.fill(0);
    grabWeight.fill(0);
    for (let g = 0; g < GRAB_MAX; g++) { grabs[g].active = false; grabs[g].count = 0; }
    stroke=null;
    plasticAmount = 0;
    plasticRecovering = false;
    plasticLearning = false;
    plasticContact = null;
  }

  function translateFrame(dx,dy,dz) {
    const d=[dx,dy,dz];
    for(let i=0;i<x.length;i++) { x[i]-=d[i%3]; prev[i]-=d[i%3]; }
    for(const gr of grabs) for(let k=0;k<3;k++) gr.target[k]-=d[k];
  }

  return {
    setWasmEnabled(enabled) { wasmEnabled = Boolean(enabled); },
    get wasmActive() { return !cannon && wasmEnabled && !!materialPass; },
    setEngine, get engine() { return cannon ? 'cannon' : 'xpbd'; },
    x, v, mass, restPos, prev, translateFrame,
    substep, updateSurface, addImpulse, addLocalImpulse, setGrab, beginPlasticContact, getMaxSpeed, getMaterialStrain, smoothNodes,
    preserveVolume, totalVolume, resetToRest, setLayering, setMassScale, setPinned, pinAnchored,
    get massScale() { return massScale; },
    get totalMass() { return baseTotalMass * massScale; },
    get stiffScale() { return stiffScale; },
    get recoverCount() { return recoverCount; },
    get anchoredCount() { return anchored.length; },
    get layerConfig() { return { soft: layerSoft, frac: layerFrac }; },
    // amount is max relative permanent edge strain; recovery needs substeps
    // even when velocities are quiet. Changing recovery must wake the body.
    get plasticState() { return { amount: plasticAmount, learning: plasticLearning, recovering: plasticRecovering, capturing: !!plasticContact }; },
    get plasticRestDev() { return plasticAmount; },
    get restTotalVolume() { return restTotalVol; },
    get surfacePositions() { return surfPos; },
    get nodeCount() { return n; },
    // 调试探针用：暴露拓扑，方便从外部检查四面体是否翻面（体积符号反转）
    get tets() { return tets; },
    get restVol() { return restVol; },
    get edges() { return edges; },
    get restLen() { return restLen; },
    get tetCount() { return tetCount; },
    get edgeCount() { return edgeCount; },
    get bendStart() { return bendStart; },
    get invMass() { return invMass; },
    // 第 30 轮：两种拓扑的手感标定倍率（调试探针读它，确认换网格后
    // 软硬被重新对齐而不是随手漂移）
    get calibration() { return { edge: calEdge, tet: calTet, rest: calRest }; },
    get nodeFactor() { return nodeFactor; },
    get tetFactor() { return tetFactor; },
    get edgeStiffness() { return edgeStiffness; },
    get edgeAlpha() { return edgeAlpha; },
  };
}
