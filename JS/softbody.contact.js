/** A finite surface-pressure impulse. Only velocities receive external work;
 * all displacement and propagation belongs to the material solver. */
export function createContactPulse(solver, surface, point, normal, options = {}) {
  const { x, invMass, nodeCount } = solver;
  const area = new Float64Array(nodeCount), normals = new Float64Array(nodeCount * 3);
  for (let t = 0; t < surface.length; t += 3) {
    const a = surface[t], b = surface[t + 1], c = surface[t + 2];
    const ax = x[b*3]-x[a*3], ay = x[b*3+1]-x[a*3+1], az = x[b*3+2]-x[a*3+2];
    const bx = x[c*3]-x[a*3], by = x[c*3+1]-x[a*3+1], bz = x[c*3+2]-x[a*3+2];
    const nx = ay*bz-az*by, ny = az*bx-ax*bz, nz = ax*by-ay*bx;
    const share = Math.hypot(nx, ny, nz) / 6;
    for (const i of [a,b,c]) {
      area[i] += share;
      normals[i*3] += nx; normals[i*3+1] += ny; normals[i*3+2] += nz;
    }
  }
  let nearest = -1, distance = Infinity;
  for (let i = 0; i < nodeCount; i++) if (area[i] > 0 && invMass[i] > 0) {
    const d = Math.hypot(x[i*3]-point.x, x[i*3+1]-point.y, x[i*3+2]-point.z);
    if (d < distance) { nearest = i; distance = d; }
  }
  if (nearest < 0) return null;
  let nx = normal?.x, ny = normal?.y, nz = normal?.z;
  let length = Math.hypot(nx, ny, nz);
  if (!(length > 1e-9)) {
    nx = normals[nearest*3]; ny = normals[nearest*3+1]; nz = normals[nearest*3+2];
    length = Math.hypot(nx, ny, nz);
  }
  if (!(length > 1e-9)) return null;
  nx /= length; ny /= length; nz /= length;
  const radius = Math.max(0.05, options.radius ?? 0.85);
  const band = Math.max(radius * 0.65, distance * 1.1);
  const ids = [], weights = [];
  let weightedArea = 0, weightedMass = 0;
  for (let i = 0; i < nodeCount; i++) if (area[i] > 0 && invMass[i] > 0) {
    const dx=x[i*3]-point.x, dy=x[i*3+1]-point.y, dz=x[i*3+2]-point.z;
    const depth=dx*nx+dy*ny+dz*nz;
    const tangent2=Math.max(0,dx*dx+dy*dy+dz*dz-depth*depth);
    const nLength=Math.hypot(normals[i*3],normals[i*3+1],normals[i*3+2]);
    const facing=nLength>1e-9 ? Math.max(0,(normals[i*3]*nx+normals[i*3+1]*ny+normals[i*3+2]*nz)/nLength) : 0;
    if (tangent2 >= radius*radius || Math.abs(depth) >= band || facing <= 0) continue;
    const kernel=(1-tangent2/(radius*radius))**2 * (1-(depth/band)**2)**2 * facing;
    ids.push(i); weights.push(area[i]*kernel);
    weightedArea += area[i]*kernel;
    weightedMass += kernel/invMass[i];
  }
  // A patch smaller than one mesh cell still contacts its nearest surface node.
  if (!ids.length) {
    ids.push(nearest); weights.push(area[nearest]);
    weightedArea=area[nearest]; weightedMass=1/invMass[nearest];
  }
  // Pressure integrated over time, calibrated by the patch's supported mass.
  // Equal pressure acts on nodal dual areas; acceleration uses inverse mass.
  const pressure=(options.strength ?? 6.5)*(weightedMass/(solver.massScale ?? 1))/weightedArea;
  const sign=options.dirSign ?? 1;
  const dv=weights.map((weight,j)=>pressure*weight*invMass[ids[j]]*sign);
  return { ids, dv, normal:[nx,ny,nz], elapsed:0,
    duration:Math.max(0.008, Math.min(0.12, options.duration ?? 0.025)), radius };
}

export function advanceContactPulse(solver, pulse, dt) {
  if (!(dt > 0)) return false;
  const a=Math.min(1,pulse.elapsed/pulse.duration);
  pulse.elapsed=Math.min(pulse.duration,pulse.elapsed+dt);
  const b=pulse.elapsed/pulse.duration;
  // Integrated positive, compact pressure envelope: zero force at both ends.
  const fraction=b*b*(3-2*b)-a*a*(3-2*a);
  const [nx,ny,nz]=pulse.normal;
  for(let j=0;j<pulse.ids.length;j++) {
    const o=pulse.ids[j]*3, dv=pulse.dv[j]*fraction;
    solver.v[o]-=nx*dv; solver.v[o+1]-=ny*dv; solver.v[o+2]-=nz*dv;
  }
  return pulse.elapsed < pulse.duration;
}
