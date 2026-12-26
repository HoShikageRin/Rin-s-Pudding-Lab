/** Genuine volumetric 3D Delaunay mode. Independent of the layered grid.
 * Surface points follow profile arc length; interior points use deterministic
 * Poisson rejection. Bottom-disc points are a uniform triangular lattice.
 * Connectivity is exclusively the 3D empty-circumsphere triangulation.
 */
import { tetrahedralize3D, signedTetVolume } from './jelly.delaunay.mesh.js';

export function buildJellyDelaunay(o) {
  // Near-cospherical rings can produce an ambiguous cavity after Float32
  // rounding. Resample with a deterministic phase, never accept a broken skin.
  for (let attempt=0; ; attempt++) {
    try { return buildSample(o, attempt * 0.173); }
    catch (err) {
      if (attempt >= 3 || !/^(Nonmanifold Delaunay|Delaunay boundary is not|Nonpositive Delaunay)/.test(err.message)) throw err;
    }
  }
}

function buildSample(o, phase) {
  const H=o.height,bottom=o.bottom??0,top=bottom+H;
  const radiusAt=y=>Math.max(0,o.radiusAt(Math.max(bottom,Math.min(top,y))));
  let R=0,integral=0;
  const profile=[];
  for(let i=0;i<=256;i++){
    const y=bottom+H*i/256,r=radiusAt(y);R=Math.max(R,r);
    profile.push([y,r]);if(i)integral+=(r*r+profile[i-1][1]**2)*Math.PI*H/512;
  }
  if(!(R>0&&H>0))throw new Error('Delaunay requires a finite positive body profile');
  const target=Math.max(240,Math.min(3200,o.nodeTarget??800));
  // Boundary consumes a larger fraction than a periodic volume packing.
  const spacing=Math.cbrt(integral/target)*1.27;
  const points=[],surfaceFlags=[];
  const add=(x,y,z,surface)=>{points.push(x,y,z);surfaceFlags.push(surface);};
  let seed=0x6d2b79f5;
  const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
  const rb=radiusAt(bottom),rimCount=Math.max(12,Math.round(2*Math.PI*rb/spacing));
  // Independent rows on a single bottom plane, never a center-to-rim fan.
  const h=spacing*Math.sqrt(3)/2;
  for(let row=-Math.ceil(rb/h);row<=Math.ceil(rb/h);row++){
    const z=row*h;
    for(let col=-Math.ceil(rb/spacing);col<=Math.ceil(rb/spacing);col++){
      const x=(col+(row&1)*.5)*spacing;
      if(Math.hypot(x,z)<rb-spacing*.42)add(x,bottom,z,true);
    }
  }
  for(let i=0;i<rimCount;i++){const a=2*Math.PI*i/rimCount;add(rb*Math.cos(a),bottom,rb*Math.sin(a),true);}
  let arc=0;const arcs=[0];
  for(let i=1;i<profile.length;i++){arc+=Math.hypot(profile[i][0]-profile[i-1][0],profile[i][1]-profile[i-1][1]);arcs.push(arc);}
  const rings=Math.max(3,Math.round(arc/(spacing*.88)));
  for(let ring=1;ring<=rings;ring++){
    const wanted=arc*ring/rings;let j=1;while(j<arcs.length-1 && arcs[j]<wanted)j++;
    const t=(wanted-arcs[j-1])/(arcs[j]-arcs[j-1]);
    const y=profile[j-1][0]+(profile[j][0]-profile[j-1][0])*t,r=radiusAt(y);
    if(r<spacing*.25){if(ring===rings)add(0,top,0,true);continue;}
    const count=Math.max(6,Math.round(2*Math.PI*r/spacing));
    for(let i=0;i<count;i++){
      const a=2*Math.PI*((i + phase * ring + (ring % 2) * .5 + .035*Math.sin(i*2.399+ring*1.618))/count);
      const yy = ring === rings ? y : Math.max(bottom,Math.min(top,y + spacing*.025*Math.sin(i*1.71+ring*2.13)));
      const rr = radiusAt(yy);
      add(rr*Math.cos(a),yy,rr*Math.sin(a),true);
    }
    if(ring===rings){
      // Fit an integer number of rows from the existing rim to one centre.
      // An offset rectangular lattice plus an extra centre made near-duplicates.
      const rows = Math.max(1, Math.round(r / h));
      for (let row = 1; row < rows; row++) {
        const radius = r * row / rows;
        const n = Math.max(6, Math.round(count * row / rows));
        for (let i = 0; i < n; i++) {
          const a = 2 * Math.PI * (i + phase * ring + ((ring + rows - row) % 2) * .5) / n;
          add(radius * Math.cos(a), top, radius * Math.sin(a), true);
        }
      }
      add(0,top,0,true);
    }
  }
  const surfaceCount=points.length/3;
  // A spatial hash gives deterministic isotropic minimum-distance sampling,
  // with no repeated horizontal layers or prism topology.
  const cell=spacing*.72,hash=new Map();
  const key=(x,y,z)=>`${x},${y},${z}`;
  const register=id=>{const a=Math.floor(points[id*3]/cell),b=Math.floor((points[id*3+1]-bottom)/cell),c=Math.floor(points[id*3+2]/cell),k=key(a,b,c);if(!hash.has(k))hash.set(k,[]);hash.get(k).push(id);};
  for(let i=0;i<surfaceCount;i++)register(i);
  const minDist=spacing*.79;
  for(let attempt=0;attempt<target*220&&points.length/3<target;attempt++){
    const x=(random()*2-1)*R,y=bottom+random()*H,z=(random()*2-1)*R;
    if(y<bottom+minDist*.65||y>top-minDist*.65||Math.hypot(x,z)>radiusAt(y)-minDist*.62)continue;
    const a=Math.floor(x/cell),b=Math.floor((y-bottom)/cell),c=Math.floor(z/cell);let close=false;
    for(let i=-2;i<=2&&!close;i++)for(let j=-2;j<=2&&!close;j++)for(let k=-2;k<=2&&!close;k++){
      const bucket=hash.get(key(a+i,b+j,c+k));if(!bucket)continue;
      for(const id of bucket)if(Math.hypot(x-points[id*3],y-points[id*3+1],z-points[id*3+2])<minDist){close=true;break;}
    }
    if(!close){add(x,y,z,false);register(points.length/3-1);}
  }
  // Use the public Float32 positions for both topology and rest lengths/volumes.
  const source=Array.from(Float32Array.from(points));
  const inside=(x,y,z)=>y>=bottom-1e-6*H&&y<=top+1e-6*H&&Math.hypot(x,z)<=radiusAt(y)+R*2e-6;
  const broadCap = radiusAt(top) > R * .45;
  let rejected=0;
  let cells=tetrahedralize3D(source).filter(ids=>{
    // A nearly straight mould wall has tiny hull slivers joining distant
    // rings. Strip only exterior skin cells, never the supporting core.
    if (broadCap && ids.every(i => i < surfaceCount)) {
      const ys = ids.map(i => source[i * 3 + 1]);
      if (Math.max(...ys) - Math.min(...ys) > spacing * 1.35) {
        rejected++;
        return false;
      }
    }
    // Sample the entire convex cell, not only its centroid. This excludes
    // chords crossing a concave profile while retaining closed tet boundaries.
    for(let a=0;a<4;a++)for(let b=a+1;b<4;b++)for(const f of [.25,.5,.75]){
      const u=ids[a]*3,v=ids[b]*3;
      if(!inside(source[u]*(1-f)+source[v]*f,source[u+1]*(1-f)+source[v+1]*f,source[u+2]*(1-f)+source[v+2]*f)){rejected++;return false;}
    }
    return true;
  });
  // Cutting a concave domain out of a Delaunay complex can leave two solids
  // touching only along an edge. Keep one face-connected fan at every edge;
  // such zero-thickness contacts are not a physical solid boundary.
  let pruned=0;
  for(let pass=0;rejected>0&&pass<12;pass++){
    const edgeCells=new Map();
    cells.forEach((ids,t)=>{for(let a=0;a<4;a++)for(let b=a+1;b<4;b++){
      const key=[ids[a],ids[b]].sort((a,b)=>a-b).join(',');
      if(!edgeCells.has(key))edgeCells.set(key,[]);edgeCells.get(key).push(t);
    }});
    const remove=new Set();
    for(const list of edgeCells.values()){
      if(list.length<2)continue;
      const left=new Set(list),components=[];
      while(left.size){const seed=left.values().next().value,component=[seed],stack=[seed];left.delete(seed);
        while(stack.length){const t=stack.pop();for(const other of left){if(cells[t].filter(i=>cells[other].includes(i)).length===3){left.delete(other);component.push(other);stack.push(other);}}}
        components.push(component);
      }
      if(components.length>1){components.sort((a,b)=>b.length-a.length);for(const component of components.slice(1))component.forEach(t=>remove.add(t));}
    }
    if(!remove.size)break;pruned+=remove.size;cells=cells.filter((_,i)=>!remove.has(i));
  }
  const used=new Set(cells.flat()),map=new Map(),pos=[];
  for(let i=0;i<source.length/3;i++)if(used.has(i)){map.set(i,pos.length/3);pos.push(...source.slice(i*3,i*3+3));}
  const tets=[],restVol=[],faceMap=new Map();
  for(const cellIds of cells){
    const ids=cellIds.map(i=>map.get(i));const [a,b,c,d]=ids;
    const volume=signedTetVolume(pos,a,b,c,d);
    if(!(volume>0))throw new Error('Nonpositive Delaunay tetrahedron');
    tets.push(...ids);restVol.push(volume);
    for(const face of [[a,c,b],[a,b,d],[a,d,c],[b,c,d]]){
      const k=face.slice().sort((a,b)=>a-b).join(',');const old=faceMap.get(k);
      if(old)old.count++;else faceMap.set(k,{face,count:1});
    }
  }
  const indices=[],surfaceSet=new Set();let bottomTriCount=0,capTriCount=0;
  const bottomNodes=new Set(),capNodes=new Set();
  for(const {face,count} of faceMap.values()){
    if(count>2)throw new Error('Nonmanifold Delaunay tetrahedron face');
    if(count!==1)continue;indices.push(...face);for(const id of face)surfaceSet.add(id);
    if(face.every(i=>Math.abs(pos[i*3+1]-bottom)<H*1e-6)){bottomTriCount++;face.forEach(i=>bottomNodes.add(i));}
    if(face.every(i=>pos[i*3+1]>bottom+H*.8)){capTriCount++;face.forEach(i=>capNodes.add(i));}
  }
  const nodeCount=pos.length/3,edges=[],restLen=[],skinEdges=[],seen=new Set(),skinSeen=new Map(),nodeVol=new Float64Array(nodeCount);
  const edge=(a,b,skin=false)=>{
    const lo=Math.min(a,b),hi=Math.max(a,b),k=lo*nodeCount+hi;
    if(skin){const count=skinSeen.get(k)??0;skinSeen.set(k,count+1);if(!count)skinEdges.push(lo,hi);return;}
    if(seen.has(k))return;seen.add(k);edges.push(lo,hi);restLen.push(Math.hypot(pos[a*3]-pos[b*3],pos[a*3+1]-pos[b*3+1],pos[a*3+2]-pos[b*3+2]));
  };
  for(let t=0;t<tets.length;t+=4)for(let a=0;a<4;a++){nodeVol[tets[t+a]]+=restVol[t/4]/4;for(let b=a+1;b<4;b++)edge(tets[t+a],tets[t+b]);}
  for(let i=0;i<indices.length;i+=3){edge(indices[i],indices[i+1],true);edge(indices[i+1],indices[i+2],true);edge(indices[i+2],indices[i],true);}
  if(Array.from(skinSeen.values()).some(n=>n!==2))throw new Error(`Delaunay boundary is not a closed two-manifold (${Array.from(skinSeen.values()).filter(n=>n!==2).length} edges, ${rejected} exterior cells)`);
  const ref=nodeVol.reduce((a,b)=>a+b,0)/nodeCount;
  const invMass=Float64Array.from(nodeVol,v=>ref/v),nodeDepth=new Float64Array(nodeCount),uvs=new Float32Array(nodeCount*2);
  for(let i=0;i<nodeCount;i++){
    const y=pos[i*3+1],r=Math.hypot(pos[i*3],pos[i*3+2]);
    nodeDepth[i]=surfaceSet.has(i)?0:Math.max(0,Math.min(1,Math.min(y-bottom,top-y,radiusAt(y)-r)/(Math.min(R,H*.5))));
    uvs[i*2]=.5+Math.atan2(pos[i*3+2],pos[i*3])/(2*Math.PI);uvs[i*2+1]=(y-bottom)/H;
  }
  return {positions:Float32Array.from(pos),_pos:pos,indices:Uint32Array.from(indices),uvs,nodeCount,surfaceNodeCount:surfaceSet.size,surfaceIndices:Array.from(surfaceSet),
    rows:0,cols:0,radial:0,Rbot:rb,Rcap:radiusAt(bottom+H*.82),capTriCount,capNodeCount:capNodes.size,bottomTriCount,bottomNodeCount:bottomNodes.size,
    tets:Int32Array.from(tets),tetCount:restVol.length,restVol:Float64Array.from(restVol),edges:Int32Array.from(edges),edgeCount:restLen.length,restLen:Float64Array.from(restLen),
    skinEdges:Int32Array.from(skinEdges),skinEdgeCount:skinEdges.length/2,invMass,totalMass:1,nodeDepth,dropped:source.length/3-nodeCount,anchoredFree:new Int32Array(0),
    delaunay:{algorithm:'bowyer-watson-3d',seed:0x6d2b79f5,rejectedExterior:rejected,prunedNonmanifold:pruned,spacing}};
}
