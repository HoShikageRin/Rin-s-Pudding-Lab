import * as THREE from 'three';

// A shallow cornice with an open underside: front, lid and end caps only.
// All positions share the curtain group's room coordinates.
export function createCurtainPelmet({x,y,z,wallZ,halfWidth}) {
  const group=new THREE.Group();group.name='curtainPelmet';
  const cream=new THREE.MeshStandardNodeMaterial({color:0xffefd9,roughness:.65});
  const pink=new THREE.MeshStandardNodeMaterial({color:0xf1bed0,roughness:.53});
  const gold=new THREE.MeshStandardNodeMaterial({color:0xf2d69b,roughness:.55});
  const mint=new THREE.MeshStandardNodeMaterial({color:0xc3ddd0,roughness:.65});
  const materials=[cream,pink,gold,mint];
  const frontZ=z+.52,frontY=y+.025,width=halfWidth*2+.90,height=.53;
  function roundedBox(w,h,d,r) {
    const geometry=new THREE.BoxGeometry(w,h,d,6,6,4),a=geometry.attributes.position;
    const inner=new THREE.Vector3(w/2-r,h/2-r,d/2-r),p=new THREE.Vector3(),center=new THREE.Vector3();
    for(let i=0;i<a.count;i++){
      p.fromBufferAttribute(a,i);center.set(THREE.MathUtils.clamp(p.x,-inner.x,inner.x),THREE.MathUtils.clamp(p.y,-inner.y,inner.y),THREE.MathUtils.clamp(p.z,-inner.z,inner.z));
      p.sub(center).normalize().multiplyScalar(r).add(center);a.setXYZ(i,p.x,p.y,p.z);
    }
    geometry.computeVertexNormals();return geometry;
  }
  function mesh(geometry,material,name,px,py,pz){const o=new THREE.Mesh(geometry,material);o.name=name;o.position.set(px,py,pz);o.castShadow=true;o.receiveShadow=true;group.add(o);return o;}
  mesh(roundedBox(width,height,.14,.055),cream,'pelmetFront',x,frontY,frontZ);
  const back=wallZ+.01,depth=frontZ+.07-back;
  mesh(roundedBox(width,.10,depth,.035),cream,'pelmetLid',x,frontY+height/2,back+depth/2);
  for(const side of [-1,1])mesh(roundedBox(.12,height,depth,.045),cream,'pelmetEnd',x+side*(width/2-.06),frontY,back+depth/2);
  function extrudedShape(shape,depth){return new THREE.ExtrudeGeometry(shape,{depth,steps:1,bevelEnabled:true,bevelSize:.012,bevelThickness:.008,bevelSegments:3,curveSegments:8});}
  function bowLoopGeometry(){
    // A folded ribbon opens away from the narrow knot into a wide rounded lobe.
    const s=new THREE.Shape();s.moveTo(.025,.015);
    s.bezierCurveTo(.12,.10,.28,.19,.34,.13);
    s.bezierCurveTo(.40,.05,.36,-.10,.29,-.105);
    s.bezierCurveTo(.19,-.11,.10,-.045,.025,-.015);s.closePath();
    const hole=new THREE.Path();hole.moveTo(.12,.015);
    hole.bezierCurveTo(.18,-.025,.26,-.06,.29,-.035);
    hole.bezierCurveTo(.32,-.005,.32,.065,.29,.075);
    hole.bezierCurveTo(.25,.095,.17,.05,.12,.015);hole.closePath();
    s.holes.push(hole);return extrudedShape(s,.045);
  }
  function candyWrapperGeometry(){
    // A pinched neck fans out into a scalloped paper end.
    const s=new THREE.Shape();s.moveTo(0,.025);s.lineTo(.09,.095);
    s.quadraticCurveTo(.12,.105,.115,.07);s.lineTo(.105,.035);
    s.quadraticCurveTo(.15,0,.105,-.035);s.lineTo(.115,-.07);
    s.quadraticCurveTo(.12,-.105,.09,-.095);s.lineTo(0,-.025);s.closePath();
    return extrudedShape(s,.025);
  }
  // Narrow piping and small scallops soften the edge without closing the bottom.
  mesh(roundedBox(width-.13,.045,.035,.016),pink,'pelmetRibbon',x,frontY-.155,frontZ+.084);
  const pearlGeo=new THREE.SphereGeometry(.036,12,8);
  for(let i=0;i<19;i++)mesh(pearlGeo,gold,'pelmetSugarPearl',x+(i-9)*(width-.35)/18,frontY+.175,frontZ+.085).scale.z=.50;
  function starGeometry(){
    const points=[];for(let i=0;i<10;i++){const a=i*Math.PI/5+Math.PI/2,r=i%2?.064:.13;points.push(new THREE.Vector2(Math.cos(a)*r,Math.sin(a)*r));}
    const s=new THREE.Shape();const start=points[0].clone().lerp(points[1],.25);s.moveTo(start.x,start.y);
    for(let i=1;i<=10;i++){const p=points[i%10],previous=points[(i-1)%10],next=points[(i+1)%10];const a=p.clone().lerp(previous,.25),b=p.clone().lerp(next,.25);s.lineTo(a.x,a.y);s.quadraticCurveTo(p.x,p.y,b.x,b.y);}
    s.closePath();return new THREE.ExtrudeGeometry(s,{depth:.022,steps:1,bevelEnabled:true,bevelSize:.012,bevelThickness:.01,bevelSegments:3,curveSegments:6});
  }
  const star=starGeometry();
  for(const side of [-1,1]){
    mesh(star,gold,'pelmetStar',x+side*1.40,frontY,frontZ+.085).rotation.z=side*.17;
    const candy=mesh(new THREE.SphereGeometry(1,24,14),side<0?pink:mint,'pelmetCandy',x+side*.72,frontY,frontZ+.10);candy.scale.set(.18,.12,.08);
    const wrapper=candyWrapperGeometry();
    // Visible fan-shaped wrappers sit on both sides of the sugar body.
    for(const end of [-1,1]){
      const paper=mesh(wrapper,gold,'pelmetCandyWrap',candy.position.x+end*.16,frontY,frontZ+.10);
      paper.scale.x=end; paper.rotation.z=side*end*.08;
      const tip=mesh(new THREE.SphereGeometry(.026,10,8),cream,'pelmetCandyTip',candy.position.x+end*.27,frontY,frontZ+.10);tip.scale.set(.65,.65,.30);
    }
  }
  // Satin bow: two open ribbon loops, a center knot, and short hanging tails.
  const bowLoop=bowLoopGeometry();
  for(const side of [-1,1]){
    const loop=mesh(bowLoop,pink,'pelmetBowLoop',x,frontY,frontZ+.10);loop.rotation.z=side*.16;loop.scale.x=side;
    const tailShape=new THREE.Shape();tailShape.moveTo(0,0);tailShape.quadraticCurveTo(side*.09,-.12,side*.035,-.27);tailShape.lineTo(side*.13,-.31);tailShape.quadraticCurveTo(side*.20,-.12,side*.08,.02);tailShape.closePath();
    const tail=mesh(extrudedShape(tailShape,.045),pink,'pelmetBowTail',x+side*.08,frontY-.02,frontZ+.10);tail.rotation.z=side*.08;
  }
  mesh(new THREE.SphereGeometry(.065,18,12),gold,'pelmetBowKnot',x,frontY,frontZ+.14).scale.set(.78,1,.62);
  // Small ornaments rest on the lid, leaving its open underside untouched.
  const lidTop=frontY+height/2+.05,ornamentZ=frontZ-.14;
  const cocoa=new THREE.MeshStandardNodeMaterial({color:0x73505d,roughness:.85});materials.push(cocoa);
  const ornaments=new THREE.Group();ornaments.name='pelmetTopOrnaments';group.add(ornaments);
  function ornament(geometry,material,name,px,py,pz,sx=1,sy=1,sz=1){const o=new THREE.Mesh(geometry,material);o.name=name;o.position.set(px,py,pz);o.scale.set(sx,sy,sz);o.castShadow=true;o.receiveShadow=true;ornaments.add(o);return o;}
  const sphere=new THREE.SphereGeometry(1,20,14);
  // Bunny mochi: a low, chubby silhouette with soft ears and a tiny smile.
  const bunnyX=x-1.05,bunnyY=lidTop+.20;
  ornament(sphere,cream,'pelmetBunny',bunnyX,bunnyY,ornamentZ,.28,.225,.22);
  for(const side of [-1,1]){
    // Place ears slightly behind the face so the silhouette reads cleanly.
    const ear=ornament(sphere,cream,'pelmetBunnyEar',bunnyX+side*.105,bunnyY+.345,ornamentZ-.025,.082,.205,.062);ear.rotation.z=side*-.14;
    const inner=ornament(sphere,pink,'pelmetBunnyInnerEar',bunnyX+side*.105,bunnyY+.348,ornamentZ+.035,.040,.135,.010);inner.rotation.z=side*-.14;
    ornament(sphere,cocoa,'pelmetBunnyEye',bunnyX+side*.082,bunnyY+.018,ornamentZ+.205,.017,.026,.010);
    ornament(sphere,pink,'pelmetBunnyCheek',bunnyX+side*.145,bunnyY-.052,ornamentZ+.185,.040,.022,.009);
  }
  ornament(sphere,pink,'pelmetBunnyNose',bunnyX,bunnyY-.025,ornamentZ+.218,.021,.015,.010);
  ornament(sphere,cocoa,'pelmetBunnyMouth',bunnyX,bunnyY-.065,ornamentZ+.214,.030,.010,.006);
  // Two low macaron shells enclose a clearly visible cream filling.
  const macX=x+.99;
  ornament(new THREE.CylinderGeometry(.25,.25,.065,24),cream,'pelmetMacaronCream',macX,lidTop+.13,ornamentZ);
  ornament(sphere,mint,'pelmetMacaronBottom',macX,lidTop+.062,ornamentZ,.27,.062,.23);
  ornament(sphere,mint,'pelmetMacaronTop',macX,lidTop+.205,ornamentZ,.27,.075,.23);
  ornament(sphere,pink,'pelmetMacaronCherry',macX+.025,lidTop+.318,ornamentZ,.065,.065,.065);
  // A little freestanding star sits on a rounded pedestal in the middle.
  ornament(new THREE.CylinderGeometry(.15,.18,.065,20),pink,'pelmetStarStand',x,lidTop+.0325,ornamentZ);
  const topStar=ornament(star,gold,'pelmetTopStar',x,lidTop+.207,ornamentZ,1.1,1.1,1.1);
  topStar.rotation.z=-.12;
  group.userData.openBottom=true;
  group.userData.interior={minX:x-width/2+.12,maxX:x+width/2-.12,frontZ:frontZ-.07,lidY:frontY+height/2-.05,bottomY:frontY-height/2};
  return {group,materials};
}
