// Photon tracing runs off the animation thread; this module owns rendering only.
import * as THREE from 'three';
import { CausticEngine } from './caustics-engine.js';

const srgb = x => x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

export class CausticPass {
  constructor(opts = {}) {
    this.res = Math.max(24, Math.floor(opts.resolution ?? 96));
    this.samples = Math.max(200, Math.floor(opts.samples ?? 1400));
    this.plateRadius = Math.max(.01, opts.plateRadius ?? 3.35);
    this.mesh = new THREE.Group();
    this.mesh.name = 'Refracted light receivers';
    this.mesh.visible = false;
    this.receivers = {};
    for (const kind of ['plate', 'floor']) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = this.res;
      const ctx = canvas.getContext('2d');
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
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
  }

  setEnabled(enabled) {
    if (this._enabled !== enabled) { this._revision++; this._cachedInput = null; }
    this._enabled = enabled;
    if (!enabled) {
      this.mesh.visible = false;
      this._outputVisible = false;
    }
  }

  _geometryUnchanged(mesh) {
    const p = mesh.geometry.attributes.position.array, n = mesh.geometry.attributes.normal?.array;
    if (p.length !== this._cachedPositions?.length || (n?.length??0) !== (this._cachedNormals?.length??0)) return false;
    for (let i=0;i<p.length;i++) if (p[i]!==this._cachedPositions[i]) return false;
    if (n) for (let i=0;i<n.length;i++) if (n[i]!==this._cachedNormals[i]) return false;
    return true;
  }

  _complete(message) {
    if (message.id !== this._activeId) return;
    this._busy = false;
    if (message.error) { this._fallback(); return; }
    this._positionBuffer = message.positions;
    this._normalBuffer = message.normals;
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
        data[j]=Math.round(255*srgb(.9*(1-Math.exp(-r*.9))));
        data[j+1]=Math.round(255*srgb(.9*(1-Math.exp(-g*.9))));
        data[j+2]=Math.round(255*srgb(.9*(1-Math.exp(-b*.9))));
        data[j+3]=lum>0?255:0;
      }
      receiver.ctx.putImageData(receiver.image,0,0);
      receiver.texture.needsUpdate = true;
      receiver.mesh.position.set(target.minX+target.width/2,target.y+.003,target.minZ+target.depth/2);
      receiver.mesh.scale.set(target.width,target.depth,1);
      receiver.mesh.visible = target.hits>0 && target.sum>0;
      receiver.stats = {hits:target.hits,energy:target.sum,peak:target.peak,centroid:target.centroid,
        peakPosition:target.peakPosition,litArea:target.litArea,peakToLitMean:target.peakToLitMean};
      this.smoothPeak=Math.max(this.smoothPeak,target.peak);
    }
    this.stats.uploadMs=performance.now()-start;
    this.mesh.visible=this._outputVisible=Object.values(this.receivers).some(r=>r.mesh.visible);
  }

  /** One snapshot in flight. Calls during tracing only observe the newest state;
   * the next animation update submits that state, never a queued old frame. */
  update({body,plate,lightPos,tint,transmission,ior=1.35,absorbDistance=.55,
    plateTop,plateBottom,floorY, floorBounds,lightIntensity=1,lightColor=null,minInterval=.05,budgetFraction=.35}) {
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
    const input=[mesh,mesh.geometry,mesh.geometry.attributes.position,mesh.geometry.index,
      mesh.geometry.index?.version,this.samples,this.res,radius,plateVisible,center.x,center.z,top,bottom,
      floorY,bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ,lightPos.x,lightPos.y,lightPos.z,
      tint?.r,tint?.g,tint?.b,transmission,ior,absorbDistance,lightIntensity,lightColor?.r,lightColor?.g,lightColor?.b];
    // Continuous motion displays its latest completed snapshot. Only topology,
    // material and receiver visibility changes invalidate an in-flight result;
    // invalidating on every moving lamp/plate frame would starve the output.
    const revisionInput=[mesh,mesh.geometry,mesh.geometry.attributes.position,mesh.geometry.index,
      mesh.geometry.index?.version,plateVisible,transmission,ior,absorbDistance,
      tint?.r,tint?.g,tint?.b,lightIntensity,lightColor?.r,lightColor?.g,lightColor?.b];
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
    const topologyChanged=this._geometry!==geometry||this._position!==p||this._index!==geometry.index||this._indexVersion!==geometry.index?.version;
    if (topologyChanged) {this._geometry=geometry;this._position=p;this._index=geometry.index;this._indexVersion=geometry.index?.version;this._topology++;}
    const positions=this._positionBuffer?.length===p.array.length?this._positionBuffer:new Float32Array(p.array.length);
    positions.set(p.array);
    const normals=n?(this._normalBuffer?.length===n.array.length?this._normalBuffer:new Float32Array(n.array.length)):null;
    if(normals)normals.set(n.array);
    this._positionBuffer=this._normalBuffer=null;
    this._normalMatrix.getNormalMatrix(mesh.matrixWorld);
    const state={positions,normals,indices:topologyChanged&&geometry.index?new Uint32Array(geometry.index.array):null,
      topology:this._topology,matrix:Array.from(mesh.matrixWorld.elements),normalMatrix:Array.from(this._normalMatrix.elements),
      plateVisible,plateX:center.x,plateZ:center.z,plateTop:top,plateBottom:bottom,plateRadius:radius,
      floorY,floorBounds:bounds,lightPos:{x:lightPos.x,y:lightPos.y,z:lightPos.z},
      tint:{r:tint?.r??1,g:tint?.g??1,b:tint?.b??1},lightColor:lightColor?{r:lightColor.r,g:lightColor.g,b:lightColor.b}:null,
      transmission,ior,absorbDistance,lightIntensity,samples:this.samples,res:this.res};
    this._cachedInput=input;this._cachedMatrix=state.matrix;this._cachedRevisionInput=revisionInput;
    if(this._cachedPositions?.length!==positions.length)this._cachedPositions=new Float32Array(positions.length);
    this._cachedPositions.set(positions);
    if(normals){if(this._cachedNormals?.length!==normals.length)this._cachedNormals=new Float32Array(normals.length);this._cachedNormals.set(normals);}else this._cachedNormals=null;
    this._lastTraceAt=now;this._sentAt=now;this._busy=true;
    const message={id:++this._jobId,revision:this._revision,state};this._activeId=message.id;
    if(this._worker){const transfer=[positions.buffer];if(normals)transfer.push(normals.buffer);if(state.indices)transfer.push(state.indices.buffer);this._worker.postMessage(message,transfer);}
    else {this._complete({...message,result:this._engine.trace(state),positions,normals});}
    return true;
  }

  dispose(){this.setEnabled(false);this._worker?.terminate();for(const r of Object.values(this.receivers)){r.mesh.geometry.dispose();r.material.dispose();r.texture.dispose();}}
}
