// cannon-es 0.20.0 (Cannon.js ES module). Use its sequential impulse solver
// directly: a World would also run broadphase between thousands of internal nodes.
import { GSSolver, Equation } from './vendor/cannon-es.js';

// Packed translational equations implement Cannon's solver interface. Each row
// has two (distance/bend) or four (tetrahedral pressure) nonzero Jacobian blocks.
// No angular DOFs. The shared mesh owns positions, velocities and inverse masses.
class MeshRow {
  constructor(mesh, ids, index, count) {
    this.mesh = mesh;
    this.ids = ids;
    this.start = index * count;
    this.count = count;
    this.g = new Float64Array(3 * count);
    this.minForce = -Infinity;
    this.maxForce = Infinity;
    this.multiplier = this.eps = this.rhs = this.diagonal = 0;
  }
  prepare(error, alpha, spook) {
    const { invMass, v } = this.mesh;
    let w = 0, rate = 0;
    for (let j=0; j<this.count; j++) {
      const i=this.ids[this.start+j], k=3*i;
      const a=this.g[3*j], b=this.g[3*j+1], c=this.g[3*j+2];
      w += invMass[i]*(a*a+b*b+c*c);
      rate += a*v[k]+b*v[k+1]+c*v[k+2];
    }
    // alpha already includes 1/h², layer, mass calibration and water content.
    this.eps = alpha * spook.scale;
    this.diagonal = w + this.eps;
    this.rhs = -spook.a*error - spook.b*rate;
    return w > 1e-12;
  }
  computeB() { return this.rhs; }
  computeC() { return this.diagonal; }
  computeGWlambda() {
    const dv=this.mesh.dv;
    let sum=0;
    for (let j=0; j<this.count; j++) {
      const k=3*this.ids[this.start+j];
      sum+=this.g[3*j]*dv[k]+this.g[3*j+1]*dv[k+1]+this.g[3*j+2]*dv[k+2];
    }
    return sum;
  }
  addToWlambda(impulse) {
    const {dv,invMass}=this.mesh;
    for (let j=0; j<this.count; j++) {
      const i=this.ids[this.start+j], k=3*i, s=invMass[i]*impulse;
      dv[k]+=this.g[3*j]*s; dv[k+1]+=this.g[3*j+1]*s; dv[k+2]+=this.g[3*j+2]*s;
    }
  }
}

export function createCannonSolver(mesh) {
  const {prev,x,edges,tets,restLen,restVol,sliverTet,tetFactor,tetGradients,edgeAlpha}=mesh;
  mesh.dv=new Float64Array(x.length);
  const links=Array.from(restLen,(_,i)=>new MeshRow(mesh,edges,i,2));
  const bulk=Array.from(restVol,(_,i)=>new MeshRow(mesh,tets,i,4));
  const solver=new GSSolver();
  // The packed dv array takes the place of Body.vlambda and its final scatter.
  const system={bodies:[]};
  const spook=new Equation(null,null);
  return function solve(dt,iterations,alphaV,alphaCompression,thickening,damping) {
    mesh.dv.fill(0);
    const rows=solver.equations;
    rows.length=0;
    // Keep the two-pass material response near XPBD while letting soft presets settle.
    const relaxation=.76 + .24*damping;
    spook.setSpookParams(1,relaxation,dt);
    spook.scale=spook.eps*dt*dt;
    for(let t=0;t<bulk.length;t++) {
      if(sliverTet[t]) continue;
      const row=bulk[t], k=t*4;
      const error=tetGradients(tets[k],tets[k+1],tets[k+2],tets[k+3],row.g,prev)-restVol[t];
      const compliance=error<0 ? alphaCompression : alphaV;
      if(row.prepare(error,compliance*tetFactor[t],spook)) rows.push(row);
    }
    for(let e=0;e<links.length;e++) {
      const row=links[e], a=3*edges[e*2], b=3*edges[e*2+1];
      const dx=prev[b]-prev[a],dy=prev[b+1]-prev[a+1],dz=prev[b+2]-prev[a+2];
      const len=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if(len<1e-12) continue;
      const g=row.g;
      g[0]=-dx/len; g[1]=-dy/len; g[2]=-dz/len;
      g[3]=-g[0]; g[4]=-g[1]; g[5]=-g[2];
      const alpha=thickening ? edgeAlpha[e]/(1+18*thickening[e]) : edgeAlpha[e];
      if(row.prepare(len-restLen[e],alpha,spook)) rows.push(row);
    }
    solver.iterations=iterations;
    solver.solve(dt,system);
    // The common predictor already integrated gravity. Apply only the velocity
    // change; contacts and grabs follow, then the core reconstructs v once.
    for(let k=0;k<x.length;k++) x[k]+=mesh.dv[k]*dt;
  };
}
