import * as THREE from 'three';

// All shapes are swept closed disks. u*u+v*v=1 is the skin, (0,0)
// is the section center, and t=0/1 are single, genuine endpoint apices.
// Rendering, color patches and the coarse XPBD solid share this mapping.
const TAU = Math.PI * 2;
const PRESETS = {
  codeBear:      {shape:'round',r:.64,thick:.58,x:1.72,y:.88,angle:-.12},
  codePanda:     {shape:'round',r:.62,thick:.56,x:1.70,y:.90,angle:-.08},
  codeMouse:     {shape:'round',r:.78,thick:.48,x:1.86,y:.88,angle:-.12},
  codeHamster:   {shape:'round',r:.48,thick:.56,x:1.84,y:.90,angle:-.16},
  codeTiger:     {shape:'round',r:.52,thick:.55,x:1.80,y:.92,angle:-.12},
  codeCat:       {shape:'point',w:.58,len:1.10,thick:.36,x:1.48,y:.89,angle:-.25},
  codeFox:       {shape:'point',w:.60,len:1.38,thick:.38,x:1.38,y:.88,angle:-.26},
  codeDog:       {shape:'petal',w:.43,len:1.50,thick:.24,x:2.12,y:.79,angle:-2.65},
  codeRabbit:    {shape:'petal',w:.66,len:2.12,thick:.32,x:.98,y:.86,angle:-.16},
  codeLopRabbit: {shape:'petal',w:.50,len:1.85,thick:.26,x:1.95,y:.84,angle:-2.70},
  codePig:       {shape:'point',w:.54,len:.86,thick:.26,x:1.65,y:.88,angle:-.75},
  codeSheep:     {shape:'petal',w:.34,len:1.04,thick:.22,x:2.08,y:.81,angle:-1.85},
  codeCow:       {shape:'petal',w:.42,len:1.12,thick:.22,x:1.97,y:.82,angle:-1.40},
  codeDeer:      {shape:'petal',w:.32,len:1.18,thick:.20,x:1.80,y:.86,angle:-.85},
  codeKoala:     {shape:'ruff',x:1.83,y:.83,inset:.18,angle:-.83,len:1.50,w:.88,thick:.41,patch:[.22,.84,.68,.36]},
  codeFennec:    {shape:'sail',x:1.19,y:.93,inset:.30,angle:-.52,len:2.10,w:.79,thick:.32,patch:[.19,.87,.76,.27]},
  codeSquirrel:  {shape:'tuft',x:1.44,y:.91,inset:.24,angle:-.23,len:1.64,w:.49,thick:.31,patch:[.20,.71,.64,.32]},
  codeElephant:  {shape:'fan',x:2.16,y:.75,angle:-1.54,len:1.90,w:1.06,thick:.34,patch:[.21,.86,.71,.35]},
  codeAlpaca:    {shape:'curl',x:.93,y:.955,inset:.25,angle:-.34,len:1.55,w:.39,thick:.26,patch:[.18,.86,.61,.35]},
  codeSpaniel:   {shape:'drop',x:2.40,y:.67,angle:-2.16,len:1.92,w:.60,thick:.36,patch:[.32,.89,.63,.35]},
};

const sectionRadius = t => Math.sqrt(Math.max(0, 4*t*(1-t)));
function ellipsoid(radius, thickness) {
  return (t,u,v) => {
    const r=radius*sectionRadius(t);
    return [r*u, radius*(2*t-1), r*v*thickness];
  };
}
function petal(length,width,thickness) {
  return (t,u,v) => {
    const r=sectionRadius(t);
    return [r*u*width*(.8+.2*Math.sin(Math.PI*t)),t*length,r*v*thickness];
  };
}
// Vary the width and the centre of each disk, not its winding. The same
// profile drives the coloured inset, skin and solid on both sides.
function sculptedEar(cfg,side) {
  return (t,u,v) => {
    const r=sectionRadius(t);
    let width=1,bend=0,forward=0;
    switch(cfg.shape) {
      case 'ruff': // Koala: three soft scallops on a round puff.
        width=1-.10*Math.cos(6*Math.PI*t);
        break;
      case 'sail': // Fennec: broad bowl narrowing to a swept tip.
        width=1.36-.93*t;
        bend=.40*t*t;
        break;
      case 'tuft': // Squirrel: plump base and a slim flick of fur.
        width=1.11-.82/(1+Math.exp(-22*(t-.65)));
        bend=.34*t**4;
        break;
      case 'fan': // Elephant: flared upper and lower lobes, tucked rim.
        width=.73+.48*t-.16*Math.exp(-100*(t-.56)**2);
        forward=.22*t*t;
        break;
      case 'curl': // Alpaca: banana ears with tips turned back in.
        bend=.31*Math.sin(Math.PI*t);
        width=1.19-.44*t;
        break;
      case 'drop': // Spaniel: a narrow neck and a heavy, forward curl.
        width=.39+1.20*t;
        bend=-.46*t*(1-t);
        forward=.38*t*t;
        break;
    }
    return [side*bend+r*u*cfg.w*width,t*cfg.len,r*v*cfg.thick+forward];
  };
}
function capsule(radius,stem,widthScale=()=>1,depthScale=1,base=0) {
  const total=stem+2*radius;
  return (t,u,v) => {
    const y=t*total;
    const axial=Math.max(radius,Math.min(radius+stem,y));
    const r=Math.sqrt(Math.max(0,radius*radius-(y-axial)**2));
    return [r*u*widthScale(t),y+base,r*v*depthScale];
  };
}

// Right half of the former quadratic outline, ordered bottom to top. The base
// segment now starts wide (about 70% of the full width) so cat/fox/pig ears meet
// the jelly with a broad, round bottom instead of a pinched point; the old .1
// bevel rim keeps the familiar silhouette at the top.
const POINT_CURVES = [
  [[.70,-.40],[.88,-.37],[1,-.30]],
  [[1,-.30],[.65,.25],[.13,.65]],
  [[.13,.65],[.065,.725],[0,.725]],
];
function pointWidth(y) {
  const curve=POINT_CURVES.find(c=>y<=c[2][1]) || POINT_CURVES[2];
  let lo=0,hi=1;
  for(let i=0;i<30;i++) {
    const q=(lo+hi)*.5, a=1-q;
    const py=a*a*curve[0][1]+2*a*q*curve[1][1]+q*q*curve[2][1];
    if(py<y)lo=q;else hi=q;
  }
  const q=(lo+hi)*.5,a=1-q;
  return a*a*curve[0][0]+2*a*q*curve[1][0]+q*q*curve[2][0];
}
function pointed(width,height,thickness) {
  const bottom=-.4*height-.1,top=.725*height+.1;
  return (t,u,v) => {
    const y=bottom+(top-bottom)*t;
    if(t<=0||t>=1)return [0,y,0];
    const outlineY=Math.max(-.4,Math.min(.725,y/height));
    const capDistance=Math.max(0,-.4*height-y,y-.725*height);
    const bevel=Math.sqrt(Math.max(0,.01-capDistance*capDistance));
    const w=pointWidth(outlineY)*width+bevel;
    // A rounded rectangle section retains the old broad, flat front and
    // softly beveled sides rather than making a thin triangular wedge.
    const r=sectionRadius(t), exponent=.45;
    const rounded=a=>Math.abs(a)<1e-12?0:Math.sign(a)*Math.pow(Math.abs(a),exponent);
    return [w*rounded(u),y,(thickness*.5+.1)*r*rounded(v)];
  };
}
function hangingEar(side,rabbit) {
  if (rabbit) return (t,u,v) => {
    // Reverse the section coordinate with the mirrored centerline so both
    // sides retain outward surface winding, including their colour patches.
    u*=-side;
    // Start inside the cheek, not in front of the dome. Keep the first
    // sections nearly horizontal, then turn down into a broad rounded lobe.
    const x=3.12*t-1.42*t*t, y=-.42*t-1.58*t*t;
    const dx=3.12-2.84*t, dy=-.42-3.16*t, length=Math.hypot(dx,dy);
    const r=sectionRadius(t), width=r*(.45+.38*t);
    return [side*(x-dy/length*width*u),y+dx/length*width*u,
      .52*t+r*.34*v];
  };
  // Short folded puppy ears: a high shoulder rolls forward into a round tip.
  // Fixed oblique cross sections keep the inside of the bend from folding over.
  return (t,u,v) => {
    const r=sectionRadius(t), across=-side*u*r*(.58+.37*t);
    const x=2.45*t-.92*t*t, y=.48*t-1.53*t*t;
    return [side*(x+.65*across), y+.76*across,
      .71*t+r*(.38+.12*t)*v];
  };
}
// A softly curved, tapered tube with hemispherical ends. Its section stays
// perpendicular to the centerline, so a bent stem never becomes a flat stick.
function antlerTube(side, points, radius) {
  // 控制点数量不固定（主枝 5 个、内侧分叉 3 个），用穿过所有点的 Catmull-Rom 曲线；
  // 以前用 CubicBezierCurve3 只吃前 4 个点，多出来的点被丢掉、不足 4 个点时终点
  // 变成 undefined/零向量，导致角上多出一块绕回角根的细管。
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x,y,z=0])=>new THREE.Vector3(side*x,y,z)),
    false,
    'centripetal'
  );
  return (t,u,v) => {
    const p=curve.getPoint(t), tangent=curve.getTangent(t);
    const normal=new THREE.Vector3(tangent.y,-tangent.x,0).normalize();
    const total=curve.getLength(), cap=Math.min(.22,radius/total);
    const q=t<cap?t/cap:t>1-cap?(1-t)/cap:1;
    const r=radius*(1-.32*t)*Math.sqrt(Math.max(0,q*(2-q)));
    return [p.x+normal.x*r*u,p.y+normal.y*r*u,p.z+r*v];
  };
}
function cowHorn(side) {
  return (t,u,v) => {
    const r=sectionRadius(t)*.34*(1-.48*t);
    return [r*u+side*.18*t*t,.64*t,r*v];
  };
}
function placed(map,angle,x,y,z) {
  const c=Math.cos(angle),s=Math.sin(angle);
  return (t,u,v) => {
    const p=map(t,u,v);
    return [p[0]*c-p[1]*s+x,p[0]*s+p[1]*c+y,p[2]+z];
  };
}
// Compliance multiplier along a limb (smaller = stiffer). Root stays firm,
// then rigidity fades smoothly toward the free tip with a smoothstep, so
// neighbouring tetrahedra never meet at an abrupt hard/soft step.
function decayingStiffness(root,tip) {
  return t => {
    const s=Math.min(1,Math.max(0,t));
    const ease=s*s*(3-2*s);
    return root+(tip-root)*ease;
  };
}
function geometry(positions,uvs,indices) {
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
function surface(map,segments=32,steps=40) {
  const p=[],uv=[],indices=[];
  p.push(...map(0,0,0)); uv.push(.5,0);
  for(let j=1;j<steps;j++)for(let k=0;k<=segments;k++) {
    const theta=k/segments*TAU;
    p.push(...map(j/steps,Math.cos(theta),Math.sin(theta)));
    uv.push(k/segments,j/steps);
  }
  const end=p.length/3;
  p.push(...map(1,0,0));uv.push(.5,1);
  const ring=(j,k)=>1+(j-1)*(segments+1)+k;
  for(let k=0;k<segments;k++) {
    indices.push(0,ring(1,k),ring(1,k+1));
    for(let j=1;j<steps-1;j++) {
      const a=ring(j,k),b=ring(j+1,k),c=ring(j,k+1),d=ring(j+1,k+1);
      indices.push(a,b,c,c,b,d);
    }
    indices.push(end,ring(steps-1,k+1),ring(steps-1,k));
  }
  const g=geometry(p,uv,indices),n=g.attributes.normal;
  // The UV split is a single geometric seam; give its copies one normal.
  for(let j=1;j<steps;j++) {
    const a=ring(j,0),b=ring(j,segments);
    const v=new THREE.Vector3(n.getX(a)+n.getX(b),n.getY(a)+n.getY(b),n.getZ(a)+n.getZ(b)).normalize();
    n.setXYZ(a,v.x,v.y,v.z);n.setXYZ(b,v.x,v.y,v.z);
  }
  return g;
}
function frontPatch(map,start,end,width,taper=.25) {
  const p=[],uv=[],indices=[],nx=16,ny=32;
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++) {
    const s=j/ny,t=start+(end-start)*s;
    const u=(2*i/nx-1)*width*Math.pow(Math.sin(Math.PI*s),taper);
    const v=Math.sqrt(Math.max(0,1-u*u));
    const point=map(t,u,v);
    // Lift just enough to avoid depth fighting, along this same surface's
    // normal. UVs belong solely to the patch and span an independent 0..1.
    const e=1e-4,ua=Math.max(-.9999,u-e),ub=Math.min(.9999,u+e);
    const a=map(t,ua,Math.sqrt(1-ua*ua)),b=map(t,ub,Math.sqrt(1-ub*ub));
    const c=map(t-e,u,v),d=map(t+e,u,v);
    const normal=new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2])
      .cross(new THREE.Vector3(d[0]-c[0],d[1]-c[1],d[2]-c[2])).normalize();
    p.push(point[0]+normal.x*.003,point[1]+normal.y*.003,point[2]+normal.z*.003);
    uv.push(i/nx,s);
    if(i<nx&&j<ny) {
      const a=j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1;
      indices.push(a,b,c,b,d,c);
    }
  }
  return geometry(p,uv,indices);
}
function signedSixVolume(nodes,a,b,c,d) {
  const ax=nodes[a*3],ay=nodes[a*3+1],az=nodes[a*3+2];
  const bx=nodes[b*3]-ax,by=nodes[b*3+1]-ay,bz=nodes[b*3+2]-az;
  const cx=nodes[c*3]-ax,cy=nodes[c*3+1]-ay,cz=nodes[c*3+2]-az;
  const dx=nodes[d*3]-ax,dy=nodes[d*3+1]-ay,dz=nodes[d*3+2]-az;
  return bx*(cy*dz-cz*dy)-by*(cx*dz-cz*dx)+bz*(cx*dy-cy*dx);
}
function solid(map,part,steps=9,segments=8,rootLimit=.24) {
  const nodes=[],tets=[],rootNodes=[],nodeT=[];
  const add=(t,u,v)=> {
    const index=nodes.length/3;nodes.push(...map(t,u,v));
    nodeT.push(t);
    if(t<=rootLimit)rootNodes.push(index);
    return index;
  };
  const first=add(0,0,0),rings=[];
  for(let j=1;j<steps;j++) {
    const t=j/steps,ring=[add(t,0,0)];
    for(let k=0;k<segments;k++)ring.push(add(t,Math.cos(k/segments*TAU),Math.sin(k/segments*TAU)));
    rings.push(ring);
  }
  const last=add(1,0,0);
  const tet=(a,b,c,d)=> {
    const volume=signedSixVolume(nodes,a,b,c,d);
    if(!Number.isFinite(volume)||Math.abs(volume)<1e-14)throw new Error('Degenerate swept ear tetrahedron');
    if(volume<0)tets.push(a,c,b,d);else tets.push(a,b,c,d);
  };
  for(let k=0;k<segments;k++) {
    const a=k+1,b=(k+1)%segments+1;
    tet(first,rings[0][0],rings[0][a],rings[0][b]);
    for(let j=0;j<rings.length-1;j++) {
      // Sort the triangular base globally before splitting its prism. Every
      // shared rectangular face then uses the same lower->upper diagonal,
      // including the angular seam and adjacent center wedges.
      const order=[0,a,b].sort((x,y)=>rings[j][x]-rings[j][y]);
      const [p,q,r]=order.map(i=>rings[j][i]);
      const [P,Q,R]=order.map(i=>rings[j+1][i]);
      tet(p,q,r,R);tet(p,q,Q,R);tet(p,P,Q,R);
    }
    const ring=rings[rings.length-1];
    tet(last,ring[0],ring[a],ring[b]);
  }
  return {part,nodes,tets,rootNodes,nodeT};
}

/**
 * Return the existing outer/inner BufferGeometry arrays plus coarse solids.
 * Each geometry's userData.softPart is its solid's positive integer part id.
 * solids: {part, nodes: number[] (xyz), tets: number[] (four indices),
 * rootNodes: number[], bodyContact: boolean}. Coordinates include every authored rotation and
 * translation, before the body's center subtraction. Tets are positive.
 */
export function buildEars(type,h,surfaceOffset=()=>0) {
  const result={outer:[],inner:[],solids:[]},cfg=PRESETS[type];
  if(!cfg)return result;
  let nextPart=1;
  const offsets = new Map();
  const append=(map,{patch=null,steps=9,segments=8,rootLimit=.24,bodyContact=false,parentPart=null,complianceScale=1}={})=> {
    const part=nextPart++,outer=surface(map);
    outer.userData.softPart=part;
    result.outer.push(outer);
    if(patch) {
      const inner=frontPatch(map,...patch);inner.userData.softPart=part;
      result.inner.push(inner);
    }
    const volume = solid(map,part,steps,segments,rootLimit);
    const roots = volume.rootNodes;
    let x = 0;
    for (const i of roots) x += volume.nodes[i*3];
    x /= Math.max(1, roots.length);
    const dy = parentPart != null ? (offsets.get(parentPart) || 0) : surfaceOffset(x);
    offsets.set(part,dy);
    // Translation only: authored ear/horn size, curvature and rigidity remain intact.
    outer.translate(0,dy,0);
    if (patch) result.inner[result.inner.length-1].translate(0,dy,0);
    for (let i=1;i<volume.nodes.length;i+=3) volume.nodes[i] += dy;
    result.solids.push({...volume,bodyContact,parentPart,complianceScale});
    return part;
  };
  for(const side of [-1,1]) {
    const hanging=type==='codeDog'||type==='codeLopRabbit';
    let map,patch;
    if(hanging) {
      const lop=type==='codeLopRabbit';
      map=placed(hangingEar(side,lop),0,
        side*(lop?1.93:1.76),h*(lop?.69:.81),lop?.32:.54);
      patch=lop?[.22,.86,.54,.35]:[.30,.89,.56,.32];
    } else {
      if(cfg.patch) {
        map=sculptedEar(cfg,side);
        patch=cfg.patch;
      } else if(type==='codeRabbit') {
        map=capsule(.62,.98,t=>.77+.23*Math.sin(Math.min(1,t*1.6)*Math.PI*.5),.58);
        patch=[.24/2.22,1-.24/2.22,.64,.25];
      } else if(cfg.shape==='round') {
        map=ellipsoid(cfg.r,cfg.thick);patch=[.19,.81,.72,.25];
      } else if(cfg.shape==='point') {
        map=pointed(cfg.w,cfg.len,cfg.thick);patch=[.14,.81,.67,.20];
      } else {
        map=petal(cfg.len,cfg.w,cfg.thick);patch=[.10,.88,.62,.20];
      }
      // Keep the root embedded by a fixed depth as the body grows taller.
      // On the shortest bodies let the spaniel ears fan out clear of the plate.
      const angle=cfg.shape==='drop' ? Math.max(cfg.angle,-1.38-.21*h) : cfg.angle;
      map=placed(map,angle*side,side*cfg.x,h*cfg.y-(cfg.inset||0),0);
    }
    // Upright point/petal ears (cat, pig, sheep, cow, deer) protrude far enough
    // that without body contact they can swing straight into the jelly.
    const standing = !hanging && cfg.shape !== 'round';
    // Standing ears are firm at the root and fade to soft at the tip. Round
    // ears (bear, panda, mouse, hamster, tiger) keep the plain soft jelly feel.
    const earScale = standing ? decayingStiffness(.30, .72) : 1;
    if (type === 'codeDog') {
      append(map,{patch,steps:11,rootLimit:.36,bodyContact:true,complianceScale:decayingStiffness(.19,.72)});
      continue;
    }
    if (type === 'codeLopRabbit') {
      append(map,{patch,steps:12,rootLimit:.42,bodyContact:true,complianceScale:decayingStiffness(.16,.60)});
      continue;
    }
    append(map,{patch,rootLimit:hanging?.34:cfg.shape==='round'?.34:.24,bodyContact:hanging||standing,complianceScale:earScale});
    if(type==='codeCow')append(placed(cowHorn(side),0,side*1.28,h*.92,.02),{steps:5,segments:6,bodyContact:true,complianceScale:decayingStiffness(.04,.24)});
    if(type==='codeDeer') {
      // 鹿角：一根主枝 + 三根分叉，分叉根部分开落在主枝不同高度，
      // 避免两根分叉的根部挨在一起融成一坨（m49764/m50297 截图里黄框那块）。
      const origin=[side*.87,h*.94,-.08];
      const tube=(points,radius)=>placed(antlerTube(side,points,radius),0,...origin);
      // 鹿角：根部很硬、往尖端平滑变软，像真正的角一样保持形状又带一点弹性。
      const horn={bodyContact:true,complianceScale:decayingStiffness(.035,.20)};
      const stem=append(tube([[0,-.22],[.00,.22],[.16,.66],[.34,1.10],[.30,1.50]],.20),{steps:10,segments:8,rootLimit:.28,...horn});
      // 下外侧长枝：从主枝低处往外上走，拉开和上面两根分叉的距离
      append(tube([[.12,.44],[.30,.58],[.60,.80],[.78,1.06]],.135),{steps:7,segments:8,rootLimit:.30,parentPart:stem,...horn});
      // 上外侧分叉：根部高、朝外上方，末端超过主枝
      append(tube([[.30,1.02],[.46,1.16],[.60,1.32],[.64,1.50]],.11),{steps:6,segments:8,rootLimit:.30,parentPart:stem,...horn});
      // 内侧小分叉：短、细、只微微向内，不再绕回主枝形成闭环
      append(tube([[.27,1.24],[.20,1.36],[.14,1.50]],.08),{steps:4,segments:8,rootLimit:.30,parentPart:stem,...horn});
    }
  }
  if(type==='codeSheep')for(let i=0;i<5;i++) {
    const map=placed(ellipsoid(.30+(i%2)*.04,.8),0,(i-2)*.32,h*.98+(.12-Math.abs(i-2)*.035),.02);
    append(map,{steps:4,segments:6,rootLimit:.35});
  }
  return result;
}
