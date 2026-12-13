/**
 * XPBD 软体网格构建
 *
 * 采用「极坐标实体网格」（polar solid lattice）：
 *   j = 竖直层（0..J），k = 径向层（0..K，0 为轴心，K 为外表面），i = 角度
 *   每个体单元（j..j+1, k..k+1, i..i+1）剖成若干四面体，
 *   轴心处退化成楔形（三角形扇），但每个四面体都有真实体积。
 *
 * 这样得到的是「实心」四面体网格，不是薄壳：
 *   · 体积约束天然稳定（没有零体积单元）
 *   · 表面节点就是 k=K 的那一圈，渲染顶点直接绑上去
 *   · 抓取在表面拉扯时，内部单元会被一起拽动 → 真正的体积形变
 */

function tetVolume(a, b, c, d) {
  const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
  const bx = c[0] - a[0], by = c[1] - a[1], bz = c[2] - a[2];
  const cx = d[0] - a[0], cy = d[1] - a[1], cz = d[2] - a[2];
  return ((by * cz - bz * cy) * ax + (bz * cx - bx * cz) * ay + (bx * cy - by * cx) * az) / 6;
}

/** 把一个「三棱柱」剖成 3 个四面体（底面 a,b,c；顶面 A,B,C） */
function prism(i0, i1, i2, I0, I1, I2, out) {
  out.push(i0, i1, I1, I2);
  out.push(i0, I1, I0, I2);
  out.push(i0, i1, i2, I2);
}

/**
 * @param {(y:number)=>number} radiusAt  给定局部高度 y 返回该高度外表面半径
 * @param {{height:number, bottom:number, rows?:number, cols?:number, radial?:number}} opt
 *        height: 局部总高；bottom: 局部最低点（负值）
 */
export function buildDomePhysics(radiusAt, opt = {}) {
  const H = opt.height;
  const bottom = opt.bottom != null ? opt.bottom : 0;
  const rows = opt.rows || 14;      // 竖直层
  const cols = opt.cols || 16;      // 角度
  const radial = opt.radial || 3;   // 径向层数（含中心）

  const pos = [];
  const idx = (j, k, i) => `j${j}k${k}i${i}`;
  const map = new Map();
  const addNode = (key, x, y, z) => {
    const id = pos.length / 3;
    pos.push(x, y, z);
    map.set(key, id);
    return id;
  };

  // ---- 节点 ----
  const layers = [];   // layers[j][k][i]
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const y = bottom + H * t;
    const R = Math.max(0.05, radiusAt(y));
    const kl = [];
    for (let k = 0; k <= radial; k++) {
      const kr = k === 0 ? 0 : (k === radial ? R : R * (k / radial) * 0.94);
      const ring = [];
      if (k === 0) {
        // 轴心一个节点
        ring.push(addNode(idx(j, 0, 0), 0, y, 0));
      } else {
        for (let i = 0; i < cols; i++) {
          const a = (i / cols) * Math.PI * 2;
          ring.push(addNode(idx(j, k, i), Math.cos(a) * kr, y, Math.sin(a) * kr));
        }
      }
      kl.push(ring);
    }
    layers.push(kl);
  }

  // ---- 四面体 ----
  const tets = [];
  const tmp = [];
  for (let j = 0; j < rows; j++) {
    for (let k = 0; k < radial; k++) {
      for (let i = 0; i < cols; i++) {
        const i2 = (i + 1) % cols;
        const A = layers[j][k], B = layers[j][k + 1];
        const C = layers[j + 1][k], D = layers[j + 1][k + 1];

        if (k === 0) {
          // 楔形：轴上的两个节点 + 内圈两个角度节点（上下各一组）
          const a0 = A[0], aT = C[0];
          const b0 = B[i], b1 = B[i2];
          const d0 = D[i], d1 = D[i2];
          tmp.length = 0;
          prism(a0, b0, b1, aT, d0, d1, tmp);
          tets.push(...tmp);
        } else {
          const a0 = A[i], a1 = A[i2];
          const b0 = B[i], b1 = B[i2];
          const c0 = C[i], c1 = C[i2];
          const d0 = D[i], d1 = D[i2];
          // 立方体剖成 5 个四面体（保证体积）
          tets.push(a0, b0, b1, d1);
          tets.push(a0, b1, a1, d1);
          tets.push(a0, a1, c1, d1);
          tets.push(a0, c1, c0, d1);
          tets.push(a0, c0, b0, d1);
        }
      }
    }
  }

  // ---- 只保留有体积的四面体，并统一为「正体积」----
  const keep = [];
  const keepVol = [];
  let dropped = 0;
  for (let t = 0; t < tets.length / 4; t++) {
    const i0 = tets[t * 4], i1 = tets[t * 4 + 1], i2 = tets[t * 4 + 2], i3 = tets[t * 4 + 3];
    const v = tetVolume(
      [pos[i0 * 3], pos[i0 * 3 + 1], pos[i0 * 3 + 2]],
      [pos[i1 * 3], pos[i1 * 3 + 1], pos[i1 * 3 + 2]],
      [pos[i2 * 3], pos[i2 * 3 + 1], pos[i2 * 3 + 2]],
      [pos[i3 * 3], pos[i3 * 3 + 1], pos[i3 * 3 + 2]],
    );
    if (Math.abs(v) < 1e-6 || !Number.isFinite(v)) { dropped++; continue; }
    if (v < 0) {
      keep.push(i0, i2, i1, i3);
      keepVol.push(-v);
    } else {
      keep.push(i0, i1, i2, i3);
      keepVol.push(v);
    }
  }

  const nodeCount = pos.length / 3;

  // ---- 唯一边 ----
  const edges = [];
  const restLen = [];
  const seen = new Set();
  for (let t = 0; t < keep.length / 4; t++) {
    const ids = [keep[t * 4], keep[t * 4 + 1], keep[t * 4 + 2], keep[t * 4 + 3]];
    for (let a = 0; a < 4; a++) {
      for (let b = a + 1; b < 4; b++) {
        const lo = Math.min(ids[a], ids[b]), hi = Math.max(ids[a], ids[b]);
        const key = lo * nodeCount + hi;
        if (seen.has(key)) continue;
        seen.add(key);
        const dx = pos[hi * 3] - pos[lo * 3];
        const dy = pos[hi * 3 + 1] - pos[lo * 3 + 1];
        const dz = pos[hi * 3 + 2] - pos[lo * 3 + 2];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < 1e-6) continue;
        edges.push(lo, hi);
        restLen.push(len);
      }
    }
  }

  // ---- 质量 ----
  const nodeVol = new Float64Array(nodeCount);
  for (let t = 0; t < keepVol.length; t++) {
    for (let k = 0; k < 4; k++) nodeVol[keep[t * 4 + k]] += keepVol[t] / 4;
  }
  const ref = nodeVol.reduce((a, b) => a + b, 0) / nodeCount || 1;
  const invMass = new Float64Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) invMass[i] = nodeVol[i] > 1e-9 ? ref / nodeVol[i] : 1;

  // ---- 表面节点（k = radial 的外圈 + 顶/底轴心）----
  const surfaceIndices = [];
  for (let j = 0; j <= rows; j++) {
    if (j === 0 || j === rows) surfaceIndices.push(layers[j][0][0]);
    for (let i = 0; i < cols; i++) surfaceIndices.push(layers[j][radial][i]);
  }

  return {
    nodes: Float64Array.from(pos),
    nodeCount,
    tets: Int32Array.from(keep),
    tetCount: keep.length / 4,
    restVol: Float64Array.from(keepVol),
    edges: Int32Array.from(edges),
    edgeCount: restLen.length,
    restLen: Float64Array.from(restLen),
    invMass,
    totalMass: 1,
    surfaceIndices,
    dropped,
    _pos: pos,
    height: H,
    bottom,
  };
}

/** Bind interior points to actual tetrahedra. Exterior points project to the
 * nearest boundary triangle with nonnegative weights; a separate local offset
 * follows the cell deformation (thin skin) or proper rotation (appendages). */
export function bindSurface(renderPositions, physics, vertexParts) {
  const nodes=physics._pos || physics.positions || physics.nodes, tets=physics.tets;
  if(!nodes || !tets || !tets.length) throw new Error('Surface binding requires a tetrahedral solid');
  const cells=[], faces=new Map();
  for(let t=0;t<tets.length;t+=4) {
    const ids=Array.from(tets.subarray(t,t+4));
    const [a,b,c,d]=ids, ax=nodes[a*3],ay=nodes[a*3+1],az=nodes[a*3+2];
    const x=nodes[b*3]-ax,y=nodes[b*3+1]-ay,z=nodes[b*3+2]-az;
    const X=nodes[c*3]-ax,Y=nodes[c*3+1]-ay,Z=nodes[c*3+2]-az;
    const u=nodes[d*3]-ax,v=nodes[d*3+1]-ay,w=nodes[d*3+2]-az;
    const det=x*(Y*w-Z*v)+y*(Z*u-X*w)+z*(X*v-Y*u);
    if(!Number.isFinite(det)||Math.abs(det)<1e-20)continue;
    const inv=[(Y*w-Z*v)/det,(Z*u-X*w)/det,(X*v-Y*u)/det,
      (v*z-w*y)/det,(w*x-u*z)/det,(u*y-v*x)/det,
      (y*Z-z*Y)/det,(z*X-x*Z)/det,(x*Y-y*X)/det];
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const i of ids)for(let k=0;k<3;k++){min[k]=Math.min(min[k],nodes[i*3+k]);max[k]=Math.max(max[k],nodes[i*3+k]);}
    const index=cells.length;
    let part = 0;
    if (physics.softParts) for (const [id, range] of physics.softParts) {
      if (t / 4 >= range.tetStart && t / 4 < range.tetStart + range.tetCount) { part = id; break; }
    }
    cells.push({ids,inv,origin:[ax,ay,az],min,max,tet:t/4,part});
    for(const f of [[a,b,c],[a,b,d],[a,c,d],[b,c,d]]) {
      const key=f.slice().sort((a,b)=>a-b).join(',');
      const old=faces.get(key); if(old)old.count++;else faces.set(key,{ids:f,cell:index,count:1});
    }
  }
  const boundary=Array.from(faces.values()).filter(f=>f.count===1);
  if(!cells.length)throw new Error('Surface binding found no nondegenerate tetrahedra');
  // Bounding volume trees keep high-detail binding local rather than scanning
  // every cell and boundary triangle for every render vertex.
  const tree = items => {
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const item of items)for(let k=0;k<3;k++){min[k]=Math.min(min[k],item.min[k]);max[k]=Math.max(max[k],item.max[k]);}
    if(items.length<=8)return {min,max,items};
    let axis=0;for(let k=1;k<3;k++)if(max[k]-min[k]>max[axis]-min[axis])axis=k;
    items.sort((a,b)=>(a.min[axis]+a.max[axis])-(b.min[axis]+b.max[axis]));
    const mid=items.length>>1;
    return {min,max,left:tree(items.slice(0,mid)),right:tree(items.slice(mid))};
  };
  for(let i=0;i<cells.length;i++)cells[i].index=i;
  for(const face of boundary){
    face.min=[Infinity,Infinity,Infinity];face.max=[-Infinity,-Infinity,-Infinity];
    for(const id of face.ids)for(let k=0;k<3;k++){face.min[k]=Math.min(face.min[k],nodes[id*3+k]);face.max[k]=Math.max(face.max[k],nodes[id*3+k]);}
  }
  // Overlapping ear roots must not bind ear skin to the body (or the reverse).
  // Build separate search trees while sharing the global tet/gradient indexing.
  const partTrees = new Map();
  const partIds = new Set(cells.map(cell => cell.part));
  for (const part of partIds) {
    partTrees.set(part, {
      cellTree: tree(cells.filter(cell => cell.part === part)),
      faceTree: tree(boundary.filter(face => cells[face.cell].part === part)),
    });
  }
  const boxDistance=(p,box)=>{
    let d=0;for(let k=0;k<3;k++){const q=Math.max(box.min[k]-p[k],0,p[k]-box.max[k]);d+=q*q;}return d;
  };
  const bary=(cell,p)=>{
    const q=p.map((v,k)=>v-cell.origin[k]),m=cell.inv;
    const b=m[0]*q[0]+m[1]*q[1]+m[2]*q[2];
    const c=m[3]*q[0]+m[4]*q[1]+m[5]*q[2];
    const d=m[6]*q[0]+m[7]*q[1]+m[8]*q[2];return [1-b-c-d,b,c,d];
  };
  // Squared distance to the filled triangle, including its edges and corners.
  const distance=(p,f,point=false)=>{
    const a=f.ids.map(id=>[nodes[id*3],nodes[id*3+1],nodes[id*3+2]]);
    const sub=(a,b)=>a.map((v,k)=>v-b[k]),dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
    const ab=sub(a[1],a[0]),ac=sub(a[2],a[0]),ap=sub(p,a[0]);
    const d1=dot(ab,ap),d2=dot(ac,ap),d00=dot(ab,ab),d01=dot(ab,ac),d11=dot(ac,ac);
    const den=d00*d11-d01*d01;
    if(den>0){const v=(d11*d1-d01*d2)/den,w=(d00*d2-d01*d1)/den;
      if(v>=0&&w>=0&&v+w<=1){const q=ap.map((x,k)=>x-v*ab[k]-w*ac[k]);return point?p.map((x,k)=>x-q[k]):dot(q,q);}}
    let best=Infinity,closest;
    for(let e=0;e<3;e++){
      const v=sub(a[(e+1)%3],a[e]),q=sub(p,a[e]);
      const t=Math.max(0,Math.min(1,dot(q,v)/Math.max(1e-30,dot(v,v))));
      const r=q.map((x,k)=>x-t*v[k]),d=dot(r,r);
      if(d<best){best=d;closest=p.map((x,k)=>x-r[k]);}
    }return point?closest:best;
  };
  const count=renderPositions.length/3, ids=new Int32Array(count*4);
  // Double precision preserves partition of unity even for exterior attachments.
  const weights=new Float64Array(count*4),tetIds=new Int32Array(count);
  const offsets=new Float64Array(count*3),rigidOffsets=new Uint8Array(count);
  const inverseRest=new Float64Array(physics.tetCount*9);
  for(const cell of cells)inverseRest.set(cell.inv,cell.tet*9);
  const diagnostics={inside:0,outside:0,maxWeight:0,maxRestError:0};
  for(let v=0;v<count;v++){
    const p=Array.from(renderPositions.subarray(v*3,v*3+3));
    const part = vertexParts ? vertexParts[v] : 0;
    const { cellTree, faceTree } = partTrees.get(part) || partTrees.get(0);
    let chosen=-1,ws;
    const stack=[cellTree];
    while(stack.length && chosen<0){
      const box=stack.pop();if(boxDistance(p,box)>1e-16)continue;
      if(box.items)for(const cell of box.items){
        if(boxDistance(p,cell)>1e-16)continue;
        const w=bary(cell,p);if(w.every(x=>x>=-1e-8&&x<=1+1e-8)){chosen=cell.index;ws=w;break;}
      } else {stack.push(box.right,box.left);}
    }
    if(chosen>=0)diagnostics.inside++;
    else {
      diagnostics.outside++;let best=Infinity,bestFace;
      const visit=box=>{
        if(boxDistance(p,box)>best+1e-16)return;
        if(box.items)for(const face of box.items){
          if(boxDistance(p,face)>best+1e-16)continue;
          const d=distance(p,face);if(d<best){best=d;chosen=face.cell;bestFace=face;}
        } else {
          const dl=boxDistance(p,box.left),dr=boxDistance(p,box.right);
          if(dl<=dr){visit(box.left);visit(box.right);}else{visit(box.right);visit(box.left);}
        }
      };
      visit(faceTree);
      const q=distance(p,bestFace,true);
      ws=bary(cells[chosen],q).map(w=>Math.max(0,Math.min(1,w)));
      const sum=ws.reduce((a,b)=>a+b,0);ws=ws.map(w=>w/sum);
      for(let k=0;k<3;k++)offsets[v*3+k]=p[k]-q[k];
      // Thin skin follows local strain; protruding appendages retain their shape.
      rigidOffsets[v]=best>0.15*0.15?1:0;
    }
    const cell=cells[chosen];tetIds[v]=cell.tet;
    for(let k=0;k<4;k++){ids[v*4+k]=cell.ids[k];weights[v*4+k]=ws[k];diagnostics.maxWeight=Math.max(diagnostics.maxWeight,Math.abs(ws[k]));}
    for(let axis=0;axis<3;axis++){
      let value=0;for(let k=0;k<4;k++)value+=nodes[cell.ids[k]*3+axis]*ws[k];
      diagnostics.maxRestError=Math.max(diagnostics.maxRestError,Math.abs(value+offsets[v*3+axis]-p[axis]));
    }
  }
  return {ids,weights,tetIds,offsets,rigidOffsets,inverseRest,diagnostics};
}

/** Recover a continuous deformation-gradient field on the physical nodes.
 * Cell gradients are discontinuous; applying them directly to an exterior skin
 * creates a different offset stretch on either side of every coarse face.
 * Rest-volume weighting preserves every affine deformation exactly. */
// Newton polar iteration shares one reusable output buffer. Scalar cofactors avoid
// allocating two arrays for every node and every iteration.
function polarRotation(out, o) {
  for (let it = 0; it < 16; it++) {
    const a=out[o],b=out[o+1],c=out[o+2],d=out[o+3],e=out[o+4],f=out[o+5],g=out[o+6],h=out[o+7],i=out[o+8];
    const det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
    if (!Number.isFinite(det) || Math.abs(det)<1e-12) {
      for (let j=0;j<9;j++) out[o+j]=0;
      out[o]=out[o+4]=out[o+8]=1;
      break;
    }
    const n0=(a+(e*i-f*h)/det)*.5,n1=(b+(f*g-d*i)/det)*.5,n2=(c+(d*h-e*g)/det)*.5;
    const n3=(d+(c*h-b*i)/det)*.5,n4=(e+(a*i-c*g)/det)*.5,n5=(f+(b*g-a*h)/det)*.5;
    const n6=(g+(b*f-c*e)/det)*.5,n7=(h+(c*d-a*f)/det)*.5,n8=(i+(a*e-b*d)/det)*.5;
    const error=Math.max(Math.abs(n0-a),Math.abs(n1-b),Math.abs(n2-c),Math.abs(n3-d),Math.abs(n4-e),Math.abs(n5-f),Math.abs(n6-g),Math.abs(n7-h),Math.abs(n8-i));
    out[o]=n0;out[o+1]=n1;out[o+2]=n2;out[o+3]=n3;out[o+4]=n4;out[o+5]=n5;out[o+6]=n6;out[o+7]=n7;out[o+8]=n8;
    if (error<1e-9) break;
  }
}

export function bindingNodeFrames(physics, binding, positions, cache = {}) {
  const count = positions.length / 3;
  const gradients = cache.gradients?.length === count * 9 ? cache.gradients : new Float64Array(count * 9);
  const weights = cache.weights?.length === count ? cache.weights : new Float64Array(count);
  gradients.fill(0); weights.fill(0);
  const tets = physics.tets, inverse = binding.inverseRest;
  const f = cache.cellScratch || new Float64Array(9);
  for (let t=0;t<tets.length/4;t++) {
    const t4=t*4,a=tets[t4]*3,b=tets[t4+1]*3,c=tets[t4+2]*3,d=tets[t4+3]*3,m=t*9;
    for (let row=0;row<3;row++) {
      const u=positions[b+row]-positions[a+row],v=positions[c+row]-positions[a+row],w=positions[d+row]-positions[a+row],r=row*3;
      for (let col=0;col<3;col++) f[r+col]=u*inverse[m+col]+v*inverse[m+3+col]+w*inverse[m+6+col];
    }
    const weight=Math.abs(physics.restVol[t]);
    for (let k=0;k<4;k++) {
      const node=tets[t4+k],o=node*9;
      weights[node]+=weight;
      for (let j=0;j<9;j++) gradients[o+j]+=f[j]*weight;
    }
  }
  for (let node=0;node<count;node++) {
    const o=node*9,weight=weights[node];
    if (weight>0) for (let j=0;j<9;j++) gradients[o+j]/=weight;
    else { gradients[o]=gradients[o+4]=gradients[o+8]=1; }
  }
  const rotations=cache.rotations?.length === count*9 ? cache.rotations : new Float64Array(count*9);
  rotations.set(gradients);
  for (let node=0;node<count;node++) polarRotation(rotations,node*9);
  cache.gradients=gradients;cache.rotations=rotations;cache.weights=weights;cache.cellScratch=f;
  return cache;
}

/** Per-cell deformation gradient and proper polar rotation for attachment offsets. */
export function bindingFrame(physics, binding, positions, tet) {
  const t=physics.tets,t4=tet*4,m=binding.inverseRest,m9=tet*9;
  const a=t[t4]*3,b=t[t4+1]*3,c=t[t4+2]*3,d=t[t4+3]*3;
  const F=new Float64Array(9);
  for (let row=0;row<3;row++) {
    const u=positions[b+row]-positions[a+row],v=positions[c+row]-positions[a+row],w=positions[d+row]-positions[a+row],r=row*3;
    for (let col=0;col<3;col++) F[r+col]=u*m[m9+col]+v*m[m9+3+col]+w*m[m9+6+col];
  }
  const R=Array.from(F);
  polarRotation(R,0);
  // An inverted physical cell cannot define a proper attachment rotation.
  const det=R[0]*(R[4]*R[8]-R[5]*R[7])-R[1]*(R[3]*R[8]-R[5]*R[6])+R[2]*(R[3]*R[7]-R[4]*R[6]);
  if(det<0){R[2]*=-1;R[5]*=-1;R[8]*=-1;}
  return {F,R};
}
