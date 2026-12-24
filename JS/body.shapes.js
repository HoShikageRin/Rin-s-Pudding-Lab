import * as THREE from 'three';

// All profiles are closed, convex solids of revolution. Keeping that contract
// lets the render mesh, printed face and existing radial XPBD mesh agree.
export function jellyProfile(shape, height) {
  const R = 3.2, h = height;
  const profiles = {
    dome: [[0,0],[R,0],[R+.25,.1],[R+.1,.3],[R*.95,h*.4],[R*.75,h*.75],[R*.35,h*.96],[0,h]],
    pudding: [[0,0],[2.85,0],[3.12,.16],[3.08,h*.28],[2.65,h*.76],[2.42,h*.94],[2.1,h],[0,h]],
    capsule: [[0,0],[2.6,0],[3.12,.22],[3.2,h*.35],[3.2,h*.65],[2.98,h*.9],[2.5,h],[0,h]],
    egg: [[0,0],[2.22,0],[2.91,h*.14],[3.16,h*.39],[2.79,h*.69],[1.76,h*.90],[.68,h*.98],[0,h]],
    bun: [[0,0],[2.76,0],[3.24,h*.17],[3.29,h*.43],[2.91,h*.75],[1.87,h*.93],[.68,h*.985],[0,h]],
  };
  const base = ['fluted','flower','flutedFine'].includes(shape) ? 'pudding' : shape;
  const curve = new THREE.CatmullRomCurve3((profiles[base] || profiles.dome).map(([r,y]) => new THREE.Vector3(r,y,0)));
  return curve.getPoints(128).map(v => new THREE.Vector2(Math.max(0,v.x), Math.max(0,Math.min(h,v.y))));
}

export function earSurfaceOffset(shape, height) {
  if (shape === 'dome') return () => 0;
  const oldProfile = jellyProfile('dome',height), nextProfile = jellyProfile(shape,height);
  const topAt = (profile,x) => {
    let top = 0;
    for (let i=1;i<profile.length;i++) {
      const a=profile[i-1], b=profile[i];
      if (a.x>=x) top=Math.max(top,a.y);
      if ((a.x-x)*(b.x-x)<=0 && Math.abs(a.x-b.x)>1e-8) {
        const t=(x-a.x)/(b.x-a.x);
        top=Math.max(top,a.y+(b.y-a.y)*t);
      }
    }
    return top;
  };
  return x => topAt(nextProfile,Math.abs(x))-topAt(oldProfile,Math.abs(x));
}

// Shallow mold ridges are transported by the soft body's existing skin binding.
// The solver uses the smooth envelope: these are surface details, not separate ribs.
export function applyMoldFlutes(geometry, shape, height) {
  const settings = {fluted:[12,.075], flower:[8,.10], flutedFine:[20,.045]};
  const cfg = settings[shape];
  if (!cfg) return;
  const [count, depth] = cfg, p = geometry.attributes.position;
  for (let i=0;i<p.count;i++) {
    const x=p.getX(i), z=p.getZ(i), y=p.getY(i), r=Math.hypot(x,z);
    const a=Math.atan2(x,z);
    // Fade to the top/bottom disc center to retain a watertight molded cap.
    const cap = Math.min(1, r / 2.1);
    const factor=1-depth*(.5+.5*Math.cos(a*count))*cap*cap;
    p.setXYZ(i,x*factor,y,z*factor);
  }
  geometry.computeVertexNormals();
}
