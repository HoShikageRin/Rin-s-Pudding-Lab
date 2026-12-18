// CPU snapshots of the same tangent-space data used by the visible material.
// Decode once per texture upload; deformation snapshots only carry a small key.
const pixels = new WeakMap();
export function normalMapSnapshot(material) {
  const texture = material?.normalMap;
  if (!texture || (material.normalScale?.x === 0 && material.normalScale?.y === 0)) return null;
  const image = texture.image;
  const width = image?.width || image?.videoWidth, height = image?.height || image?.videoHeight;
  if (!width || !height) return null;
  let cached = pixels.get(texture);
  if (!cached || cached.version !== texture.version || cached.image !== image) {
    let data;
    if (image.data?.length === width * height * 4 && image.data.BYTES_PER_ELEMENT === 1) data = new Uint8ClampedArray(image.data);
    else {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      try {ctx.drawImage(image,0,0); data=ctx.getImageData(0,0,width,height).data;}
      catch {return null;} // An unreadable external texture cannot be sampled on CPU.
    }
    cached = {image,version:texture.version,data,width,height}; pixels.set(texture,cached);
  }
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  const scale = material.normalScale;
  return {key:texture.uuid + ':' + texture.version,data:cached.data,width,height,
    version:texture.version,matrix:Array.from(texture.matrix.elements),
    wrapS:texture.wrapS,wrapT:texture.wrapT,flipY:texture.flipY,
    scale:[scale?.x??1,scale?.y??1]};
}

// Inner-ear colour patches decorate a closed ear shell; they are not an optical
// interface. Keep every closed outer shell, with a separate medium part ID.
export function opticalTopology(geometry) {
  const position = geometry.attributes.position, index = geometry.index;
  const count = index ? index.count : position.count;
  const part = geometry.attributes.opticalPart;
  const indices=[], parts=[];
  for(let i=0;i<count;i+=3) {
    const a=index?index.getX(i):i, b=index?index.getX(i+1):i+1, c=index?index.getX(i+2):i+2;
    if(part && (part.getX(a)<0 || part.getX(b)<0 || part.getX(c)<0)) continue;
    indices.push(a,b,c); parts.push(part?part.getX(a):0);
  }
  return {indices:new Uint32Array(indices),triangleParts:new Int16Array(parts),
    uvs:geometry.attributes.uv ? new Float32Array(geometry.attributes.uv.array) : null};
}
