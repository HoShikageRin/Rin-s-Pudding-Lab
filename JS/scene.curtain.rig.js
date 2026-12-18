import * as THREE from 'three';

const down = new THREE.Vector3(0,-1,0);
const clamp = THREE.MathUtils.clamp;

/** Short rigid rods joined at their tips. Orientations and angular velocities
 * carry inertia; gravity and joint torques act before the pinned pivots are solved.
 * The visible fabric is skinned between these rods, not simulated per vertex. */
export class CurtainRigidRig {
  constructor({columns=9,segments=7,height,anchorX,side,top,z,openWidth,closedWidth,minZ=-Infinity,maxZ=Infinity,depthSide=0}) {
    this.columns=columns;this.segments=segments;this.length=height/segments;
    Object.assign(this,{height,anchorX,side,top,z,openWidth,closedWidth,minZ,maxZ,depthSide});
    this.contactDirection=new THREE.Vector3();this.contactRotation=new THREE.Quaternion();
    this.time=0;this.accumulator=0;this.cover=0;this.progress=0;
    this.start=0;this.target=0;this.elapsed=0;this.duration=2.4;
    this.quat=new THREE.Quaternion();this.vector=new THREE.Vector3();
    this.force=new THREE.Vector3();this.arm=new THREE.Vector3();this.torque=new THREE.Vector3();
    this.rootAcceleration=new THREE.Vector3();
    this.relative=new THREE.Quaternion();this.inverse=new THREE.Quaternion();this.stepRotation=new THREE.Quaternion();
    this.chains=Array.from({length:columns},(_,column)=>({
      u:column/(columns-1),root:new THREE.Vector3(),rootPrevious:new THREE.Vector3(),rootVelocity:new THREE.Vector3(),
      bodies:Array.from({length:segments},()=>({
        orientation:new THREE.Quaternion(),angularVelocity:new THREE.Vector3(),
        pivot:new THREE.Vector3(),end:new THREE.Vector3(),previousEnd:new THREE.Vector3(),velocity:new THREE.Vector3(),acceleration:new THREE.Vector3(),
      })),
    }));
    this.reset(0);
  }
  rootAt(chain,amount,out) {
    const width=this.openWidth+(this.closedWidth-this.openWidth)*amount;
    const fold=Math.sin(chain.u*Math.PI*6)*(.75+.25*Math.sin(chain.u*Math.PI));
    // Gather into deeper pleats instead of shrinking the fabric into a flat strip.
    const pleat=this.depthSide?this.depthSide*Math.abs(fold):fold;
    return out.set(this.anchorX-this.side*width*chain.u,this.top,this.z+(.055+.15*(1-amount))*pleat);
  }
  setClosed(closed) {
    const target=closed?1:0;
    if(target===this.target)return;
    this.start=this.progress;this.target=target;this.elapsed=0;
    this.duration=1.9+.65*Math.abs(target-this.progress);
  }
  reset(amount) {
    this.progress=amount;this.cover=amount;this.start=amount;this.target=amount;this.elapsed=this.duration;
    for(const chain of this.chains) {
      this.rootAt(chain,amount,chain.root);chain.rootPrevious.copy(chain.root);chain.rootVelocity.set(0,0,0);
      let pivot=chain.root;
      for(const body of chain.bodies) {
        body.orientation.identity();body.angularVelocity.set(0,0,0);body.pivot.copy(pivot);
        body.end.copy(pivot).addScaledVector(down,this.length);body.previousEnd.copy(body.end);
        body.velocity.set(0,0,0);body.acceleration.set(0,0,0);pivot=body.end;
      }
    }
  }
  update(dt,reduced=false) {
    if(reduced){const target=this.target;this.reset(target);return this.cover;}
    this.accumulator+=Math.min(.1,Math.max(0,Number(dt)||0));
    // 【性能】布料内部积分原来是固定 1/120：帧率掉到 30fps 时一帧要跑 4 个子步，
    // 两片帘子 182 段 × 4 步是 1.7ms/帧 的固定开销。低帧率时改用 1/60 子步
    //（角速度上限 3rad/s、接触约束都按子步长度自适应），整块开销直接减半。
    const h=(Number(dt)||0)>1/45?1/60:1/120;
    while(this.accumulator>=h){this.step(h);this.accumulator-=h;}
    return this.cover;
  }
  step(h) {
    this.time+=h;this.elapsed=Math.min(this.duration,this.elapsed+h);
    const t=this.elapsed/this.duration;
    // Quintic acceleration / cruise / braking: zero speed and acceleration at ends.
    const eased=t*t*t*(10+t*(-15+6*t));
    this.progress=this.start+(this.target-this.start)*eased;
    this.cover=this.progress;
    for(let c=0;c<this.columns;c++) {
      const chain=this.chains[c];
      this.rootAt(chain,this.progress,chain.root);
      this.vector.copy(chain.root).sub(chain.rootPrevious).multiplyScalar(1/h);
      this.force.copy(this.vector).sub(chain.rootVelocity).multiplyScalar(1/h).clampLength(0,18);
      chain.rootVelocity.copy(this.vector);chain.rootPrevious.copy(chain.root);
      let pivot=chain.root,parentOrientation=null,parentAcceleration=this.rootAcceleration.copy(this.force);
      for(let j=0;j<this.segments;j++) {
        const body=chain.bodies[j],q=body.orientation,w=body.angularVelocity;
        body.pivot.copy(pivot);
        this.arm.copy(down).applyQuaternion(q).multiplyScalar(this.length*.5);
        // A coherent, slowly varying breeze plus a weaker travelling gust. Force
        // grows towards the hem, so idle motion reads as hanging cloth.
        const depth=(j+1)/this.segments;
        const breeze=(1-.65*this.progress)*(.44*Math.sin(this.time*.95-depth*.9)
          +.16*Math.sin(this.time*1.63-depth*1.8+chain.u*.5));
        this.vector.set(.08*(1-.8*this.progress)*Math.sin(this.time*.71+chain.u*.3),-9.81,breeze);
        // Root acceleration excites the whole chain. Feeding differentiated tip
        // acceleration into the next rod would amplify numerical noise downwards.
        this.vector.addScaledVector(parentAcceleration,-Math.exp(-j*.22));
        this.torque.crossVectors(this.arm,this.vector).multiplyScalar(3/(this.length*this.length));
        // Spring joint relative to the previous rod. Horizontal neighbours share
        // a little angular motion, giving the sheet shear resistance.
        this.inverse.copy(q).invert();
        this.relative.copy(parentOrientation||this.quat.identity()).multiply(this.inverse);
        if(this.relative.w<0){this.relative.x*=-1;this.relative.y*=-1;this.relative.z*=-1;this.relative.w*=-1;}
        this.torque.addScaledVector(this.vector.set(this.relative.x,this.relative.y,this.relative.z),15);
        // 左右相邻链的角速度耦合。原来是 for(const adjacent of [a,b]) 建临时数组，
        // 每个子步 91 段 × 2 次就是 182 个数组/帧；这里展开成两段等价代码，
        // 顺序、系数、正负号都和原来一致。
        const leftBody=this.chains[c-1]?.bodies[j], rightBody=this.chains[c+1]?.bodies[j];
        if(leftBody){
          this.relative.copy(leftBody.orientation).multiply(this.inverse);
          const sign=this.relative.w<0?-1:1;
          this.torque.addScaledVector(this.vector.set(this.relative.x,this.relative.y,this.relative.z),sign*3.2);
        }
        if(rightBody){
          this.relative.copy(rightBody.orientation).multiply(this.inverse);
          const sign=this.relative.w<0?-1:1;
          this.torque.addScaledVector(this.vector.set(this.relative.x,this.relative.y,this.relative.z),sign*3.2);
        }
        w.addScaledVector(this.torque,h).multiplyScalar(Math.exp(-1.5*h)).clampLength(0,3);
        const speed=w.length();
        if(speed>1e-9){this.stepRotation.setFromAxisAngle(this.vector.copy(w).multiplyScalar(1/speed),speed*h);q.premultiply(this.stepRotation).normalize();}
        // Limit joint swing before rebuilding the rod endpoints. Closed panels
        // retain overlap and cannot fold through the wall.
        const angle=2*Math.acos(clamp(q.w,-1,1));
        if(angle>.48){q.slerp(this.quat.identity(),1-.48/angle);w.multiplyScalar(.7);}
        body.end.copy(down).applyQuaternion(q).multiplyScalar(this.length).add(pivot);
        this.constrainContact(body);
        this.vector.copy(body.end).sub(body.previousEnd).multiplyScalar(1/h);
        body.acceleration.copy(this.vector).sub(body.velocity).multiplyScalar(1/h).clampLength(0,14);
        body.velocity.copy(this.vector);body.previousEnd.copy(body.end);
        parentOrientation=q;pivot=body.end;
      }
    }
  }
  constrainContact(body) {
    const boundary=clamp(body.end.z,this.minZ,this.maxZ);
    if(boundary===body.end.z)return;
    const contactSign=body.end.z<this.minZ?1:-1;
    const direction=this.contactDirection.copy(body.end).sub(body.pivot).multiplyScalar(1/this.length);
    // Rotate a rigid rod onto the contact plane, preserving its length and twist.
    // Both endpoints then lie in the safe half-space, as does every skinned
    // triangle between them; checking only rendered vertices is insufficient.
    const z=clamp((boundary-body.pivot.z)/this.length,-1,1);
    const xy=Math.hypot(direction.x,direction.y),radius=Math.sqrt(Math.max(0,1-z*z));
    this.vector.set(xy>1e-9?direction.x/xy*radius:0,xy>1e-9?direction.y/xy*radius:-radius,z);
    this.contactRotation.setFromUnitVectors(direction,this.vector);
    body.orientation.premultiply(this.contactRotation).normalize();
    body.end.copy(body.pivot).addScaledVector(this.vector,this.length);
    // Damp the inward angular component while allowing sliding and forward sway.
    const w=body.angularVelocity,normalSpeed=w.x*this.vector.y-w.y*this.vector.x;
    const tangentSq=this.vector.x*this.vector.x+this.vector.y*this.vector.y;
    if(normalSpeed*contactSign<0&&tangentSq>1e-9){w.x-=normalSpeed*this.vector.y/tangentSq;w.y+=normalSpeed*this.vector.x/tangentSq;}
    w.multiplyScalar(.88);
  }
  sample(u,v,out) {
    const column=u*(this.columns-1),a=Math.min(this.columns-2,Math.floor(column)),f=column-a;
    const row=Math.min(this.segments-1,Math.floor(v*this.segments)),t=v*this.segments-row;
    const point=(chain,target)=>target.copy(chain.bodies[row].pivot).lerp(chain.bodies[row].end,t);
    point(this.chains[a],out);point(this.chains[a+1],this.vector);
    return out.lerp(this.vector,f);
  }
}
