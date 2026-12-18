import * as THREE from 'three';

const COLUMNS = 49;
const ROWS = 23;
const BIND_V = .48;
const BAND_WIDTH = .085;
const FRONT_STEPS = 48;
const RETURN_STEPS = 10;
const BAND_POINTS = FRONT_STEPS + 1 + RETURN_STEPS * 2;
const CROSS_STEPS = 4;
const clamp = THREE.MathUtils.clamp;

function ribbonGeometry(lengthSteps, crossSteps = CROSS_STEPS) {
  const geometry = new THREE.BufferGeometry();
  const count = (lengthSteps + 1) * (crossSteps + 1);
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  const indices = [];
  const uv = geometry.attributes.uv;
  for (let i = 0; i <= lengthSteps; i++) {
    for (let j = 0; j <= crossSteps; j++) {
      uv.setXY(i * (crossSteps + 1) + j, i / lengthSteps, j / crossSteps);
      if (i < lengthSteps && j < crossSteps) {
        const a = i * (crossSteps + 1) + j;
        const b = a + crossSteps + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  geometry.setIndex(indices);
  return geometry;
}

/** A broad, cambered strip, rather than a tube or an inflated solid. */
function curvedRibbon(points, widthAt, { tail = false, twist = 0 } = {}) {
  const steps = tail ? 40 : 64;
  const geometry = ribbonGeometry(steps);
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), false, 'centripetal');
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const across = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    curve.getPointAt(t, point);
    curve.getTangentAt(t, tangent);
    across.set(-tangent.y, tangent.x, twist * Math.sin(Math.PI * t)).normalize();
    let width = widthAt(t);
    // A semicircular fabric end, with no cone or pointed stick silhouette.
    if (tail && t > .88) width *= Math.sqrt(Math.max(0, 1 - ((t - .88) / .12) ** 2));
    for (let j = 0; j <= CROSS_STEPS; j++) {
      const s = j / CROSS_STEPS * 2 - 1;
      const camber = (1 - s * s) * (tail ? .007 : .012) * Math.sin(Math.PI * t);
      position.setXYZ(i * (CROSS_STEPS + 1) + j,
        point.x + across.x * width * .5 * s,
        point.y + across.y * width * .5 * s,
        point.z + across.z * width * .5 * s + camber);
    }
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Softly bevelled central satin fold. */
function knotGeometry() {
  const geometry = new THREE.BoxGeometry(.096, .122, .084, 6, 6, 6);
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const inner = new THREE.Vector3(.028, .041, .022);
  const radius = .020;
  const direction = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const cx = clamp(x, -inner.x, inner.x);
    const cy = clamp(y, -inner.y, inner.y);
    const cz = clamp(z, -inner.z, inner.z);
    direction.set(x - cx, y - cy, z - cz).normalize();
    position.setXYZ(i, cx + radius * direction.x, cy + radius * direction.y, cz + radius * direction.z);
    normal.setXYZ(i, direction.x, direction.y, direction.z);
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A satin tieback for one curtain panel.
 *
 * update() takes the panel's 49-column × 23-row BufferGeometry after deformation,
 * openness (0 = closed, 1 = gathered), and side (-1 = left, +1 = right). Positions
 * must already be in room coordinates. Add group to the same untransformed parent
 * as the curtain mesh; copy any separate mesh translation to group.position.
 * All geometry is retained between updates. dispose() releases only our resources.
 */
export function createCurtainTieback() {
  const group = new THREE.Group();
  group.name = 'curtainSatinTieback';
  group.visible = false;
  const geometries = [];
  const materials = [];
  const makeMaterial = (color, roughness) => {
    const material = new THREE.MeshStandardNodeMaterial({
      color, roughness, metalness: .025, side: THREE.DoubleSide,
      transparent: true, opacity: 1,
    });
    materials.push(material);
    return material;
  };
  const bandMaterial = makeMaterial(0xd7a6b6, .39);
  const bowMaterial = makeMaterial(0xe8bdcc, .34);
  const knotMaterial = makeMaterial(0xdfafc1, .36);
  const addMesh = (geometry, material, parent = group) => {
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const bandGeometry = ribbonGeometry(BAND_POINTS - 1);
  bandGeometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
  const band = addMesh(bandGeometry, bandMaterial);
  band.name = 'satinWrapBand';
  band.frustumCulled = false;
  const bow = new THREE.Group();
  bow.name = 'foldedRibbonBow';
  group.add(bow);
  for (const direction of [-1, 1]) {
    const loop = curvedRibbon([
      [direction * .022, .016, .004],
      [direction * .125, .115, .016],
      [direction * .265, .137, .024],
      [direction * .310, .060, .047],
      [direction * .248, -.025, .081],
      [direction * .115, -.036, .075],
      [direction * .021, -.014, .017],
    ], t => .046 + .066 * Math.sin(Math.PI * t) ** .65, { twist: direction * .32 });
    addMesh(loop, bowMaterial, bow);
    const tail = curvedRibbon([
      [direction * .020, -.028, .009],
      [direction * .057, -.112, .026],
      [direction * .103, -.215, .054],
      [direction * .151, -.316, .029],
      [direction * .167, -.351, .035],
    ], t => .078 + .025 * Math.sin(Math.PI * t), { tail: true, twist: direction * .26 });
    addMesh(tail, bowMaterial, bow);
  }
  addMesh(knotGeometry(), knotMaterial, bow).position.z = .032;

  // Reuse the row samples and envelope. The upper hull spans the visible fold
  // crests, so the wrap touches the gathered cloth instead of diving into pleats.
  const samples = Array.from({ length: COLUMNS }, () => ({ x: 0, y: 0, z: 0 }));
  const hull = [];
  const points = Array.from({ length: BAND_POINTS }, () => new THREE.Vector3());
  const tangent = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const localUp = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let disposed = false;

  function yAt(x) {
    for (let i = 1; i < COLUMNS; i++) {
      if (x <= samples[i].x || i === COLUMNS - 1) {
        const a = samples[i - 1], b = samples[i];
        const t = clamp((x - a.x) / Math.max(1e-7, b.x - a.x), 0, 1);
        return a.y + (b.y - a.y) * t;
      }
    }
    return samples[0].y;
  }

  function frontAt(x) {
    for (let i = 1; i < hull.length; i++) {
      const a = hull[i - 1], b = hull[i];
      if (x <= b.x || i === hull.length - 1) {
        const t = clamp((x - a.x) / Math.max(1e-7, b.x - a.x), 0, 1);
        return a.z + (b.z - a.z) * t;
      }
    }
    return hull[0].z;
  }

  function update(geometry, openness, side = 1) {
    if (disposed) return;
    const open = clamp(Number(openness) || 0, 0, 1);
    const fade = THREE.MathUtils.smoothstep(open, .34, .70);
    const attribute = geometry?.getAttribute('position');
    group.visible = fade > .001 && attribute?.count >= COLUMNS * ROWS;
    if (!group.visible) return;
    for (const material of materials) material.opacity = fade;

    const row = BIND_V * (ROWS - 1);
    const rowA = Math.floor(row), rowB = Math.min(ROWS - 1, rowA + 1), f = row - rowA;
    let frontMaximum = -Infinity;
    for (let i = 0; i < COLUMNS; i++) {
      const a = rowA * COLUMNS + i, b = rowB * COLUMNS + i;
      const p = samples[i];
      p.x = attribute.getX(a) * (1 - f) + attribute.getX(b) * f;
      p.y = attribute.getY(a) * (1 - f) + attribute.getY(b) * f;
      p.z = attribute.getZ(a) * (1 - f) + attribute.getZ(b) * f;
      if (!Number.isFinite(p.x + p.y + p.z)) { group.visible = false; return; }
      frontMaximum = Math.max(frontMaximum, p.z);
    }
    samples.sort((a, b) => a.x - b.x);
    hull.length = 0;
    for (const p of samples) {
      while (hull.length >= 2) {
        const a = hull[hull.length - 2], b = hull[hull.length - 1];
        if ((b.x - a.x) * (p.z - b.z) - (b.z - a.z) * (p.x - b.x) < 0) break;
        hull.pop();
      }
      hull.push(p);
    }
    const left = samples[0].x, right = samples[COLUMNS - 1].x;
    if (right - left < 1e-5) { group.visible = false; return; }
    const clearance = .014;
    const radius = Math.min(.045, (right - left) * .09);
    let cursor = 0;
    for (let i = RETURN_STEPS; i > 0; i--) {
      const angle = Math.PI * i / RETURN_STEPS;
      points[cursor++].set(left - radius * Math.sin(angle), yAt(left),
        frontAt(left) + clearance - radius * (1 - Math.cos(angle)));
    }
    for (let i = 0; i <= FRONT_STEPS; i++) {
      const x = left + (right - left) * i / FRONT_STEPS;
      points[cursor++].set(x, yAt(x), frontAt(x) + clearance);
    }
    for (let i = 1; i <= RETURN_STEPS; i++) {
      const angle = Math.PI * i / RETURN_STEPS;
      points[cursor++].set(right + radius * Math.sin(angle), yAt(right),
        frontAt(right) + clearance - radius * (1 - Math.cos(angle)));
    }
    const position = bandGeometry.attributes.position;
    for (let i = 0; i < BAND_POINTS; i++) {
      const p = points[i];
      for (let j = 0; j <= CROSS_STEPS; j++) {
        const s = j / CROSS_STEPS * 2 - 1;
        position.setXYZ(i * (CROSS_STEPS + 1) + j,
          p.x, p.y + s * BAND_WIDTH * .5, p.z + .003 * (1 - s * s));
      }
    }
    position.needsUpdate = true;
    bandGeometry.computeVertexNormals();

    const center = (left + right) * .5;
    const span = Math.min(.12, (right - left) * .2);
    tangent.set(2 * span, yAt(center + span) - yAt(center - span),
      frontAt(center + span) - frontAt(center - span)).normalize();
    normal.crossVectors(tangent, up).normalize();
    localUp.crossVectors(normal, tangent).normalize();
    basis.makeBasis(tangent, localUp, normal);
    bow.quaternion.setFromRotationMatrix(basis);
    bow.position.set(center, yAt(center) + .012, frontMaximum + .050);
    const scale = .90 + .10 * open;
    bow.scale.set(scale, scale, scale);
    // A tiny mirrored droop keeps the two bows from looking mechanically stamped.
    bow.rotateZ((side < 0 ? -1 : 1) * .035);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    group.clear();
  }

  return { group, update, dispose };
}
