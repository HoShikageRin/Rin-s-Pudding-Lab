// Reconstruct a continuous irradiance field from neighboring light-space rays.
// Each light triangle owns a fixed amount of flux. Its projected area controls
// density; overlapping/folded triangles add, without frame-wide normalization.
const clipA = new Float64Array(20), clipB = new Float64Array(20);

function point(target, res, hx, hz, r, g, b) {
  const ux = (hx - target.minX) / target.width * res - .5;
  const uz = (hz - target.minZ) / target.depth * res - .5;
  const x = Math.floor(ux), z = Math.floor(uz), fx = ux - x, fz = uz - z;
  for (let dz = 0; dz <= 1; dz++) for (let dx = 0; dx <= 1; dx++) {
    const xx = x + dx, zz = z + dz;
    if (xx < 0 || zz < 0 || xx >= res || zz >= res) continue;
    const weight = (dx ? fx : 1 - fx) * (dz ? fz : 1 - fz), i = zz * res + xx;
    target.rgb[0][i] += r * weight; target.rgb[1][i] += g * weight; target.rgb[2][i] += b * weight;
  }
}

// Exact triangle/pixel overlap avoids holes along cell edges and preserves the
// energy of subpixel folds. Reused clipping buffers keep allocation bounded.
function pixelArea(ax, ay, bx, by, cx, cy, x, y) {
  clipA[0] = ax; clipA[1] = ay; clipA[2] = bx; clipA[3] = by; clipA[4] = cx; clipA[5] = cy;
  let src = clipA, dst = clipB, count = 3;
  for (let edge = 0; edge < 4; edge++) {
    const axis = edge < 2 ? 0 : 1, boundary = edge === 0 ? x : edge === 1 ? x + 1 : edge === 2 ? y : y + 1;
    const sign = edge === 0 || edge === 2 ? 1 : -1;
    let next = 0, previous = count - 1;
    for (let i = 0; i < count; i++) {
      const pv = src[previous * 2 + axis], cv = src[i * 2 + axis];
      const pin = (pv - boundary) * sign >= 0, cin = (cv - boundary) * sign >= 0;
      if (pin !== cin) {
        const t = (boundary - pv) / (cv - pv);
        dst[next * 2] = src[previous * 2] + t * (src[i * 2] - src[previous * 2]);
        dst[next * 2 + 1] = src[previous * 2 + 1] + t * (src[i * 2 + 1] - src[previous * 2 + 1]);
        next++;
      }
      if (cin) { dst[next * 2] = src[i * 2]; dst[next * 2 + 1] = src[i * 2 + 1]; next++; }
      previous = i;
    }
    if (next < 3) return 0;
    count = next; const swap = src; src = dst; dst = swap;
  }
  let area = 0;
  for (let i = 0, previous = count - 1; i < count; previous = i++) {
    // Relative coordinates avoid cancellation for tiny clipped triangles.
    area += (src[previous * 2] - x) * (src[i * 2 + 1] - y) - (src[i * 2] - x) * (src[previous * 2 + 1] - y);
  }
  return Math.abs(area) * .5;
}

function triangle(target, res, a, b, c, r, g, blue) {
  const ax = (a.hx - target.minX) / target.width * res, ay = (a.hz - target.minZ) / target.depth * res;
  const bx = (b.hx - target.minX) / target.width * res, by = (b.hz - target.minZ) / target.depth * res;
  const cx = (c.hx - target.minX) / target.width * res, cy = (c.hz - target.minZ) / target.depth * res;
  const area = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * .5;
  if (area < 1e-8) { point(target, res, (a.hx+b.hx+c.hx)/3, (a.hz+b.hz+c.hz)/3, r,g,blue); return; }
  const minX = Math.max(0, Math.floor(Math.min(ax,bx,cx))), maxX = Math.min(res-1, Math.ceil(Math.max(ax,bx,cx))-1);
  const minY = Math.max(0, Math.floor(Math.min(ay,by,cy))), maxY = Math.min(res-1, Math.ceil(Math.max(ay,by,cy))-1);
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const weight = pixelArea(ax,ay,bx,by,cx,cy,x,y) / area;
    if (weight <= 0) continue;
    const i = y*res+x;
    target.rgb[0][i] += r*weight; target.rgb[1][i] += g*weight; target.rgb[2][i] += blue*weight;
  }
}

// Number of incident source triangles. A ray's quadrature weight is degree/3;
// sharing it back across those triangles conserves flux even on the grid edge.
export function rayGridDegree(x, y, columns, rows) {
  let degree = 0;
  if (x < columns-1 && y < rows-1) degree += 2;
  if (x > 0 && y > 0) degree += 2;
  if (x > 0 && y < rows-1) degree++;
  if (x < columns-1 && y > 0) degree++;
  return degree;
}

export function reconstructRayGrid(rays, columns, rows, res, {sourcePitch, maxExitStep = sourcePitch * 4, footprintScale = 1, acceptsFootprint} = {}) {
  const stats = {reconstructionTriangles:0, rejectedFootprints:0, fallbackContributions:0, adaptiveFootprints:0};
  const fallback = new Float64Array(rays.length);
  for (let i=0;i<rays.length;i++) if (rays[i]) rays[i].gridIndex=i;
  const connected = (a,b) => {
    if (!a || !b || a.target !== b.target || a.path !== b.path) return false;
    if ((a.exitX-b.exitX)**2+(a.exitY-b.exitY)**2+(a.exitZ-b.exitZ)**2 > maxExitStep**2) return false;
    if (a.dx*b.dx+a.dy*b.dy+a.dz*b.dz < .85) return false;
    // Near a grazing exit, neighboring rays can jump across a receiver. Do not
    // fill an arbitrarily large triangle between those unrelated footprints.
    const target = a.target;
    const dx = (a.hx-b.hx)/target.width*res, dz = (a.hz-b.hz)/target.depth*res;
    const maxPixels = Math.max(12, 6*res*sourcePitch/Math.min(target.width,target.depth));
    return dx*dx+dz*dz <= maxPixels*maxPixels;
  };
  const deposit = (a,b,c) => {
    if (connected(a,b) && connected(b,c) && connected(c,a)) {
      triangle(a.target,res,a,b,c,a.r/a.degree+b.r/b.degree+c.r/c.degree,
        a.g/a.degree+b.g/b.degree+c.g/c.degree,a.b/a.degree+b.b/b.degree+c.b/c.degree);
      stats.reconstructionTriangles++;
    } else {
      stats.rejectedFootprints++;
      // Collect this ray's flux share; deposit it once as a compact ray bundle.
      // Never interpolate a triangle through a missing ray or another receiver.
      for (const ray of [a,b,c]) if (ray) {
        fallback[ray.gridIndex] += 1/ray.degree;
        stats.fallbackContributions++;
      }
    }
  };
  for (let y=0;y<rows-1;y++) for (let x=0;x<columns-1;x++) {
    const a=y*columns+x,b=a+1,c=a+columns,d=c+1;
    deposit(rays[a],rays[b],rays[d]); deposit(rays[a],rays[d],rays[c]);
  }
  for (let i=0;i<rays.length;i++) {
    const ray=rays[i], share=fallback[i]; if (!ray || !share) continue;
    const target=ray.target, px=target.width/res, pz=target.depth/res;
    const base=Math.max(Math.min(px,pz)*.6,(ray.bundleRadius ?? sourcePitch*.5)*footprintScale);
    let xx=base*base, zz=base*base, xz=0;
    const gx=i%columns, gy=Math.floor(i/columns);
    for (const j of [gx>0?i-1:-1,gx<columns-1?i+1:-1,gy>0?i-columns:-1,gy<rows-1?i+columns:-1]) {
      const other=rays[j]; if (!connected(ray,other)) continue;
      const dx=other.hx-ray.hx,dz=other.hz-ray.hz;
      xx+=dx*dx*.125;zz+=dz*dz*.125;xz+=dx*dz*.125;
    }
    const determinant=xx*zz-xz*xz;
    const rx=Math.sqrt(xx),rz=Math.sqrt(zz);
    const cx=(ray.hx-target.minX)/px-.5,cz=(ray.hz-target.minZ)/pz-.5;
    const minX=Math.floor(cx-rx/px),maxX=Math.ceil(cx+rx/px),minZ=Math.floor(cz-rz/pz),maxZ=Math.ceil(cz+rz/pz);
    let total=0;const pixels=[];
    // Compact elliptical biweight kernel represents one unresolved source cell.
    // Its area derives from ray spacing, not image brightness or distant hits.
    // Normalize before receiver clipping: blocked/outside energy is discarded.
    for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++) {
      let weight=0;
      for(const oz of [-.25,.25])for(const ox of [-.25,.25]) {
        const dx=(x+ox-cx)*px,dz=(z+oz-cz)*pz;
        const q=(zz*dx*dx-2*xz*dx*dz+xx*dz*dz)/determinant;
        if(q<1)weight+=(1-q)*(1-q);
      }
      total+=weight;if(weight && x>=0&&z>=0&&x<res&&z<res) pixels.push(x,z,weight);
    }
    if (!(total>0)) {point(target,res,ray.hx,ray.hz,ray.r*share,ray.g*share,ray.b*share);continue;}
    for(let j=0;j<pixels.length;j+=3) {
      const x=pixels[j],z=pixels[j+1],hx=target.minX+(x+.5)*px,hz=target.minZ+(z+.5)*pz;
      if(acceptsFootprint && !acceptsFootprint(ray,hx,hz))continue;
      const weight=pixels[j+2]/total*share,k=z*res+x;
      target.rgb[0][k]+=ray.r*weight;target.rgb[1][k]+=ray.g*weight;target.rgb[2][k]+=ray.b*weight;
    }
    stats.adaptiveFootprints++;
  }
  return stats;
}
