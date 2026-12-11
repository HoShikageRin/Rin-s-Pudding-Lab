import * as THREE from 'three';

// Soft, rounded animal silhouettes. All measurements are in body-local units.
function round(r, thickness) {
  const g = new THREE.SphereGeometry(r, 32, 24);
  g.scale(1, 1, thickness);
  return g;
}
function petal(length, width, thickness, bend = 0) {
  const g = new THREE.SphereGeometry(1, 28, 24), p = g.attributes.position;
  for (let i=0;i<p.count;i++) {
    const t=(p.getY(i)+1)*0.5;
    p.setXYZ(i,p.getX(i)*width*(0.8+0.2*Math.sin(Math.PI*t)),t*length,p.getZ(i)*thickness+bend*Math.sin(Math.PI*t));
  }
  g.computeVertexNormals(); return g;
}
function pointed(width, height, thickness) {
  const s=new THREE.Shape();
  s.moveTo(-width,-height*.3);
  s.quadraticCurveTo(-width*.65,height*.25,-width*.13,height*.65);
  s.quadraticCurveTo(0,height*.8,width*.13,height*.65);
  s.quadraticCurveTo(width*.65,height*.25,width,-height*.3);
  s.quadraticCurveTo(0,-height*.5,-width,-height*.3);
  const g=new THREE.ExtrudeGeometry(s,{depth:thickness,bevelEnabled:true,bevelSegments:5,bevelSize:.1,bevelThickness:.1,curveSegments:20,steps:1});
  g.translate(0,0,-thickness/2);g.computeVertexNormals();return g;
}
// Adapted from the supplied CharacterBuilder natural-lobe and folded-puppy
// formulas; skeleton/atlas concerns remain in the host application's binding.
function hangingEar(side, inner, rabbit) {
  const scale=3.15, angle=-side*(rabbit?2.75:2.12);
  const c=Math.cos(angle),s=Math.sin(angle);
  const geometry=inner?new THREE.PlaneGeometry(1,1,16,32):new THREE.SphereGeometry(1,36,32);
  const p=geometry.attributes.position;
  for(let i=0;i<p.count;i++) {
    let nx,ny,nz,t;
    if(inner) {
      t=.12+(p.getY(i)+.5)*.76;
      ny=2*t-1;
      nx=p.getX(i)*2*Math.sqrt(Math.max(0,1-ny*ny))*.62;
      nz=Math.sqrt(Math.max(0,1-ny*ny-nx*nx));
    } else {nx=p.getX(i);ny=p.getY(i);nz=p.getZ(i);t=(ny+1)*.5;}
    const halfWidth=rabbit?.14*(1-t)+.22*t:.15+.09*Math.sin(t*Math.PI*.85);
    const bend=side*(rabbit?-.06:-.05)*Math.sin(t*Math.PI);
    const x=nx*halfWidth+bend,y=t*(rabbit?.92:.66),z=nz*(rabbit?.11:.10);
    // Keep the attachment embedded while the lower lobe gently opens outward.
    const flare=rabbit?.18*t*t:0;
    const forward=rabbit?.20*Math.sin(t*Math.PI*.5):0;
    p.setXYZ(i,(x*c-y*s)*scale+side*flare,(x*s+y*c)*scale,z*scale+forward+(inner?.012:0));
  }
  geometry.computeVertexNormals();return geometry;
}

function cowHorn(side) {
  const g=new THREE.SphereGeometry(1,32,28),p=g.attributes.position;
  for(let i=0;i<p.count;i++) {
    const t=(p.getY(i)+1)*.5;
    const radius=.34*(1-.48*t);
    p.setXYZ(i,p.getX(i)*radius+side*.18*t*t,
      .64*t,p.getZ(i)*radius);
  }
  g.computeVertexNormals();return g;
}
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

export function buildEars(type, h) {
  const result={outer:[],inner:[]},cfg=PRESETS[type];
  if(!cfg)return result;
  const make=(inner=false)=> {
    const scale=inner?.62:1;
    if(type==='codeRabbit' && inner) {
      const g=new THREE.PlaneGeometry(1,1,16,32),p=g.attributes.position;
      const radius=.62,stem=.98,total=stem+radius*2;
      for(let i=0;i<p.count;i++) {
        const t=p.getY(i)+.5,y=.24+t*(total-.48);
        const axial=Math.max(radius,Math.min(radius+stem,y));
        const cap=y-axial;
        const section=Math.sqrt(Math.max(0,radius*radius-cap*cap));
        const width=.77+.23*Math.sin(Math.min(1,y/total*1.6)*Math.PI*.5);
        const x=p.getX(i)*2*section*.64*Math.pow(Math.sin(Math.PI*t),.25);
        const z=.58*Math.sqrt(Math.max(0,section*section-(x/width)**2))+.012;
        p.setXYZ(i,x,y,z);
      }
      g.computeVertexNormals();return g;
    }
    if(type==='codeRabbit') {
      const radius=inner?.40:.62, stem=inner?.74:.98;
      const g=new THREE.CapsuleGeometry(radius,stem,10,28);
      const p=g.attributes.position, total=stem+radius*2;
      for(let i=0;i<p.count;i++) {
        const y=p.getY(i)+total/2,t=y/total;
        const width=.77+.23*Math.sin(Math.min(1,t*1.6)*Math.PI*.5);
        p.setXYZ(i,p.getX(i)*width,y,p.getZ(i)*.58+(inner?.08:0));
      }
      g.computeVertexNormals();
      return g;
    }
    if(cfg.shape==='round')return round(cfg.r*scale,inner?.32:cfg.thick);
    if(cfg.shape==='point')return pointed(cfg.w*scale,cfg.len*(inner?.68:1),cfg.thick*(inner?.4:1));
    return petal(cfg.len*(inner?.78:1),cfg.w*scale,cfg.thick*(inner?.5:1));
  };
  for(const side of [-1,1]) {
    for(const inner of [false,true]) {
      const hanging=type==='codeDog'||type==='codeLopRabbit';
      const g=hanging?hangingEar(side,inner,type==='codeLopRabbit'):make(inner);
      if(!hanging) {
        if(inner && type!=='codeRabbit')g.translate(0,cfg.shape==='petal'?cfg.len*.1:0,cfg.shape==='round'?cfg.r*cfg.thick*.68:cfg.thick*.65);
        g.rotateZ(cfg.angle*side);
      }
      g.translate(side*(hanging?(type==='codeLopRabbit'?2.18:1.73):cfg.x),h*(hanging?(type==='codeLopRabbit'?.80:.87):cfg.y),hanging?.62:0);
      result[inner?'inner':'outer'].push(g);
    }
    if(type==='codeCow') {
      const horn=cowHorn(side);
      horn.translate(side*1.28,h*.92,.02);result.outer.push(horn);
    }
    if(type==='codeDeer') {
      const horn=new THREE.CapsuleGeometry(.075,.58,5,12);
      horn.translate(side*.85,h*1.04,-.06);result.outer.push(horn);
      const branch=new THREE.CapsuleGeometry(.06,.24,4,10);
      branch.rotateZ(-side*.65);branch.translate(side*1.00,h*1.08,-.06);result.outer.push(branch);
    }
  }
  if(type==='codeSheep')for(let i=0;i<5;i++) {
    const puff=round(.30+(i%2)*.04,.8);
    puff.translate((i-2)*.32,h*.98+(.12-Math.abs(i-2)*.035),.02);result.outer.push(puff);
  }
  return result;
}
