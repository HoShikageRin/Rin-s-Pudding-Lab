// AssemblyScript. All pointers refer to aligned arrays owned by softbody.wasm.js.
// Preserve JS operation order: later constraints use the preceding corrections.
@inline function value(p: usize, i: usize): f64 { return load<f64>(p + i*8); }
@inline function shift(p: usize, x: f64, y: f64, z: f64, scale: f64): void {
  store<f64>(p, load<f64>(p)+x*scale);
  store<f64>(p+8, load<f64>(p+8)+y*scale);
  store<f64>(p+16, load<f64>(p+16)+z*scale);
}
@inline function norm(x: f64,y: f64,z: f64): f64 { return x*x+y*y+z*z; }

export function volume(x: usize, massInv: usize, ids: usize, skip: usize, rest: usize,
  factor: usize, lambda: usize, compression: usize, count: usize, bulk: f64, resistance: f64): void {
  for (let i: usize=0; i<count; ++i) {
    if (load<u8>(skip+i)) continue;
    const row=ids+16*i;
    const a=load<u32>(row), b=load<u32>(row+4), c=load<u32>(row+8), d=load<u32>(row+12);
    const p=x+24*a, q=x+24*b, r=x+24*c, s=x+24*d;
    const ox=load<f64>(p), oy=load<f64>(p+8), oz=load<f64>(p+16);
    const ax=load<f64>(q)-ox, ay=load<f64>(q+8)-oy, az=load<f64>(q+16)-oz;
    const bx=load<f64>(r)-ox, by=load<f64>(r+8)-oy, bz=load<f64>(r+16)-oz;
    const cx=load<f64>(s)-ox, cy=load<f64>(s+8)-oy, cz=load<f64>(s+16)-oz;
    const nx=by*cz-bz*cy, ny=bz*cx-bx*cz, nz=bx*cy-by*cx;
    const error=(nx*ax+ny*ay+nz*az)/6-value(rest,i), old=value(compression,i);
    if (error==0 && old==0) continue;
    const ux=nx/6, uy=ny/6, uz=nz/6;
    const vx=(cy*az-cz*ay)/6, vy=(cz*ax-cx*az)/6, vz=(cx*ay-cy*ax)/6;
    const wx=(ay*bz-az*by)/6, wy=(az*bx-ax*bz)/6, wz=(ax*by-ay*bx)/6;
    const tx=-(ux+vx+wx), ty=-(uy+vy+wy), tz=-(uz+vz+wz);
    const ma=value(massInv,a), mb=value(massInv,b), mc=value(massInv,c), md=value(massInv,d);
    const weight=norm(tx,ty,tz)*ma+norm(ux,uy,uz)*mb+norm(vx,vy,vz)*mc+norm(wx,wy,wz)*md;
    if (weight<1e-12) continue;
    let delta: f64=0;
    if (error!=0) {
      const alpha=bulk*value(factor,i), prior=value(lambda,i);
      delta=(-error-alpha*prior)/(weight+alpha);
      store<f64>(lambda+8*i,prior+delta);
    }
    if (error<0 || old!=0) {
      const alpha=resistance*value(factor,i);
      const next=max<f64>(0,old+(-error-alpha*old)/(weight+alpha));
      delta+=next-old;
      store<f64>(compression+8*i,next);
    }
    if (delta==0) continue;
    shift(p,tx,ty,tz,ma*delta); shift(q,ux,uy,uz,mb*delta);
    shift(r,vx,vy,vz,mc*delta); shift(s,wx,wy,wz,md*delta);
  }
}

export function distance(x: usize, massInv: usize, ids: usize, rest: usize, weights: usize,
  compliance: usize, lambda: usize, thick: usize, count: usize): void {
  for (let i: usize=0; i<count; ++i) {
    const a=load<u32>(ids+i*8), b=load<u32>(ids+i*8+4);
    const p=x+24*a, q=x+24*b;
    const dx=load<f64>(q)-load<f64>(p), dy=load<f64>(q+8)-load<f64>(p+8), dz=load<f64>(q+16)-load<f64>(p+16);
    const len=sqrt<f64>(norm(dx,dy,dz)), weight=value(weights,i);
    if (len<1e-12 || weight<1e-12) continue;
    const alpha=value(compliance,i)/(thick ? 1+18*<f64>load<f32>(thick+4*i) : 1);
    const prior=value(lambda,i), delta=(-(len-value(rest,i))-alpha*prior)/(weight+alpha);
    store<f64>(lambda+i*8,prior+delta);
    const nx=dx/len, ny=dy/len, nz=dz/len;
    shift(p,nx,ny,nz,-(value(massInv,a)*delta));
    shift(q,nx,ny,nz,value(massInv,b)*delta);
  }
}
