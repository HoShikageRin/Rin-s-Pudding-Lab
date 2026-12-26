/**
 * A small reading nook and tidy basket: everyday belongings around the room edge.
 * The reading table carries a child's crayon drawing on its paper sheet, with the
 * crayons left scattered around it.
 */
import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROOM } from './scene.room.config.js';
import { addWallSweets } from './scene.wall.sweets.js';

const DRAWING_FILE = 'kids-drawing-bear.webp';
// The original artwork is 1792 × 1344, so the sheet keeps a true 4:3 ratio and the
// print is laid on it without stretching (UVs still span the whole image).
const SHEET_W = 0.60, SHEET_D = 0.45;

export async function buildLivedInRoom({ basePath = './assets/textures/', anisotropy = 8 } = {}) {
  const group = new THREE.Group();
  group.name = 'roomEverydayBelongings';
  const parts = [], items = [];
  const cream = 0xffeed8, mint = 0xc0ddcf, rose = 0xe9b7c8, ink = 0xb398b2, paper = 0xfff8e9;
  let placement = new THREE.Matrix4();
  // `frame` is an optional extra matrix between the item placement and the part
  // (used for sub-assemblies such as one sock of a pair).
  function part(geometry, color, position = [0, 0, 0], scale = [1, 1, 1], rotation = [0, 0, 0], frame = null) {
    const local = new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(...scale));
    if (frame) local.premultiply(frame);
    geometry.applyMatrix4(local.premultiply(placement));
    const c = new THREE.Color(color), colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const result = geometry.index ? geometry.toNonIndexed() : geometry;
    if (result !== geometry) geometry.dispose();
    parts.push(result);
  }
  const box = (w, h, d, radius = 0.035) => new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w / 3, h / 3, d / 3));
  function item(name, position, yaw, build, options = {}) {
    const support = options.support === 'wall' ? 'wall' : 'floor';
    placement = new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
    const first = parts.length;
    build();
    const bounds = new THREE.Box3(), p = new THREE.Vector3();
    for (const geo of parts.slice(first)) { const a = geo.attributes.position; for (let i = 0; i < a.count; i++) bounds.expandByPoint(p.fromBufferAttribute(a, i)); }
    const wallGap = options.wall === 'left' ? bounds.min.x + ROOM.halfX
      : options.wall === 'right' ? ROOM.halfX - bounds.max.x
      : options.wall === 'front' ? ROOM.frontZ - bounds.max.z : bounds.min.z - ROOM.backZ;
    items.push({ name, min: bounds.min.toArray(), max: bounds.max.toArray(), support, floorGap: bounds.min.y - ROOM.floorY, wallGap });
  }
  // A local frame for sub-assemblies, so each object can be turned on its own.
  const frame = (x, y, z, yaw) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1));

  // This wall-side gap lies between the existing plant and doughnut cushion.
  const tablePosition = [-7.75, ROOM.floorY, 0.8], tableYaw = -0.12;
  const sheetLocal = [-0.14, 0.7074, -0.02], sheetYaw = -0.06;
  item('readingTableWithDrawing', tablePosition, tableYaw, () => {
    part(box(1.30, 0.10, 0.90, 0.045), mint, [0, 0.65, 0]);
    for (const x of [-0.48, 0.48]) for (const z of [-0.29, 0.29]) part(box(0.11, 0.60, 0.11), cream, [x, 0.30, z]);
    // The drawing paper itself is a separate mesh below (paper material), so its
    // thickness stays matte instead of inheriting the batch's glossier finish.
    // A soft tape strip holds the top-left corner down, so the sheet reads as fixed.
    const sheet = frame(sheetLocal[0], 0.70, sheetLocal[2], sheetYaw);
    part(box(0.115, 0.004, 0.052, 0.002), 0xf7e3c8, [-SHEET_W / 2 + 0.05, 0.0076, SHEET_D / 2 - 0.035], [1, 1, 1], [0, 0.32, 0], sheet);
    // Five crayons lie where a small hand left them; none of them crosses the paper.
    const crayons = [
      [-0.02, 0.335, 0.34, 0xe8919f],
      [0.30, 0.280, -0.50, 0xf2c776],
      [-0.40, 0.280, -0.92, 0x9fd3b8],
      [0.24, -0.300, 0.18, 0x9db9dd],
      [-0.50, -0.140, 1.22, 0xc0a3d8],
    ];
    for (const [x, z, yaw, color] of crayons) {
      const f = frame(x, 0.7115, z, yaw);
      // Body, a paper wrapper band, then the sharpened tip; the whole crayon rests on the table.
      part(new THREE.CylinderGeometry(0.0112, 0.0112, 0.215, 10), color, [0, 0, 0], [1, 1, 1], [0, 0, Math.PI / 2], f);
      part(new THREE.CylinderGeometry(0.0119, 0.0119, 0.138, 10), cream, [0.018, 0, 0], [1, 1, 1], [0, 0, Math.PI / 2], f);
      part(new THREE.ConeGeometry(0.0112, 0.034, 10), color, [0.1245, 0, 0], [1, 1, 1], [0, 0, -Math.PI / 2], f);
    }
    // Rounded saucer and hollow ceramic cup, with a small tea surface inside its rim.
    part(new THREE.SphereGeometry(1, 20, 10), cream, [0.43, 0.721, 0], [0.17, 0.021, 0.17]);
    const profile = [new THREE.Vector2(0, 0), new THREE.Vector2(0.075, 0), new THREE.Vector2(0.09, 0.025), new THREE.Vector2(0.10, 0.16), new THREE.Vector2(0.098, 0.175), new THREE.Vector2(0.083, 0.175), new THREE.Vector2(0.077, 0.035), new THREE.Vector2(0, 0.035)];
    part(new THREE.LatheGeometry(profile, 24), rose, [0.43, 0.742, 0]);
    part(new THREE.TorusGeometry(0.054, 0.014, 8, 16), rose, [0.543, 0.84, 0]);
    part(new THREE.CircleGeometry(0.083, 24), 0xa7764e, [0.43, 0.88, 0], [1, 1, 1], [-Math.PI / 2, 0, 0]);
  });

  // The front wall has no furniture here; a basket and slippers stay out of the central play area.
  item('wovenBasketWithLinen', [5.7, ROOM.floorY, 7.85], 0.15, () => {
    part(new THREE.CylinderGeometry(0.42, 0.34, 0.09, 24), 0xd9bd99, [0, 0.045, 0]);
    const wall = [new THREE.Vector2(0.34, 0.07), new THREE.Vector2(0.44, 0.58), new THREE.Vector2(0.445, 0.62), new THREE.Vector2(0.40, 0.62), new THREE.Vector2(0.30, 0.08)];
    part(new THREE.LatheGeometry(wall, 32), 0xdfc7a8);
    for (let row = 0; row < 7; row++) {
      const y = 0.12 + row * 0.075, r = 0.35 + (y - 0.07) * 0.18;
      part(new THREE.TorusGeometry(r, 0.014, 6, 32), 0xc6a986, [0, y, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    }
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      part(new THREE.CapsuleGeometry(0.009, 0.48, 2, 6), 0xefdab9, [Math.sin(a) * 0.397, 0.345, Math.cos(a) * 0.397], [1, 1, 1], [Math.cos(a) * 0.17, 0, -Math.sin(a) * 0.17]);
    }
    // Folded cloth fills the basket and overlaps its rim, rather than hovering over an empty bowl.
    part(box(0.56, 0.24, 0.48, 0.075), mint, [0, 0.54, 0]);
    part(box(0.40, 0.20, 0.40, 0.065), 0xf0ccd8, [-0.03, 0.71, 0.015], [1, 1, 1], [0.08, 0, -0.12]);
    for (const z of [-0.105, 0, 0.105]) {
      const stripe = new THREE.Vector3(0, 0.098, z).applyEuler(new THREE.Euler(0.08, 0, -0.12)).add(new THREE.Vector3(-0.03, 0.71, 0.015));
      part(box(0.28, 0.004, 0.015, 0.001), cream, stripe.toArray(), [1, 1, 1], [0.08, 0, -0.12]);
    }
  });
  item('softSlippers', [4.55, ROOM.floorY, 7.85], 0.22, () => {
    for (const side of [-1, 1]) {
      const x = side * 0.19;
      part(new THREE.SphereGeometry(1, 20, 10), cream, [x, 0.045, 0], [0.135, 0.045, 0.29]);
      part(new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), rose, [x, 0.065, -0.11], [0.132, 0.14, 0.17]);
      part(new THREE.SphereGeometry(1, 16, 8), 0xc5a0b3, [x, 0.083, 0.10], [0.084, 0.016, 0.11]);
    }
  });

  // A useful writing corner beside the front wall, away from the existing toy cluster.
  item('writingConsoleWithLampAndMail', [0.4, ROOM.floorY, 8.05], 0, () => {
    part(box(1.9, 0.10, 0.70, 0.045), cream, [0, 1.02, 0]);
    for (const x of [-0.78, 0.78]) for (const z of [-0.23, 0.23]) part(box(0.105, 0.97, 0.105), 0xd6bcae, [x, 0.485, z]);
    part(box(1.55, 0.23, 0.48), rose, [0, 0.86, 0.04]);
    for (const x of [-0.4, 0.4]) part(new THREE.SphereGeometry(0.035, 10, 6), cream, [x, 0.86, -0.208], [1, 1, 0.55]);
    // A closed cream shade and rounded base make a lamp, without adding another light.
    part(new THREE.SphereGeometry(1, 20, 10), mint, [-0.57, 1.10, 0], [0.19, 0.03, 0.19]);
    part(new THREE.CylinderGeometry(0.022, 0.022, 0.40, 12), 0xc4a4b4, [-0.57, 1.31, 0]);
    part(new THREE.CylinderGeometry(0.14, 0.25, 0.29, 24), cream, [-0.57, 1.60, 0]);
    part(new THREE.TorusGeometry(0.248, 0.012, 6, 24), rose, [-0.57, 1.456, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    // Two envelopes rest on the console with shallow flap seams.
    for (const [x, z, yaw] of [[0.02, -0.02, -0.13], [0.08, 0.02, 0.15]]) {
      part(box(0.43, 0.018, 0.27, 0.009), paper, [x, 1.08 + (yaw > 0 ? 0.019 : 0), z], [1, 1, 1], [0, yaw, 0]);
    }
    for (const side of [-1, 1]) part(new THREE.CylinderGeometry(0.003, 0.003, 0.22, 6), rose, [0.08 + side * 0.09, 1.11, 0.02], [1, 1, 1], [Math.PI / 2, 0, side * 0.52]);
    // Hollow pencil pot. The pencils end at the console surface inside it.
    const pot = [new THREE.Vector2(0, 0), new THREE.Vector2(0.105, 0), new THREE.Vector2(0.105, 0.24), new THREE.Vector2(0.086, 0.24), new THREE.Vector2(0.086, 0.025), new THREE.Vector2(0, 0.025)];
    part(new THREE.LatheGeometry(pot, 20), 0xc9bddb, [0.66, 1.07, 0]);
    for (let i = 0; i < 4; i++) {
      const x = 0.61 + i * 0.032, z = i % 2 ? 0.03 : -0.03;
      part(new THREE.CylinderGeometry(0.012, 0.012, 0.35 + i * 0.018, 6), [rose, mint, cream, ink][i], [x, 1.245 + i * 0.009, z]);
      part(new THREE.ConeGeometry(0.012, 0.035, 6), 0xb59c7f, [x, 1.4375 + i * 0.018, z]);
    }
  });
  item('smallWovenRugAndCushion', [7.65, ROOM.floorY, -4.9], 0.10, () => {
    // Rounded flattened forms create a low textile edge which meets the floor.
    part(new THREE.SphereGeometry(1, 32, 12), 0xe5d1bd, [0, 0.018, 0], [0.74, 0.018, 0.82]);
    part(new THREE.SphereGeometry(1, 32, 12), 0xe9bdcc, [0, 0.026, 0], [0.66, 0.012, 0.74]);
    part(box(0.60, 0.22, 0.61, 0.10), mint, [-0.08, 0.15, -0.06], [1, 1, 1], [0, -0.12, 0]);
    part(new THREE.SphereGeometry(0.034, 12, 8), cream, [-0.08, 0.261, -0.06], [1, 0.32, 1]);
  });
  item('foldedBlanketByBasket', [7.1, ROOM.floorY, 7.8], -0.1, () => {
    part(box(0.72, 0.14, 0.63, 0.06), 0xc9bddb, [0, 0.07, 0]);
    part(box(0.70, 0.10, 0.61, 0.045), 0xdcd1e8, [0, 0.19, -0.015]);
    for (const x of [-0.22, 0, 0.22]) part(box(0.022, 0.003, 0.49, 0.001), cream, [x, 0.241, -0.015]);
    for (let i = 0; i < 7; i++) part(new THREE.CapsuleGeometry(0.009, 0.065, 2, 6), cream, [-0.25 + i * 0.083, 0.169, 0.32], [1, 1, 1], [0.45, 0, 0]);
  });

  // The plant corner: a small watering can, its spout turned into the room.
  item('wateringCanByPlant', [-5.78, ROOM.floorY, -1.22], -0.55, () => {
    const sage = 0xb9d3c2, butter = 0xf3dfb4;
    part(new THREE.CylinderGeometry(0.115, 0.100, 0.175, 20), sage, [0, 0.0875, 0]);
    part(new THREE.SphereGeometry(0.115, 20, 12), sage, [0, 0.172, 0], [1, 0.5, 1]);
    part(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 16), cream, [0, 0.188, 0]);
    // Lip ring sunk onto the neck so it cannot float.
    part(new THREE.TorusGeometry(0.052, 0.009, 6, 18), butter, [0, 0.203, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    // Tapered spout rising from the shoulder; the rose head tips upward.
    part(new THREE.CylinderGeometry(0.024, 0.038, 0.235, 12), sage, [0.152, 0.182, 0], [1, 1, 1], [0, 0, -1.0]);
    part(new THREE.CylinderGeometry(0.048, 0.028, 0.048, 14), rose, [0.262, 0.249, 0], [1, 1, 1], [0, 0, -1.0]);
    // D-ring handle half buried in the shoulder.
    part(new THREE.TorusGeometry(0.068, 0.012, 8, 18), sage, [-0.070, 0.182, 0]);
  });

  // Two books left on the floor where someone sat down, the top one askew.
  item('stackedBooksOnFloor', [-6.50, ROOM.floorY, -0.18], 0.24, () => {
    const sage = 0xb9d3c2;
    const lower = frame(0, 0, 0, 0.02), upper = frame(0.028, 0.058, 0.014, -0.16);
    for (const [f, w, d, cover, edge] of [[lower, 0.40, 0.29, rose, cream], [upper, 0.355, 0.255, sage, cream]]) {
      part(box(w, 0.014, d, 0.005), cover, [0, 0.007, 0], [1, 1, 1], [0, 0, 0], f);
      part(box(w - 0.014, 0.030, d - 0.014, 0.004), paper, [0.006, 0.029, 0], [1, 1, 1], [0, 0, 0], f);
      part(box(w, 0.014, d, 0.005), cover, [0, 0.051, 0], [1, 1, 1], [0, 0, 0], f);
      // Cream spine band on the closed edge.
      part(box(0.010, 0.058, d + 0.002, 0.004), edge, [-w / 2 + 0.004, 0.029, 0], [1, 1, 1], [0, 0, 0], f);
    }
    // A ribbon poking out from between the lower covers.
    part(box(0.055, 0.004, 0.018, 0.001), 0xdba8bf, [0.214, 0.029, 0.05], [1, 1, 1], [0, 0, 0], lower);
  });

  // A pair of socks kicked off together.
  item('tossedPairOfSocks', [-3.26, ROOM.floorY, 4.16], 0.28, () => {
    const sock = (f) => {
      part(new THREE.SphereGeometry(0.058, 16, 10), cream, [0, 0.029, 0.03], [1, 0.5, 1.75], [0, 0, 0], f);
      part(new THREE.SphereGeometry(0.052, 14, 10), cream, [0, 0.0494, -0.06], [1, 0.95, 0.9], [0, 0, 0], f);
      part(new THREE.SphereGeometry(0.058, 14, 8), rose, [0, 0.0264, 0.126], [1, 0.42, 0.62], [0, 0, 0], f);
      // Ribbed cuff ring around the ankle top.
      part(new THREE.TorusGeometry(0.044, 0.011, 6, 16), rose, [0, 0.086, -0.06], [1, 1, 1], [Math.PI / 2, 0, 0], f);
    };
    sock(frame(0, 0, 0, 0.12));
    sock(frame(0.172, 0, 0.052, -0.30));
  });

  // A linen towel looped over a hook on the back wall, left of the window.
  item('hangingLinenTowel', [-6.34, ROOM.floorY + 1.18, ROOM.backZ], 0, () => {
    part(box(0.088, 0.128, 0.012, 0.004), ink, [0, 0.108, 0.006]);
    part(new THREE.CylinderGeometry(0.010, 0.010, 0.068, 8), ink, [0, 0.108, 0.044], [1, 1, 1], [Math.PI / 2, 0, 0]);
    part(new THREE.SphereGeometry(0.017, 10, 8), ink, [0, 0.108, 0.079]);
    // Folded over the hook, then the panel and its hem below; the panel is turned
    // a little so the cloth hangs askew while the hook plate stays flush.
    part(box(0.168, 0.098, 0.060, 0.020), cream, [0, 0.074, 0.050]);
    const drape = frame(0, 0, 0, 0.045);
    part(box(0.320, 0.500, 0.026, 0.018), 0xeef3e6, [-0.010, -0.166, 0.046], [1, 1, 1], [0, 0, 0], drape);
    part(box(0.326, 0.038, 0.030, 0.012), rose, [-0.010, -0.428, 0.046], [1, 1, 1], [0, 0, 0], drape);
  }, { support: 'wall' });

  // Paper grain: a small deterministic noise tile used as micro-bump and roughness
  // variation so the sheet catches light like fibrous paper instead of a smooth
  // plastic panel. The drawing texture itself already carries the crayon strokes.
  addWallSweets({ item, part });

  function makePaperGrain(size = 256) {
    const data = new Uint8Array(size * size * 4);
    let seed = 0x9e3779b9;
    const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
    for (let y = 0; y < size; y++) {
      const fiber = 0.92 + 0.08 * Math.sin(y * 0.9);
      for (let x = 0; x < size; x++) {
        const v = (0.74 + 0.26 * rand()) * fiber;
        const b = Math.round(Math.min(1, v) * 255), i = (y * size + x) * 4;
        data[i] = b; data[i + 1] = b; data[i + 2] = b; data[i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 4);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }
  // The crayon artwork is one extra mesh: a 4:3 sheet with the picture mapped 1:1
  // (the artwork is 4:3 as well, so nothing is squeezed).
  const texture = linearMipmap(await new THREE.TextureLoader().loadAsync(basePath + DRAWING_FILE));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  const paperGrain = makePaperGrain();
  // Paper is nearly all diffuse: keep reflectance in step with the room's
  // calibrated matte scale, but drop specular to a fraction of the default so
  // the flat sheet no longer flashes a plastic sheen under the room lights.
  const paperOpts = {
    roughness: 1, metalness: 0, specularIntensity: 0.16, envMapIntensity: 1,
    bumpMap: paperGrain, bumpScale: 0.03, roughnessMap: paperGrain, emissive: 0x000000,
  };
  const printGeometry = new THREE.PlaneGeometry(SHEET_W, SHEET_D);
  printGeometry.rotateX(-Math.PI / 2);
  const printMaterial = new THREE.MeshPhysicalNodeMaterial({
    ...paperOpts, map: texture, color: new THREE.Color(0.44, 0.44, 0.44),
  });
  const print = new THREE.Mesh(printGeometry, printMaterial);
  print.name = 'kidsDrawingPrint';
  print.receiveShadow = true;
  print.rotation.y = tableYaw + sheetYaw;
  print.position
    .set(...sheetLocal)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), tableYaw)
    .add(new THREE.Vector3(...tablePosition));
  print.position.y = ROOM.floorY + sheetLocal[1] + 0.0006;
  group.add(print);
  // The paper sheet under the print shares the same matte paper material.
  const sheetGeometry = new RoundedBoxGeometry(SHEET_W, 0.007, SHEET_D, 3, 0.003);
  const sheetMaterial = new THREE.MeshPhysicalNodeMaterial({
    ...paperOpts, color: new THREE.Color(0.46, 0.44, 0.40),
  });
  const sheetMesh = new THREE.Mesh(sheetGeometry, sheetMaterial);
  sheetMesh.name = 'kidsDrawingSheet';
  sheetMesh.castShadow = true;
  sheetMesh.receiveShadow = true;
  sheetMesh.rotation.y = tableYaw + sheetYaw;
  sheetMesh.position
    .set(...sheetLocal)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), tableYaw)
    .add(new THREE.Vector3(...tablePosition));
  sheetMesh.position.y = ROOM.floorY + 0.7035;
  group.add(sheetMesh);

  const geometry = mergeGeometries(parts, false);
  for (const geo of parts) geo.dispose();
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, color: 0xf2eeeb });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'everydayBelongingsBatch';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  group.userData.items = items;
  group.userData.drawing = {
    file: DRAWING_FILE,
    width: SHEET_W,
    height: SHEET_D,
    aspect: SHEET_W / SHEET_D,
    mesh: print.name,
  };
  return {
    group,
    print,
    dispose() {
      material.dispose();
      printGeometry.dispose();
      printMaterial.dispose();
      sheetGeometry.dispose();
      sheetMaterial.dispose();
      paperGrain.dispose();
      texture.dispose();
    },
  };
}
