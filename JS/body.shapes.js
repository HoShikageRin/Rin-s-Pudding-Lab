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
    cupcake: [[0,0],[2.02,0],[2.31,h*.07],[3.18,h*.69],[3.28,h*.81],[3.06,h*.94],[2.45,h],[0,h]],
    raindrop: [[0,0],[2.42,0],[3.12,h*.12],[3.2,h*.27],[2.82,h*.49],[1.76,h*.74],[.61,h*.96],[0,h]],
    pumpkin: [[0,0],[1.94,0],[2.97,h*.12],[3.4,h*.4],[3.32,h*.68],[2.79,h*.9],[1.92,h*.98],[.75,h*.998],[0,h]],
    marshmallow: [[0,0],[2.81,0],[3.29,h*.08],[3.37,h*.22],[3.37,h*.78],[3.29,h*.92],[2.81,h],[0,h]],
    starCandy: [[0,0],[2.64,0],[3.27,h*.12],[3.42,h*.35],[3.26,h*.62],[2.71,h*.85],[1.69,h*.97],[.64,h*.997],[0,h]],
    mochi: [[0,0],[1.62,0],[2.52,h*.15],[3.35,h*.39],[3.44,h*.5],[3.26,h*.63],[2.28,h*.88],[1.37,h*.98],[0,h]],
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
  const settings = {
    fluted:[12,.075], flower:[8,.10], flutedFine:[20,.045],
    cupcake:[16,.055], pumpkin:[6,.105,Math.PI],
    marshmallow:[4,.105], starCandy:[5,.135,Math.PI],
  };
  const cfg = settings[shape];
  if (!cfg) return;
  const [count, depth, phase = 0] = cfg, p = geometry.attributes.position;
  for (let i=0;i<p.count;i++) {
    const x=p.getX(i), z=p.getZ(i), y=p.getY(i), r=Math.hypot(x,z);
    const a=Math.atan2(x,z);
    // Fade to the top/bottom disc center to retain a watertight molded cap.
    const cap = Math.min(1, r / 2.1);
    // Keep the cupcake crown smooth above its pleated wrapper.
    const sleeve = shape === 'cupcake' ? 1 - THREE.MathUtils.smoothstep(y / height, .62, .8) : 1;
    const factor=1-depth*(.5+.5*Math.cos(a*count+phase))*cap*cap*sleeve;
    p.setXYZ(i,x*factor,y,z*factor);
  }
  geometry.computeVertexNormals();
}
