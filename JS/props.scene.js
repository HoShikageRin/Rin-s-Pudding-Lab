/**
 * 场景道具管理器（PropsScene）
 *
 *   · 左边面板点一下 → 在场景里新建一个道具（从上方落下）
 *   · 道具自己受重力、会和盘子 / 其他道具碰撞、可以被鼠标拖着走
 *   · 与果冻软体双向碰撞：道具压进果冻 → 果冻局部凹陷；果冻回弹 → 道具被弹开
 *
 * 世界坐标：和果冻 group 同一套单位（1 单位 = 场景里的 1）
 */

import * as THREE from 'three';
import { PROP_STYLES, propStyle, buildPropGeometry } from './props.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _identityRotation = new THREE.Quaternion();
const _contactLocal = new THREE.Vector3();
const _contactNormal = new THREE.Vector3();
const _contactQuat = new THREE.Quaternion();
const _hullBestAxis = new THREE.Vector3();
const _hullCross = new THREE.Vector3();
const _hullDelta = new THREE.Vector3();

/** 道具材质：糖果 / 果冻类用透射，硬糖 / 方糖用哑光 */
function makePropMaterial(style) {
  const soft = style.soft == null ? 0.1 : style.soft;
  const isCandy = soft > 0.12;
  const base = new THREE.Color(style.color);
  if (isCandy) {
    return new THREE.MeshPhysicalNodeMaterial({
      color: 0xffffff,
      vertexColors: true,
      // 软萌甜点：更柔的粗糙度 + 一层绒绒的 sheen + 轻微透光
      roughness: 0.30 + (1 - soft) * 0.28,
      metalness: 0.0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      transmission: 0.04 + soft * 0.16,
      thickness: 1.1,
      ior: 1.38,
      attenuationDistance: 3.0,
      attenuationColor: base.clone().lerp(new THREE.Color('#ffffff'), 0.45),
      sheen: 0.25 + soft * 0.2,
      sheenColor: new THREE.Color('#fff2f8'),
      sheenRoughness: 0.55,
      flatShading: false,
    });
  }
  return new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.03,
  });
}

export class PropsScene {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {() => object|null} o.getBody  当前果冻（XpbdBody）
   * @param {object} o.Config              全局配置（重力等）
   * @param {() => {y:number, radius:number}} o.getPlate  盘子平面 / 半径
   * @param {(prop, impact:number) => void} [o.onImpact]
   */
  constructor(o) {
    this.scene = o.scene;
    this.getBody = o.getBody || (() => null);
    this.Config = o.Config;
    this.getPlate = o.getPlate || (() => ({ y: -1.5, radius: 4.5 }));
    this.getFloorY = o.getFloorY || (() => this.getPlate().y);
    this.getBounds = o.getBounds || null;
    // 果冻表面的高度查询：(worldX, worldZ) => 该处的表面世界高度，压根不在轮廓里就返回 -Infinity。
    // 这是道具的「不许掉穿」底线：节点碰撞 / 顶托都可能在某些拓扑或高速下漏掉，
    // 但这条按真实轮廓算的表面永远不会漏 —— 道具压到头顶时会被它托住。
    this.getBodySurfaceY = o.getBodySurfaceY || null;
    this.onImpact = o.onImpact || null;
    // 房间家具的静态球体碰撞：道具不能穿过甜甜圈垫 / 蘑菇凳 / 糖果罐这些装饰。
    // 返回空数组表示装饰被关掉（或这局没家具），就完全不算。
    this.getDecor = o.getDecor || (() => []);

    /** @type {PropInstance[]} */
    this.list = [];
    this.seq = 0;
    this.raycaster = new THREE.Raycaster();
    this.dragging = null;
    this.dragPlane = new THREE.Plane();
    this.dragOffset = new THREE.Vector3();
    this.dragLast = new THREE.Vector3();
    this.dragVel = new THREE.Vector3();
    this.enabled = true;
    this.materialCache = new Map();
  }

  /* ---------------- 增删 ---------------- */

  add(kind, opts = {}) {
    const style = propStyle(kind);
    const id = 'P' + (++this.seq);
    const { geo, colliderR, colliderH, collider } = buildPropGeometry(style.id, 1);

    let mat = this.materialCache.get(style.id);
    if (!mat) {
      mat = makePropMaterial(style);
      this.materialCache.set(style.id, mat);
    }

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.propId = id;

    const group = new THREE.Group();
    group.add(mesh);
    group.userData.propId = id;

    const plate = this.getPlate();
    const spawnY = opts.y != null ? opts.y : 6.5 + Math.random() * 1.5;
    const ang = opts.angle != null ? opts.angle : Math.random() * Math.PI * 2;
    // 出生点放在「果冻外圈 → 盘沿」之间：以前的随机半径会落在果冻正下方，
    // 道具直接沉进果冻里看不见；现在从旁边落下，先站在盘子上，
    // 用户再自己把它拖到果冻上压出凹陷。
    const propR = colliderR * (opts.scale == null ? 1 : opts.scale);
    const body = this.getBody();
    const jellyR = body
      ? Math.max(0.5, (body.bodyRadius || 0) * (body.group.scale.x || 1))
      : plate.radius * 0.55;
    const outer = Math.max(propR + 0.25, plate.radius - propR - 0.12);
    let inner = Math.min(outer, jellyR + propR + 0.35);
    if (!(inner < outer - 0.04)) inner = Math.min(outer, Math.max(propR + 0.2, jellyR + 0.2));
    const rad = opts.radius != null
      ? opts.radius
      : inner + Math.random() * Math.max(0.001, outer - inner);

    group.position.set(
      opts.x != null ? opts.x : Math.cos(ang) * rad,
      spawnY,
      opts.z != null ? opts.z : Math.sin(ang) * rad,
    );
    group.quaternion.setFromEuler(new THREE.Euler(
      Math.random() * 0.6 - 0.3,
      Math.random() * Math.PI * 2,
      Math.random() * 0.6 - 0.3,
    ));

    const inst = {
      id,
      kind: style.id,
      style,
      group,
      mesh,
      colliderR,
      colliderH,
      collider,
      mass: style.mass,
      bounce: style.bounce,
      friction: style.friction,
      soft: style.soft == null ? 0.1 : style.soft,
      scale: opts.scale == null ? 1 : opts.scale,
      vel: new THREE.Vector3(0, -1.2, 0),
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 2.2,
      ),
      squash: 0,
      squashVel: 0,
      sleeping: false,
      held: false,
      worldRadius: 0,
      worldHalfH: 0,
      boundsCache: new THREE.Box3(),
      boundsPosition: new THREE.Vector3(NaN,NaN,NaN),
      boundsQuaternion: new THREE.Quaternion(NaN,NaN,NaN,NaN),
      boundsScale: NaN,
      worldHull: null,
      inverseMatrix: new THREE.Matrix4(),
      worldQuaternion: new THREE.Quaternion(),
    };
    inst.worldRadius = colliderR * inst.scale;
    inst.worldHalfH = colliderH * inst.scale;
    group.scale.setScalar(inst.scale);

    this.scene.add(group);
    this.list.push(inst);
    return inst;
  }

  remove(id) {
    const k = this.list.findIndex(p => p.id === id);
    if (k < 0) return false;
    const inst = this.list[k];
    this.scene.remove(inst.group);
    inst.group.traverse(c => { if (c.geometry) c.geometry.dispose(); });
    this.list.splice(k, 1);
    if (this.dragging === inst) this.dragging = null;
    return true;
  }

  clear() {
    for (const inst of this.list.slice()) this.remove(inst.id);
  }

  setScale(id, scale) {
    const inst = this.list.find(p => p.id === id);
    if (!inst) return;
    scale = Math.max(0.1, Math.min(5, Number(scale) || 1));
    inst.scale = scale;
    inst.worldRadius = inst.colliderR * scale;
    inst.worldHalfH = inst.colliderH * scale;
    inst.group.scale.setScalar(scale);
    inst.sleeping = false;
  }

  get(id) { return this.list.find(p => p.id === id) || null; }

  /** 有没有「还在动」的道具（让果冻不能休眠，保证碰撞不丢帧） */
  isActive() {
    for (const p of this.list) {
      if (p.held || !p.sleeping) return true;
    }
    return false;
  }

  /* ---------------- 每帧推进 ---------------- */

  update(dt) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    dt = Math.min(dt, 0.10);
    // Avoid per-frame spread/map allocations; sleeping props still participate in
    // pair/body contacts below, but do not need their own integration pass.
    let maxSpeed = 0;
    let feature = 0.06;
    for (const p of this.list) {
      maxSpeed = Math.max(maxSpeed, p.vel.length() + p.angVel.length() * p.collider.radius * p.scale);
      feature = Math.min(feature, p.style.r * p.scale * 0.10);
    }
    const steps = Math.min(256, Math.max(1, Math.ceil(dt*120), Math.ceil(maxSpeed*dt/Math.max(0.005,feature))));
    const h = dt/steps;
    for (let step=0;step<steps;step++) {
      for (const a of this.list) {
        if (a.held || a.sleeping) continue;
        a.vel.y += this.Config.gravity*2.2*h;
        a.vel.multiplyScalar(Math.exp(-0.12*h));
        a.angVel.multiplyScalar(Math.exp(-0.5*h));
        a.group.position.addScaledVector(a.vel,h);
        const w=a.angVel.length();
        if (w>1e-6) {
          _q.setFromAxisAngle(_v.copy(a.angVel).multiplyScalar(1/w),w*h);
          a.group.quaternion.premultiply(_q).normalize();
        }
        this._environment(a,h);
        this._decor(a,h);
      }
      // Each unordered pair is visited once, after every prop has advanced.
      for (let i=0;i<this.list.length;i++) for (let j=i+1;j<this.list.length;j++) this._pair(this.list[i],this.list[j]);
      if (this.Config.propCollide !== false) this.collideBody(this.getBody(),h);
      for (const a of this.list) {
        if (a.held || a.sleeping) continue;
        this._environment(a,h);
        this._decor(a,h);
      }
    }
    for (const a of this.list) this._settleVisual(a,dt);
  }

  _settleVisual(a) {
    // Rigid props keep the rendered and physical transforms identical.
    a.squash=0; a.squashVel=0;
    a.mesh.scale.setScalar(1);
    a.group.scale.setScalar(a.scale);
  }

  _worldBounds(a) {
    const position=a.group.position, rotation=a.group.quaternion;
    if(a.boundsScale===a.scale && a.boundsPosition.equals(position) && a.boundsQuaternion.equals(rotation))return a.boundsCache;
    a.group.updateWorldMatrix(true,false);
    const box=a.boundsCache.makeEmpty();
    // Only the cached outer hull is transformed, never the dense render mesh.
    for(const point of a.collider.samples)box.expandByPoint(_v2.copy(point).applyMatrix4(a.group.matrixWorld));
    a.boundsPosition.copy(position);a.boundsQuaternion.copy(rotation);a.boundsScale=a.scale;
    a.inverseMatrix.copy(a.group.matrixWorld).invert();a.group.getWorldQuaternion(a.worldQuaternion);
    a.worldHull=null;
    return box;
  }

  _worldHull(a) {
    this._worldBounds(a);
    if(a.worldHull)return a.worldHull;
    const hull=a.hullCache || (a.hullCache={vertices:a.collider.samples.map(()=>new THREE.Vector3()),axes:a.collider.axes.map(()=>new THREE.Vector3()),edges:a.collider.edges.map(()=>new THREE.Vector3())});
    for(let i=0;i<hull.vertices.length;i++)hull.vertices[i].copy(a.collider.samples[i]).applyMatrix4(a.group.matrixWorld);
    a.group.getWorldQuaternion(_contactQuat);
    for(let i=0;i<hull.axes.length;i++)hull.axes[i].copy(a.collider.axes[i]).applyQuaternion(_contactQuat);
    for(let i=0;i<hull.edges.length;i++)hull.edges[i].copy(a.collider.edges[i]).applyQuaternion(_contactQuat);
    a.worldHull=hull;return hull;
  }

  _environment(a,dt) {
    let box=this._worldBounds(a);
    const plate=this.getPlate(), floor=this.getFloorY();
    const onPlate=plate.radius>0 && Math.hypot(a.group.position.x,a.group.position.z)<plate.radius && box.max.y>=plate.y;
    const support=onPlate?plate.y:floor;
    if (box.min.y<support) {
      a.group.position.y+=support-box.min.y;
      const impact=-a.vel.y;
      if (impact>0) {
        a.vel.y=impact<0.35?0:impact*a.bounce;
        const friction=Math.exp(-a.friction*24*dt);
        a.vel.x*=friction; a.vel.z*=friction;
        a.angVel.multiplyScalar(Math.exp(-6*dt));
        if (impact>sharedImpactThreshold && this.onImpact) this.onImpact(a,impact);
      }
    }
    box=this._worldBounds(a);
    const bounds=this.getBounds?this.getBounds():null;
    if (bounds) {
      for(const axis of ['x','z']) {
        const lo=axis==='x'?bounds.minX:bounds.minZ, hi=axis==='x'?bounds.maxX:bounds.maxZ;
        if(box.min[axis]<lo) { a.group.position[axis]+=lo-box.min[axis]; if(a.vel[axis]<0) a.vel[axis]*=-a.bounce; }
        if(box.max[axis]>hi) { a.group.position[axis]-=box.max[axis]-hi; if(a.vel[axis]>0) a.vel[axis]*=-a.bounce; }
      }
    }
    a.sleeping=a.vel.lengthSq()+a.angVel.lengthSq()*0.03<0.004;
  }

  // Resolve against the same finite spherical furniture proxies used by the body.
  _decor(a, dt) {
    const obstacles = this.getDecor();
    if (!obstacles?.length) return;
    for (let pass=0;pass<3;pass++) {
      let moved=false;
      for (const ob of obstacles) {
        const box=this._worldBounds(a);
        const closest=ob.center.clone().clamp(box.min,box.max);
        const normal=closest.sub(ob.center);
        let distance=normal.length();
        if(distance>=ob.radius) continue;
        if(distance<1e-8) {
          const center=box.getCenter(new THREE.Vector3());
          normal.subVectors(center,ob.center);
          if(normal.lengthSq()<1e-12) normal.set(0,1,0);
          normal.normalize();
          const extent=box.getSize(new THREE.Vector3()).multiplyScalar(.5);
          distance=-(Math.abs(normal.x)*extent.x+Math.abs(normal.y)*extent.y+Math.abs(normal.z)*extent.z);
        } else normal.multiplyScalar(1/distance);
        a.group.position.addScaledVector(normal,ob.radius-distance+1e-5);
        const vn=a.vel.dot(normal);
        if(vn<0) a.vel.addScaledVector(normal,-vn*(1+Math.min(.28,a.bounce)));
        const friction=Math.exp(-Math.max(0,dt)*a.friction*12);
        a.angVel.multiplyScalar(friction);
        a.sleeping=false;moved=true;
      }
      if(!moved) break;
    }
  }

  // Signed distance to the cached convex hull; its support plane gives the
  // contact normal directly, avoiding six extra distance evaluations.
  _contact(inst,worldPoint,margin=0) {
    this._worldBounds(inst);
    _contactLocal.copy(worldPoint).applyMatrix4(inst.inverseMatrix);
    const localX=_contactLocal.x,localY=_contactLocal.y,localZ=_contactLocal.z;
    let distance=-Infinity,best=null;
    for(const plane of inst.collider.planes) {
      const d=(plane.normal.x*localX+plane.normal.y*localY+plane.normal.z*localZ-plane.offset)*inst.scale;
      if(d>distance){distance=d;best=plane.normal;}
    }
    if(distance>=margin)return null;
    _contactNormal.copy(best).applyQuaternion(inst.worldQuaternion).normalize();
    return {normal:_contactNormal.clone(),depth:margin-distance};
  }

  _pair(a,b) {
    if(a.held&&b.held)return;
    if(a.group.position.distanceToSquared(b.group.position)>(a.collider.radius*a.scale+b.collider.radius*b.scale)**2)return;
    const A=this._worldHull(a),B=this._worldHull(b),bestAxis=_hullBestAxis;
    let minOverlap=Infinity;
    const testAxis=axis=>{
      const lenSq=axis.lengthSq();if(lenSq<1e-12)return true;axis.multiplyScalar(1/Math.sqrt(lenSq));
      let amin=Infinity,amax=-Infinity,bmin=Infinity,bmax=-Infinity;
      for(const p of A.vertices){const d=p.dot(axis);amin=Math.min(amin,d);amax=Math.max(amax,d);}
      for(const p of B.vertices){const d=p.dot(axis);bmin=Math.min(bmin,d);bmax=Math.max(bmax,d);}
      const overlap=Math.min(amax-bmin,bmax-amin);
      if(overlap<=0)return false;
      if(overlap<minOverlap){minOverlap=overlap;bestAxis.copy(axis);}
      return true;
    };
    for(const axis of A.axes)if(!testAxis(axis))return;
    for(const axis of B.axes)if(!testAxis(axis))return;
    for(const ea of A.edges)for(const eb of B.edges){_hullCross.crossVectors(ea,eb);if(!testAxis(_hullCross))return;}
    if(!Number.isFinite(minOverlap))return;
    if(bestAxis.dot(_hullDelta.subVectors(b.group.position,a.group.position))<0)bestAxis.negate();
    const n=bestAxis,wa=a.held?0:1/Math.max(0.08,a.mass),wb=b.held?0:1/Math.max(0.08,b.mass),total=wa+wb;
    const correction=Math.min(minOverlap,0.25);
    a.group.position.addScaledVector(n,-correction*wa/total);b.group.position.addScaledVector(n,correction*wb/total);
    const relative=_v.copy(b.vel).sub(a.vel).dot(n);
    if(relative<0){const impulse=-(1+(a.bounce+b.bounce)*0.5)*relative/total;a.vel.addScaledVector(n,-impulse*wa);b.vel.addScaledVector(n,impulse*wb);}
    a.sleeping=false;b.sleeping=false;
  }

  _bodySurfaceSamples(body) {
    const entries=(body.physicsData || []).filter(d=>!d.isFace && !d.isDeco && d.bindIds && d.bindWeights);
    const signature=entries.map(d=>d.bindIds);
    const cached=this._surfaceCache;
    if(cached?.body===body && signature.length===cached.signature.length && signature.every((ids,i)=>ids===cached.signature[i])) return cached.samples;
    const samples=[], seen=new Set();
    const add=(data,vertices,factors)=>{
      const weights=new Map(), offset=new THREE.Vector3(), restPoint=new THREE.Vector3();
      for(let j=0;j<vertices.length;j++) {
        const v=vertices[j], f=factors[j], i=v*3;
        restPoint.x+=data.basePos[i]*f; restPoint.y+=data.basePos[i+1]*f; restPoint.z+=data.basePos[i+2]*f;
        offset.x+=(data.basePos[i]-data.restInterp[i])*f;
        offset.y+=(data.basePos[i+1]-data.restInterp[i+1])*f;
        offset.z+=(data.basePos[i+2]-data.restInterp[i+2])*f;
        for(let k=0;k<4;k++) {
          const id=data.bindIds[v*4+k], w=data.bindWeights[v*4+k]*f;
          if(w) weights.set(id,(weights.get(id)||0)+w);
        }
      }
      // Dense render meshes share many near-identical contact points. A fixed
      // local spacing keeps contact cost independent of visual tessellation.
      const key=restPoint.toArray().map(v=>Math.round(v/0.12)).join(',');
      if(seen.has(key)) return;
      let offsetRadius=0;
      for(let j=0;j<vertices.length;j++) {
        const k=vertices[j]*3,o=data.binding?.offsets;
        offsetRadius+=Math.abs(factors[j])*(o?Math.hypot(o[k],o[k+1],o[k+2]):Math.hypot(data.basePos[k]-data.restInterp[k],data.basePos[k+1]-data.restInterp[k+1],data.basePos[k+2]-data.restInterp[k+2]));
      }
      seen.add(key); samples.push({ids:[...weights.keys()],weights:[...weights.values()],offset,offsetRadius,data,vertices:vertices.slice(),factors:factors.slice()});
    };
    for(const data of entries) {
      const geo=data.mesh.geometry, index=geo.index, count=index?index.count:data.count;
      const a=new THREE.Vector3(), b=new THREE.Vector3(), c=new THREE.Vector3();
      for(let v=0;v<data.count;v++) add(data,[v],[1]);
      // Sample triangle interiors as well as vertices so broad faces cannot pass through a small prop.
      for(let t=0;t<count;t+=3) {
        const ids=[0,1,2].map(k=>index?index.getX(t+k):t+k);
        a.fromArray(data.basePos,ids[0]*3); b.fromArray(data.basePos,ids[1]*3); c.fromArray(data.basePos,ids[2]*3);
        const divisions=Math.min(6,Math.max(1,Math.ceil(Math.max(a.distanceTo(b),b.distanceTo(c),c.distanceTo(a))/0.14)));
        for(let u=0;u<divisions;u++) for(let v=0;v<divisions-u;v++) {
          const s=(u+1/3)/divisions, q=(v+1/3)/divisions;
          add(data,ids,[1-s-q,s,q]);
        }
      }
    }
    if(!entries.length) for(const id of body.phys?.surfaceIndices || []) samples.push({ids:[id],weights:[1],offset:new THREE.Vector3()});
    let maxOffset=0, maxNegative=0;
    for(const sample of samples) {
      maxOffset=Math.max(maxOffset,sample.offset.length());
      maxNegative=Math.max(maxNegative,sample.weights.reduce((sum,w)=>sum+Math.max(0,-w),0));
    }
    const groups=[];
    for(let start=0;start<samples.length;start+=64) {
      const ids=new Set();let offset=0,negative=0;
      const end=Math.min(samples.length,start+64);
      for(let i=start;i<end;i++) {
        const s=samples[i];for(const id of s.ids)ids.add(id);
        offset=Math.max(offset,s.offsetRadius ?? s.offset.length());
        negative=Math.max(negative,s.weights.reduce((sum,w)=>sum+Math.max(0,-w),0));
      }
      groups.push({start,end,ids:[...ids],offset,negative});
    }
    this._surfaceCache={body,signature,samples,maxOffset,maxNegative,groups};
    return samples;
  }

  /* Shared contact path used after the jelly solve and during prop substeps. */
  collideBody(body,dt) {
    if (!body?.solver || !this.list.length) return;
    const {x}=body.solver;
    body.group.updateWorldMatrix(true,false);
    // A far prop must not force creation or traversal of the dense visual skin.
    // Nonnegative barycentric points lie within the node bounds; rotations cannot
    // lengthen offsets. Keep the signed-weight expansion for legacy bindings.
    let envelope=this._bodyContactEnvelope;
    const entries=(body.physicsData || []).filter(d=>!d.isFace&&!d.isDeco&&d.bindIds&&d.bindWeights);
    if(!envelope || envelope.body!==body || entries.length!==envelope.entries.length ||
       entries.some((d,i)=>d.bindIds!==envelope.entries[i])) {
      let offset=0,negative=0;
      for(const d of entries) for(let v=0;v<d.count;v++) {
        const o=v*3,b=d.binding?.offsets;
        offset=Math.max(offset,b?Math.hypot(b[o],b[o+1],b[o+2]):Math.hypot(d.basePos[o]-d.restInterp[o],d.basePos[o+1]-d.restInterp[o+1],d.basePos[o+2]-d.restInterp[o+2]));
        let neg=0;for(let k=0;k<4;k++)neg+=Math.max(0,-d.bindWeights[v*4+k]);
        negative=Math.max(negative,neg);
      }
      envelope=this._bodyContactEnvelope={body,entries:entries.map(d=>d.bindIds),offset,negative};
    }
    const outer=new THREE.Box3(),point=new THREE.Vector3();
    for(let i=0;i<x.length;i+=3)outer.expandByPoint(point.set(x[i],x[i+1],x[i+2]));
    outer.expandByVector(outer.getSize(new THREE.Vector3()).multiplyScalar(envelope.negative));
    outer.expandByScalar(envelope.offset).applyMatrix4(body.group.matrixWorld);
    if(!this.list.some(inst=>outer.intersectsSphere(new THREE.Sphere(inst.group.position,inst.collider.radius*inst.scale))))return;
    const samples=this._bodySurfaceSamples(body);
    if(!samples.length) return;
    const invBody=new THREE.Matrix4().copy(body.group.matrixWorld).invert();
    const world=new THREE.Vector3(), local=new THREE.Vector3();
    const bodyBounds=new THREE.Box3();
    for(let i=0;i<x.length;i+=3) bodyBounds.expandByPoint(local.set(x[i],x[i+1],x[i+2]));
    // Binding offsets vanish for contained barycentric bindings; include any
    // authored protrusions in the broad phase for legacy meshes as well.
    const span=bodyBounds.getSize(new THREE.Vector3());
    // Signed exterior bindings can extend outside the convex node bounds.
    bodyBounds.expandByVector(span.multiplyScalar(this._surfaceCache.maxNegative));
    bodyBounds.expandByScalar(this._surfaceCache.maxOffset).applyMatrix4(body.group.matrixWorld);
    for(const inst of this.list) {
      if(!bodyBounds.intersectsSphere(new THREE.Sphere(inst.group.position,inst.collider.radius*inst.scale))) continue;
      let weight=0, maxPen=0;
      const aggregate=new THREE.Vector3();
      const reach=inst.collider.radius*inst.scale+0.02;
      const projected=new Map();
      const maxNodeMotion=0.12/Math.max(0.1,body.group.scale.x,body.group.scale.y,body.group.scale.z);
      body._bindingFramesValid = false;
      for(const data of body.physicsData || []) data.transportFrames?.fill(undefined);
      const offsetPart=new THREE.Vector3();
      const candidateSamples=[];
      const groupBounds=new THREE.Box3(),groupSpan=new THREE.Vector3();
      for(const group of this._surfaceCache.groups) {
        groupBounds.makeEmpty();
        for(const id of group.ids)groupBounds.expandByPoint(local.set(x[id*3],x[id*3+1],x[id*3+2]));
        groupBounds.getSize(groupSpan).multiplyScalar(group.negative);
        groupBounds.expandByVector(groupSpan);
        // Earlier samples may move any shared node by maxNodeMotion. Expand
        // before deciding to skip a group, preserving sequential contact behavior.
        groupBounds.expandByScalar(group.offset+maxNodeMotion*(1+2*group.negative));
        groupBounds.applyMatrix4(body.group.matrixWorld);
        if(!groupBounds.intersectsSphere(new THREE.Sphere(inst.group.position,reach)))continue;
        for(let i=group.start;i<group.end;i++)candidateSamples.push(samples[i]);
      }
      for(const sample of candidateSamples) {
        // Conservative per-sample broad phase before recovering attachment frames.
        // Rotation interpolation cannot increase the authored offset length.
        local.set(0,0,0);
        for(let k=0;k<sample.ids.length;k++) {
          const i=sample.ids[k]*3,w=sample.weights[k];
          local.x+=x[i]*w;local.y+=x[i+1]*w;local.z+=x[i+2]*w;
        }
        world.copy(local).applyMatrix4(body.group.matrixWorld);
        const skinReach=(sample.offsetRadius ?? sample.offset.length())*Math.max(body.group.scale.x,body.group.scale.y,body.group.scale.z);
        if(world.distanceToSquared(inst.group.position)>(reach+skinReach)**2) continue;
        local.set(0,0,0);
        if(body._bindingOffset && sample.data) {
          local.set(0,0,0);
          for(let j=0;j<sample.vertices.length;j++) {
            body._bindingOffset(sample.data,sample.vertices[j],offsetPart);
            local.addScaledVector(offsetPart,sample.factors[j]);
          }
        } else local.copy(sample.offset).applyQuaternion(body._surfaceRotation || _identityRotation);
        let denominator=0;
        for(let k=0;k<sample.ids.length;k++) {
          const id=sample.ids[k], w=sample.weights[k], i=id*3;
          local.x+=x[i]*w; local.y+=x[i+1]*w; local.z+=x[i+2]*w;
          denominator+=(body.solver.invMass?.[id] ?? 1)*w*w;
        }
        if(denominator<1e-12) continue;
        world.copy(local).applyMatrix4(body.group.matrixWorld);
        if(world.distanceToSquared(inst.group.position)>reach*reach) continue;
        const c=this._contact(inst,world);
        if(!c) continue;
        const {normal,depth}=c;
        const w=depth*depth+1e-8;
        aggregate.addScaledVector(normal,w); weight+=w; maxPen=Math.max(maxPen,depth);
        // Contact constraint C=sum(bindingWeight * nodePosition)+offset.
        // Its gradient reaches the actual XPBD nodes, including contacts above the wire mesh.
        const nodeShare=inst.held?1:0.45;
        local.copy(world).addScaledVector(normal,Math.min(depth*nodeShare,0.065)).applyMatrix4(invBody);
        const previous=world.applyMatrix4(invBody);
        local.sub(previous);
        for(let k=0;k<sample.ids.length;k++) {
          const id=sample.ids[k], i=id*3;
          const share=(body.solver.invMass?.[id] ?? 1)*sample.weights[k]/denominator;
          let delta=projected.get(id);
          if(!delta) { delta=new THREE.Vector3(); projected.set(id,delta); }
          const next=delta.clone().addScaledVector(local,share).clampLength(0,maxNodeMotion);
          x[i]+=next.x-delta.x; x[i+1]+=next.y-delta.y; x[i+2]+=next.z-delta.z;
          delta.copy(next);
        }
      }
      if(!weight) continue;
      if(!inst.held) {
        const outward=aggregate.normalize().negate();
        inst.group.position.addScaledVector(outward,Math.min(maxPen*0.55,0.20));
        const vn=inst.vel.dot(outward);
        if(vn<0) inst.vel.addScaledVector(outward,-vn*(1+inst.bounce*0.4));
        const tangent=inst.vel.clone().addScaledVector(outward,-inst.vel.dot(outward));
        inst.vel.addScaledVector(tangent,-Math.min(1,Math.max(0,dt||0)*6*inst.friction));
      }
      inst.sleeping=false;
      if(body.sleeping && body.wakeByContact) body.wakeByContact();
    }
  }

  // The post-solve callback already resolves body contact. Do not apply it twice.
  supportOnBody() {}

  /* ---------------- 鼠标拖拽 ---------------- */

  /** 命中测试：返回被点中的道具 */
  pick(raycaster) {
    const meshes = this.list.map(p => p.mesh);
    if (!meshes.length) return null;
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const mesh = hits[0].object;
    const id = mesh.userData.propId;
    return this.get(id);
  }

  beginDrag(inst, worldPoint, cameraDir) {
    if (!inst) return false;
    inst.held = true;
    inst.sleeping = false;
    inst.vel.set(0, 0, 0);
    inst.angVel.multiplyScalar(0.2);
    this.dragging = inst;
    this.dragPlane.setFromNormalAndCoplanarPoint(cameraDir.normalize(), inst.group.position);
    this.dragOffset.copy(inst.group.position).sub(worldPoint);
    this.dragLast.copy(inst.group.position);
    this.dragVel.set(0, 0, 0);
    return true;
  }

  moveDrag(raycaster) {
    const inst = this.dragging;
    if (!inst) return;
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(this.dragPlane, hit)) return;
    const target = hit.add(this.dragOffset);
    // 拖动时不能钻进盘子下面
    const plate = this.getPlate();
    const minY = plate.y + (inst.group.position.y-this._worldBounds(inst).min.y);
    if (target.y < minY) target.y = minY;
    const start=inst.group.position.clone(), end=start.clone().lerp(target,0.55);
    const steps=Math.min(256,Math.max(1,Math.ceil(start.distanceTo(end)/0.025)));
    const delta=end.sub(start).multiplyScalar(1/steps);
    for(let i=0;i<steps;i++) {
      inst.group.position.add(delta);
      if(this.Config.propCollide!==false) this.collideBody(this.getBody(),1/(60*steps));
      for(const other of this.list) if(other!==inst) this._pair(inst,other);
      this._decor(inst,1/(60*steps));
    }

    const moved = _v.copy(inst.group.position).sub(this.dragLast);
    if (moved.lengthSq() > 1e-8) {
      this.dragVel.lerp(moved.clone().multiplyScalar(60), 0.5);
    }
    this.dragLast.copy(inst.group.position);
  }

  endDrag() {
    const inst = this.dragging;
    this.dragging = null;
    if (!inst) return;
    inst.held = false;
    // 松手：把拖拽速度转成初速度（甩出去）
    inst.vel.copy(this.dragVel).clampLength(0, 22);
    inst.angVel.set(
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4,
    );
    inst.sleeping = false;
  }
}

const sharedImpactThreshold = 0.5;

export { PROP_STYLES };
