// Photon tracing runs off the animation thread; this module owns rendering only.
import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { CausticEngine } from './caustics-engine.js';
import { normalMapSnapshot, opticalTopology } from './caustics.surface.js';

const srgb = x => x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

export class CausticPass {
  constructor(opts = {}) {
    this.res = Math.max(24, Math.floor(opts.resolution ?? 96));
    this.samples = Math.max(200, Math.floor(opts.samples ?? 1400));
    this.plateRadius = Math.max(.01, opts.plateRadius ?? 3.35);
    // Fixed display gain, independent of the current peak and photon count.
    this.exposure = Math.max(0, opts.exposure ?? 2.4);
    this.mesh = new THREE.Group();
    this.mesh.name = 'Refracted light receivers';
    this.mesh.visible = false;
    this.receivers = {};
    for (const kind of ['plate', 'floor']) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = this.res;
      const ctx = canvas.getContext('2d');
      const texture = linearMipmap(new THREE.CanvasTexture(canvas));
      texture.colorSpace = THREE.SRGBColorSpace;
      linearMipmap(texture);
      const material = new THREE.MeshBasicMaterial({
        map:texture, transparent:true, blending:THREE.AdditiveBlending,
        depthWrite:false, depthTest:true, side:THREE.FrontSide,
        opacity:1, toneMapped:false, polygonOffset:true,
        polygonOffsetFactor:-1, polygonOffsetUnits:-1,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1,1), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      mesh.visible = false;
      this.mesh.add(mesh);
      this.receivers[kind] = {mesh, material, texture, canvas, ctx,
        image:ctx.createImageData(this.res,this.res)};
    }
    // Preserve historical plate texture accessors while mesh stays the group.
    const plateReceiver=this.receivers.plate;
    for (const key of ['material','texture','canvas','ctx','image']) this[key]=plateReceiver[key];
    this.plateMesh = this.receivers.plate.mesh;
    this.floorMesh = this.receivers.floor.mesh;
    this.accum = new Float32Array(this.res*this.res);
    this.lastHits = this.traceCount = this.cacheHits = this.lastTraceMs = 0;
    this.smoothPeak = this._lastSum = 0;
    this.stats = null;
    this.normalJitter = 0; // Surface normals, not arbitrary noise, steer photons.
    this._normalMatrix = new THREE.Matrix3();
    this._plateCenter = new THREE.Vector3();
    this._lastTraceAt = -Infinity;
    this._revision = this._jobId = this._topology = 0;
    this._enabled = true;
    this._busy = false;
    this._outputVisible = false;
    this._worker = null;
    this.workerStatus = opts.worker === false ? 'disabled' : 'starting';
    if (opts.worker !== false && typeof Worker !== 'undefined') {
      try {
        this._worker = new Worker(new URL('./caustics.worker.js', import.meta.url), {type:'module'});
        this.workerStatus = 'worker';
        this._worker.onmessage = event => this._complete(event.data);
        this._worker.onerror = () => this._fallback();
      } catch { this._fallback(); }
    } else this._fallback();
  }

  _fallback() {
    this._worker?.terminate();
    this._worker = null;
    this._engine = new CausticEngine();
    this.workerStatus = 'main-thread fallback';
    this._busy = false;
    this._cachedInput = null;
    this._geometry = null;
    this._sentNormalMapKey = null;
  }

  setEnabled(enabled) {
    if (this._enabled !== enabled) { this._revision++; this._cachedInput = null; }
    this._enabled = enabled;
    if (!enabled) {
      this.mesh.visible = false;
      this._outputVisible = false;
    }
  }

  /** 记下「这一版顶点缓冲已经逐元素比过」的标记（属性对象 + version）。 */
  _markGeometryVersions(pAttr, nAttr, color) {
    this._cachePosAttr = pAttr;
    this._cacheNrmAttr = nAttr;
    this._cacheColAttr = color;
    this._cachePosVer = pAttr ? pAttr.version : -1;
    this._cacheNrmVer = nAttr ? nAttr.version : -1;
    this._cacheColVer = color ? color.version : -1;
  }

  /**
   * 顶点缓冲有没有变。先用「属性对象 + version」做一级判断：
   * 写顶点的一方一定会把 needsUpdate 置 true（version 随之 +1），只要版本号
   * 没动，就说明自上次逐元素比较之后没人写过缓冲，结果必然是「没变」——
   * 于是可以整段跳过逐元素的 p/n/color 比较（这正是每帧最贵的一段）。
   * 版本号动了才退回原来的逐元素比较，判定结果与原实现完全一致。
   */
  _geometryUnchanged(mesh) {
    const geometry = mesh.geometry;
    const pAttr = geometry.attributes.position;
    const nAttr = geometry.attributes.normal;
    const color = mesh.material?.vertexColors ? geometry.attributes.color : null;
    const materialColor = mesh.material?.color;
    if (pAttr === this._cachePosAttr && nAttr === this._cacheNrmAttr && color === this._cacheColAttr &&
        pAttr.version === this._cachePosVer && (nAttr ? nAttr.version : -1) === this._cacheNrmVer &&
        (color ? color.version : -1) === this._cacheColVer &&
        (!materialColor || (materialColor.r === this._materialColorR &&
          materialColor.g === this._materialColorG && materialColor.b === this._materialColorB))) {
      return true;
    }
    const p = pAttr.array, n = nAttr?.array;
    if (p.length !== this._cachedPositions?.length || (n?.length??0) !== (this._cachedNormals?.length??0)) return false;
    for (let i=0;i<p.length;i++) if (p[i]!==this._cachedPositions[i]) return false;
    if (n) for (let i=0;i<n.length;i++) if (n[i]!==this._cachedNormals[i]) return false;
    if ((color?.count ?? 0) * 3 !== (this._cachedColors?.length ?? 0)) return false;
    if (materialColor && (materialColor.r!==this._materialColorR || materialColor.g!==this._materialColorG || materialColor.b!==this._materialColorB)) return false;
    if (color) for (let i=0;i<color.count;i++) {
      if (color.getX(i)!==this._cachedColors[i*3] || color.getY(i)!==this._cachedColors[i*3+1] || color.getZ(i)!==this._cachedColors[i*3+2]) return false;
    }
    this._markGeometryVersions(pAttr, nAttr, color);
    return true;
  }

  _complete(message) {
    if (message.id !== this._activeId) return;
    this._busy = false;
    if (message.error) { this._fallback(); return; }
    this._positionBuffer = message.positions;
    this._normalBuffer = message.normals;
    this._colorBuffer = message.colors;
    if (!this._enabled || message.revision !== this._revision) return;
    const result = message.result;
    this.lastTraceMs = result.traceMs;
    this.traceCount++;
    this.stats = {...result.stats, worker:this.workerStatus==='worker',
      roundTripMs:performance.now()-this._sentAt, uploadMs:0};
    this.lastHits = this.stats.hits;
    this._lastSum = this.stats.receivedEnergy ?? 0;
    this.smoothPeak = 0;
    const start = performance.now();
    this.accum.fill(0);
    for (const receiver of Object.values(this.receivers)) {
      receiver.mesh.visible=false;
      receiver.stats={hits:0,energy:0,peak:0,centroid:null,peakPosition:null,litArea:0,peakToLitMean:0};
    }
    for (const target of result.targets) {
      const receiver = this.receivers[target.kind], data = receiver.image.data;
      const radiance = target.radiance;
      for (let i=0;i<this.res*this.res;i++) {
        const r=radiance[i*3], g=radiance[i*3+1], b=radiance[i*3+2];
        const lum=.2126*r+.7152*g+.0722*b;
        this.accum[i]+=lum;
        const j=i*4;
        // Fixed exposure preserves changes in transmitted energy. Never divide
        // by the current peak: a dim material must produce a dimmer caustic.
        data[j]=Math.round(255*srgb(1-Math.exp(-r*this.exposure)));
        data[j+1]=Math.round(255*srgb(1-Math.exp(-g*this.exposure)));
        data[j+2]=Math.round(255*srgb(1-Math.exp(-b*this.exposure)));
        data[j+3]=lum>0?255:0;
      }
      receiver.ctx.putImageData(receiver.image,0,0);
      receiver.texture.needsUpdate = true;
      receiver.mesh.position.set(target.minX+target.width/2,target.y+.003,target.minZ+target.depth/2);
      receiver.mesh.scale.set(target.width,target.depth,1);
      receiver.mesh.visible = target.hits>0 && target.sum>0;
      receiver.stats = {hits:target.hits,energy:target.sum,peak:target.peak,centroid:target.centroid,
        peakPosition:target.peakPosition,litArea:target.litArea,peakToLitMean:target.peakToLitMean,spotVariance:target.spotVariance};
      this.smoothPeak=Math.max(this.smoothPeak,target.peak);
    }
    this.stats.uploadMs=performance.now()-start;
    this.mesh.visible=this._outputVisible=Object.values(this.receivers).some(r=>r.mesh.visible);
  }

  /** One snapshot in flight. Calls during tracing only observe the newest state;
   * the next animation update submits that state, never a queued old frame. */
  update({body,plate,lightPos,tint,transmission,ior=1.35,absorbDistance=.55,
    plateTop,plateBottom,floorY, floorBounds,lightIntensity=1,lightColor=null,apertures=null,minInterval=.05,budgetFraction=.35}) {
    const mesh=body?.physicsData?.find(d=>!d.isFace&&!d.isDeco)?.mesh;
    if (!mesh||!lightPos||!(transmission>0)||!(lightIntensity>0)) {this.setEnabled(false);return false;}
    this.setEnabled(true);
    mesh.updateWorldMatrix(true,false);
    if (plate) plate.getWorldPosition(this._plateCenter); else this._plateCenter.set(0,0,0);
    const center=this._plateCenter;
    const plateVisible=Boolean(plate&&plate.visible!==false);
    const top=Number.isFinite(plateTop)?plateTop:center.y;
    const bottom=Number.isFinite(plateBottom)?plateBottom:top-(plate?.geometry?.parameters?.height??.2)*Math.abs(plate?.scale?.y??1);
    const radius=this.plateRadius*Math.max(Math.abs(plate?.scale?.x??1),Math.abs(plate?.scale?.z??1));
    const bounds=floorBounds??{minX:-9,maxX:9,minZ:-7,maxZ:9};
    const normalMap = normalMapSnapshot(mesh.material);
    const uv = mesh.geometry.attributes.uv, opticalPart = mesh.geometry.attributes.opticalPart;
    const color = mesh.material?.vertexColors ? mesh.geometry.attributes.color : null;
    const surfaceInput=[uv,uv?.version,opticalPart,opticalPart?.version,color,color?.version,color?.array,...(mesh.material?.color ? [mesh.material.color.r,mesh.material.color.g,mesh.material.color.b] : []),normalMap?.key,
      normalMap?.wrapS,normalMap?.wrapT,normalMap?.flipY,...(normalMap?.matrix??[]),...(normalMap?.scale??[])];
    const apertureKey=JSON.stringify(apertures);
    const input=[apertureKey,mesh,mesh.geometry,mesh.geometry.attributes.position,mesh.geometry.index,
      mesh.geometry.index?.version,this.samples,this.res,radius,plateVisible,center.x,center.z,top,bottom,
      floorY,bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ,lightPos.x,lightPos.y,lightPos.z,
      tint?.r,tint?.g,tint?.b,transmission,ior,absorbDistance,lightIntensity,lightColor?.r,lightColor?.g,lightColor?.b,...surfaceInput];
    // Continuous motion displays its latest completed snapshot. Only topology,
    // material and receiver visibility changes invalidate an in-flight result;
    // invalidating on every moving lamp/plate frame would starve the output.
    const revisionInput=[apertureKey,mesh,mesh.geometry,mesh.geometry.attributes.position,mesh.geometry.index,
      mesh.geometry.index?.version,plateVisible,transmission,ior,absorbDistance,
      tint?.r,tint?.g,tint?.b,lightIntensity,lightColor?.r,lightColor?.g,lightColor?.b,...surfaceInput];
    if (!equal(revisionInput,this._observedInput)) {
      this._observedInput=revisionInput;
      this._revision++;
      if (this._busy) {this.mesh.visible=false;this._outputVisible=false;}
    }
    if (this._busy) return false;
    const same=equal(input,this._cachedInput)&&equal(mesh.matrixWorld.elements,this._cachedMatrix);
    if (same&&this._geometryUnchanged(mesh)) {this.cacheHits++;this.mesh.visible=this._outputVisible;return false;}
    const now=performance.now();
    // Worker time does not consume animation time. Only the synchronous fallback
    // uses the older CPU budget fraction to protect responsiveness.
    const interval=this._worker?Math.max(50,minInterval*1000):Math.max(minInterval*1000,this.lastTraceMs/Math.max(.05,budgetFraction));
    if (equal(revisionInput,this._cachedRevisionInput)&&now-this._lastTraceAt<interval) return false;
    const geometry=mesh.geometry, p=geometry.attributes.position, n=geometry.attributes.normal;
    const topologyChanged=this._geometry!==geometry||this._position!==p||this._index!==geometry.index||this._indexVersion!==geometry.index?.version||
      this._uv!==uv||this._uvVersion!==uv?.version||this._opticalPart!==opticalPart||this._opticalPartVersion!==opticalPart?.version||
      this._color!==color||this._colorVersion!==color?.version||this._vertexColors!==mesh.material?.vertexColors||
      this._materialColorR!==mesh.material?.color?.r||this._materialColorG!==mesh.material?.color?.g||this._materialColorB!==mesh.material?.color?.b;
    if (topologyChanged) {this._geometry=geometry;this._position=p;this._index=geometry.index;this._indexVersion=geometry.index?.version;
      this._uv=uv;this._uvVersion=uv?.version;this._opticalPart=opticalPart;this._opticalPartVersion=opticalPart?.version;
      this._color=color;this._colorVersion=color?.version;this._vertexColors=mesh.material?.vertexColors;
      this._materialColorR=mesh.material?.color?.r;this._materialColorG=mesh.material?.color?.g;this._materialColorB=mesh.material?.color?.b;this._topology++;}
    const positions=this._positionBuffer?.length===p.array.length?this._positionBuffer:new Float32Array(p.array.length);
    positions.set(p.array);
    const normals=n?(this._normalBuffer?.length===n.array.length?this._normalBuffer:new Float32Array(n.array.length)):null;
    if(normals)normals.set(n.array);
    const colors=color?(this._colorBuffer?.length===color.array.length?this._colorBuffer:new Float32Array(color.array.length)):null;
    if(colors)colors.set(color.array);
    this._positionBuffer=this._normalBuffer=this._colorBuffer=null;
    this._normalMatrix.getNormalMatrix(mesh.matrixWorld);
    const optical = topologyChanged ? opticalTopology(geometry) : null;
    // Texture pixels cross to the worker once per upload. Small sampling settings
    // still accompany every snapshot so rotation/strength changes take effect.
    const mapState = normalMap ? {...normalMap} : null;
    if (this._worker && mapState && mapState.key === this._sentNormalMapKey) delete mapState.data;
    const state={positions,normals,colors,vertexColors:Boolean(color),materialColor:mesh.material?.color?{r:mesh.material.color.r,g:mesh.material.color.g,b:mesh.material.color.b}:null,indices:optical?.indices??null,uvs:optical?.uvs??null,
      triangleParts:optical?.triangleParts??null,normalMap:mapState,
      topology:this._topology,matrix:Array.from(mesh.matrixWorld.elements),normalMatrix:Array.from(this._normalMatrix.elements),
      plateVisible,plateX:center.x,plateZ:center.z,plateTop:top,plateBottom:bottom,plateRadius:radius,
      floorY,floorBounds:bounds,apertures,lightPos:{x:lightPos.x,y:lightPos.y,z:lightPos.z},
      tint:{r:tint?.r??1,g:tint?.g??1,b:tint?.b??1},lightColor:lightColor?{r:lightColor.r,g:lightColor.g,b:lightColor.b}:null,
      transmission,ior,absorbDistance,lightIntensity,samples:this.samples,res:this.res};
    this._cachedInput=input;this._cachedMatrix=state.matrix;this._cachedRevisionInput=revisionInput;
    if(this._cachedPositions?.length!==positions.length)this._cachedPositions=new Float32Array(positions.length);
    this._cachedPositions.set(positions);
     if(colors){if(this._cachedColors?.length!==colors.length)this._cachedColors=new Float32Array(colors.length);this._cachedColors.set(colors);}else this._cachedColors=null;
    if(normals){if(this._cachedNormals?.length!==normals.length)this._cachedNormals=new Float32Array(normals.length);this._cachedNormals.set(normals);}else this._cachedNormals=null;
    // 这四行刚把当前顶点缓冲整体抄进了对比基准，顺手记下这时的属性与 version：
    // 下一次 _geometryUnchanged 只要看到版本号没变，就能直接判定「没变」。
    this._markGeometryVersions(p, n, color);
    this._lastTraceAt=now;this._sentAt=now;this._busy=true;
    const message={id:++this._jobId,revision:this._revision,state};this._activeId=message.id;
    if(this._worker){
      const transfer=[positions.buffer];if(normals)transfer.push(normals.buffer);if(colors)transfer.push(colors.buffer);
      for(const data of [state.indices,state.uvs,state.triangleParts])if(data)transfer.push(data.buffer);
      this._worker.postMessage(message,transfer);
      this._sentNormalMapKey=normalMap?.key??null;
    }
    else {this._complete({...message,result:this._engine.trace(state),positions,normals,colors});}
    return true;
  }

  dispose(){this.setEnabled(false);this._worker?.terminate();for(const r of Object.values(this.receivers)){r.mesh.geometry.dispose();r.material.dispose();r.texture.dispose();}}
}
