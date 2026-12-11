/** Private, deterministic incremental 3D Delaunay tetrahedralization.
 * Circumspheres are solved in coordinates relative to a vertex, avoiding the
 * loss of precision caused by subtracting large absolute squared positions.
 */
export function signedTetVolume(p, a, b, c, d) {
  const x=p[b*3]-p[a*3], y=p[b*3+1]-p[a*3+1], z=p[b*3+2]-p[a*3+2];
  const u=p[c*3]-p[a*3], v=p[c*3+1]-p[a*3+1], w=p[c*3+2]-p[a*3+2];
  const i=p[d*3]-p[a*3], j=p[d*3+1]-p[a*3+1], k=p[d*3+2]-p[a*3+2];
  return (x*(v*k-w*j)+y*(w*i-u*k)+z*(u*j-v*i))/6;
}
export function tetrahedralize3D(input) {
  const p=Array.from(input), n=p.length/3;
  let span=0, cx=0,cy=0,cz=0;
  for(let i=0;i<n;i++){cx+=p[i*3]/n;cy+=p[i*3+1]/n;cz+=p[i*3+2]/n;}
  for(let i=0;i<n;i++)span=Math.max(span,Math.hypot(p[i*3]-cx,p[i*3+1]-cy,p[i*3+2]-cz));
  const s=span*64;
  p.push(cx-s,cy-s,cz-s,cx+s,cy+s,cz-s,cx+s,cy-s,cz+s,cx-s,cy+s,cz+s);
  const make=(a,b,c,d)=>{
    let volume=signedTetVolume(p,a,b,c,d);
    if(Math.abs(volume)<span**3*1e-14)return null;
    if(volume<0){const q=b;b=c;c=q;volume=-volume;}
    const ax=p[a*3],ay=p[a*3+1],az=p[a*3+2];
    const x=p[b*3]-ax,y=p[b*3+1]-ay,z=p[b*3+2]-az;
    const u=p[c*3]-ax,v=p[c*3+1]-ay,w=p[c*3+2]-az;
    const i=p[d*3]-ax,j=p[d*3+1]-ay,k=p[d*3+2]-az;
    const q=(x*x+y*y+z*z)/2,r=(u*u+v*v+w*w)/2,t=(i*i+j*j+k*k)/2;
    const det=volume*6;
    const dx=(q*(v*k-w*j)+r*(z*j-y*k)+t*(y*w-z*v))/det;
    const dy=(q*(w*i-u*k)+r*(x*k-z*i)+t*(z*u-x*w))/det;
    const dz=(q*(u*j-v*i)+r*(y*i-x*j)+t*(x*v-y*u))/det;
    return {ids:[a,b,c,d],x:ax+dx,y:ay+dy,z:az+dz,r2:dx*dx+dy*dy+dz*dz};
  };
  let cells=[make(n,n+1,n+2,n+3)];
  // Insertion order is decorrelated from surface/interior ordering.
  const order=Array.from({length:n},(_,i)=>i);
  let seed=0x9e3779b9;
  const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
  for(let i=n-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
  for(const id of order){
    const faces=new Map(),keep=[];
    for(const cell of cells){
      const dx=p[id*3]-cell.x,dy=p[id*3+1]-cell.y,dz=p[id*3+2]-cell.z;
      if(dx*dx+dy*dy+dz*dz>cell.r2+Math.max(span*span,cell.r2)*2e-14){keep.push(cell);continue;}
      const [a,b,c,d]=cell.ids;
      for(const face of [[a,c,b],[a,b,d],[a,d,c],[b,c,d]]){
        const key=face.slice().sort((x,y)=>x-y).join(',');
        if(faces.has(key))faces.delete(key);else faces.set(key,face);
      }
    }
    if(!faces.size)throw new Error('Delaunay insertion has no containing cavity');
    for(const face of faces.values()){const cell=make(...face,id);if(cell)keep.push(cell);}
    cells=keep;
  }
  return cells.filter(c=>c.ids.every(i=>i<n)).map(c=>c.ids);
}
