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
function capsule(radius,stem,widthScale=()=>1,depthScale=1,base=0) {
  const total=stem+2*radius;
  return (t,u,v) => {
    const y=t*total;
    const axial=Math.max(radius,Math.min(radius+stem,y));
    const r=Math.sqrt(Math.max(0,radius*radius-(y-axial)**2));
    return [r*u*widthScale(t),y+base,r*v*depthScale];
  };
}

// Right half of the former quadratic outline, ordered bottom to top. Adding
// the old .1 bevel width at the rim keeps the cat/fox/pig silhouette familiar.
const POINT_CURVES = [
  [[0,-.40],[.5,-.40],[1,-.30]],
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
  const scale=3.15,angle=-side*(rabbit?2.75:2.12);
  const c=Math.cos(angle),s=Math.sin(angle);
  return (t,u,v) => {
    const r=sectionRadius(t);
    const halfWidth=rabbit?.14*(1-t)+.22*t:.15+.09*Math.sin(t*Math.PI*.85);
    const x=r*u*halfWidth+side*(rabbit?-.06:-.05)*Math.sin(t*Math.PI);
    const y=t*(rabbit?.92:.66),z=r*v*(rabbit?.11:.10);
    // Keep the attached root in place, then turn the wide free lobe past
    // the body's shoulder. The old centerline left half the lobe inside it.
    const q=Math.max(0,Math.min(1,(t-.08)/.16));
    const clearance=.72*q*q*(3-2*q);
    return [(x*c-y*s)*scale+side*((rabbit?.18*t*t:0)+clearance),
      (x*s+y*c)*scale,z*scale+(rabbit?.20*Math.sin(t*Math.PI*.5):0)];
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
  const nodes=[],tets=[],rootNodes=[];
  const add=(t,u,v)=> {
    const index=nodes.length/3;nodes.push(...map(t,u,v));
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
  return {part,nodes,tets,rootNodes};
}

/**
 * Return the existing outer/inner BufferGeometry arrays plus coarse solids.
 * Each geometry's userData.softPart is its solid's positive integer part id.
 * solids: {part, nodes: number[] (xyz), tets: number[] (four indices),
 * rootNodes: number[], bodyContact: boolean}. Coordinates include every authored rotation and
 * translation, before the body's center subtraction. Tets are positive.
 */
export function buildEars(type,h) {
  const result={outer:[],inner:[],solids:[]},cfg=PRESETS[type];
  if(!cfg)return result;
  let nextPart=1;
  const append=(map,{patch=null,steps=9,segments=8,rootLimit=.24,bodyContact=false}={})=> {
    const part=nextPart++,outer=surface(map);
    outer.userData.softPart=part;
    result.outer.push(outer);
    if(patch) {
      const inner=frontPatch(map,...patch);inner.userData.softPart=part;
      result.inner.push(inner);
    }
    result.solids.push({...solid(map,part,steps,segments,rootLimit),bodyContact});
  };
  for(const side of [-1,1]) {
    const hanging=type==='codeDog'||type==='codeLopRabbit';
    let map,patch;
    if(hanging) {
      map=placed(hangingEar(side,type==='codeLopRabbit'),0,
        side*(type==='codeLopRabbit'?2.18:1.73),h*(type==='codeLopRabbit'?.80:.87),.62);
      patch=[.12,.88,.62,0];
    } else {
      if(type==='codeRabbit') {
        map=capsule(.62,.98,t=>.77+.23*Math.sin(Math.min(1,t*1.6)*Math.PI*.5),.58);
        patch=[.24/2.22,1-.24/2.22,.64,.25];
      } else if(cfg.shape==='round') {
        map=ellipsoid(cfg.r,cfg.thick);patch=[.19,.81,.72,.25];
      } else if(cfg.shape==='point') {
        map=pointed(cfg.w,cfg.len,cfg.thick);patch=[.14,.81,.67,.20];
      } else {
        map=petal(cfg.len,cfg.w,cfg.thick);patch=[.10,.88,.62,.20];
      }
      map=placed(map,cfg.angle*side,side*cfg.x,h*cfg.y,0);
    }
    append(map,{patch,rootLimit:cfg.shape==='round'?.34:.24,bodyContact:hanging});
    if(type==='codeCow')append(placed(cowHorn(side),0,side*1.28,h*.92,.02),{steps:5,segments:6});
    if(type==='codeDeer') {
      append(placed(capsule(.075,.58,()=>1,1,-.365),0,side*.85,h*1.04,-.06),{steps:5,segments:6});
      append(placed(capsule(.06,.24,()=>1,1,-.18),-side*.65,side*1.00,h*1.08,-.06),{steps:5,segments:6});
    }
  }
  if(type==='codeSheep')for(let i=0;i<5;i++) {
    const map=placed(ellipsoid(.30+(i%2)*.04,.8),0,(i-2)*.32,h*.98+(.12-Math.abs(i-2)*.035),.02);
    append(map,{steps:4,segments:6,rootLimit:.35});
  }
  return result;
}
