import * as THREE from 'three';
import { linearMipmap } from './tex.filters.js';
import { makeLitBillboardMaterial } from './overlay.material.js';

const CAPACITY = 28;
const TAU = Math.PI * 2;
const STYLES = [
  'none', 'sparkles', 'hearts', 'bubbles', 'petals',
  'candies', 'strawberries', 'cherries', 'puddings', 'marshmallows',
  'ribbons', 'notes', 'confetti', 'donuts', 'creamBunnies', 'macarons', 'sugarFlowers', 'teaParty',
  'moons', 'planets', 'clouds', 'snowflakes', 'cookies', 'fish', 'butterflies', 'sprouts', 'nightSky', 'garden',
];
const COUNTS = [0, 28, 24, 24, 28, 24, 22, 22, 20, 22, 20, 20, 28, 20, 14, 16, 20, 18, 14, 16, 14, 26, 18, 16, 16, 18, 20, 20];
// Use a power-of-two atlas width (16 cells) so mipmaps stay safe on every backend.
const CELL = 128;
const ATLAS_COLS = 16;
const ATLAS_W = ATLAS_COLS * CELL;
const ATLAS_H = CELL * 2;
// One palette per style; a particle picks its tint by index, so styles may have
// three colors (pastel trio) or more (confetti sprinkles).
const PALETTES = [
  null,
  ['#fff2a8', '#ffe0ec', '#fff9df'],
  ['#ff9fc7', '#ffc4dc', '#ffb0bf'],
  ['#c7f5ff', '#e7d7ff', '#d9fff2'],
  ['#ffbfd6', '#ffe0e9', '#fff0d1'],
  ['#ffc4dc', '#c7f5ff', '#fff2a8'],
  // Keep fruit leaves green and the caramel custard golden.
  ['#ffffff'], ['#ffffff'], ['#ffffff'],
  ['#ffffff', '#ffe0ec', '#e7d7ff'],
  ['#ffb3d1', '#e7d7ff', '#ffc4dc'],
  ['#cdb8ff', '#c7f5ff', '#ffd6a5'],
  ['#ffb3c1', '#ffe680', '#b8e6ff', '#c8f5d4', '#f0c4ff'],
  ['#ffd1dc', '#ffe0b2', '#ffe6f0'],
  ['#fff5ec', '#fffaff', '#ffe3eb'],
  ['#ffbddc', '#c4f6e0', '#dec5ff', '#ffe5a7'],
  ['#ffcae5', '#ffefb5', '#fffaff', '#e2d2ff'],
  ['#fff3de', '#ffc5df', '#e2ceff', '#bff7e0', '#ffffff'],
  ...Array.from({length: 10}, () => ['#ffffff']),
];
// Per-style motion settings. Styles 1-4 keep their original motion; the newer
// dessert-themed icons rise gently with a soft rocking tilt instead of tumbling.
const MOTION = [
  null,
  { mode: 'orbit' },
  { mode: 'rise', speed: 0.13, heart: true, rock: 0.16 },
  { mode: 'rise', speed: 0.095, bubble: true, rock: 0 },
  { mode: 'rise', speed: 0.085, tumble: true, rock: 0.16 },
  { mode: 'rise', speed: 0.11, size: 1.4, rock: 0.45 },
  { mode: 'rise', speed: 0.08, size: 1.45, rock: 0.28 },
  { mode: 'rise', speed: 0.09, size: 1.5, rock: 0.35 },
  { mode: 'rise', speed: 0.07, size: 1.55, rock: 0.18 },
  { mode: 'rise', speed: 0.10, size: 1.5, rock: 0.32 },
  { mode: 'rise', speed: 0.10, size: 1.42, rock: 0.5 },
  { mode: 'rise', speed: 0.12, size: 1.4, rock: 0.4 },
  { mode: 'rise', speed: 0.14, size: 1.7, rock: 0, spin: 1.2 },
  { mode: 'rise', speed: 0.075, size: 1.5, rock: 0.25 },
  { speed: .085, size: 2.05, rock: .19, hop: true },
  { speed: .073, size: 1.96, rock: .42 },
  { speed: .082, size: 1.62, spin: .52, drift: true },
  { speed: .094, size: 1.84, rock: .28, cells: [13, 14, 15, 14, 13, 15] },
  { size:1.85, speed:.066, rock:.24, cells:[16] },
  { size:1.85, speed:.08, rock:.34, cells:[17] },
  { size:1.85, speed:.06, rock:.12, cells:[18] },
  { size:1.85, speed:.103, drift:true, spin:.36, cells:[19] },
  { size:1.85, speed:.1, spin:.7, cells:[20] },
  { size:1.85, speed:.1, swim:true, cells:[21] },
  { size:1.85, speed:.084, flutter:true, cells:[22] },
  { size:1.85, speed:.09, hop:true, rock:.23, cells:[23] },
  { size:1.85, speed:.072, rock:.28, cells:[16,0,17,0,18,0] },
  { size:1.85, speed:.09, rock:.32, cells:[22,15,23,5] },
];
const NO_RAYCAST = () => {};

// Each drawing uses a 128px square centred at (0, 0). Broad rims and small
// white reflections keep the silhouettes legible after mipmap filtering.
function stops(gradient, colors) {
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}
function wash(ctx, top, bottom, ...colors) {
  return stops(ctx.createLinearGradient(0, top, 0, bottom), colors);
}
function gloss(ctx, x, y, radius, ...colors) {
  return stops(ctx.createRadialGradient(x, y, 0, x, y, radius), colors);
}
function paint(ctx, path, fill, edge, width = 5) {
  if (typeof path === 'string') path = new Path2D(path);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path, 'evenodd');
  }
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
  return path;
}
function oval(ctx, x, y, rx, ry, fill, edge, width, tilt = 0) {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, tilt, 0, TAU);
  return paint(ctx, p, fill, edge, width);
}
function shine(ctx, x, y, size = 1) {
  oval(ctx, x, y, 9*size, 5*size, '#fff', null, 0, -.65);
  oval(ctx, x+13*size, y-5*size, 3*size, 3*size, '#fff');
}
function smile(ctx, y) {
  const cocoa = '#733c49';
  for (const side of [-1, 1]) {
    oval(ctx, side*26, y+8, 8, 5, '#ff91a9');
    oval(ctx, side*16, y, 4.5, 6, cocoa);
    oval(ctx, side*16-1, y-2, 1.6, 1.6, '#fff');
  }
  ctx.save();
  ctx.translate(0, y);
  paint(ctx, 'M-6 5 Q0 13 6 5', null, cocoa, 3.5);
  ctx.restore();
}
function drawSparkle(ctx) {
  paint(ctx, 'M-5 -47 Q0 -57 5 -47 C13 -17 17 -13 46 -5 Q56 0 46 5 C17 13 13 17 5 47 Q0 57 -5 47 C-13 17 -17 13 -46 5 Q-56 0 -46 -5 C-17 -13 -13 -17 -5 -47Z',
    gloss(ctx, -6, -10, 52, '#fffef5', '#ffeb83', '#ffad55'), '#ed8544');
  paint(ctx, 'M0 -28 Q2 -3 23 0 Q2 3 0 28 Q-3 3 -23 0 Q-3 -3 0 -28Z', '#fffef0');
  oval(ctx, 31, -31, 7, 7, '#fffabf', '#ffab58', 3);
}
function drawHeart(ctx) {
  paint(ctx, 'M0 -24 C-21 -56 -56 -36 -49 -4 Q-44 19 -6 44 Q0 48 6 44 Q44 19 49 -4 C56 -36 21 -56 0 -24Z',
    gloss(ctx, -18, -24, 76, '#fff7ee', '#ff92ad', '#ec4378'), '#bd4068');
  paint(ctx, 'M8 32 Q37 11 39 -6', null, '#ffb3ca', 5);
  shine(ctx, -30, -19, 1.25);
}
function drawBubble(ctx) {
  const film = gloss(ctx, 0, 0, 50, '#fff6ff0a', '#aff5ff22', '#c9edff54', '#fffaffee');
  oval(ctx, 0, 0, 48, 48, film, wash(ctx, -48, 48, '#7eb8fb', '#7adbdc', '#ce8ee8', '#ff91bd'), 6);
  paint(ctx, 'M-36 -12 Q-30 -32 -10 -36', null, '#fff', 8);
  paint(ctx, 'M-13 37 Q17 46 35 16', null, '#fffac9', 6);
  oval(ctx, 9, -36, 5, 5, '#fff');
  oval(ctx, 24, 14, 6, 6, '#fff');
}
function drawPetal(ctx) {
  paint(ctx, 'M0 49 C-41 28 -47 -21 -19 -45 Q-9 -52 0 -32 Q9 -52 19 -45 C47 -21 41 28 0 49Z',
    wash(ctx, -46, 46, '#fff8ee', '#ffb0c7', '#ef5989'), '#d55584');
  paint(ctx, 'M0 44 Q-23 1 0 -24 Q-5 11 0 44Z', '#fff4e6');
  paint(ctx, 'M4 31 Q7 2 22 -14', null, '#ffdaeb', 4);
  shine(ctx, -22, -23, .75);
}
function drawCandy(ctx) {
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    paint(ctx, 'M20 0 L45 -24 Q52 -27 51 -17 L48 0 L51 17 Q52 27 45 24Z',
      wash(ctx, -22, 22, '#f4ffff', '#80efe1', '#40bccc'), '#448ca9');
    paint(ctx, 'M28 0 L43 -7 M28 0 L43 7', null, '#fff8ee', 4);
    ctx.restore();
  }
  const shell = oval(ctx, 0, 0, 30, 29, wash(ctx, -29, 29, '#ffbec8', '#ff6797', '#cf4175'));
  ctx.save(); ctx.clip(shell);
  paint(ctx, 'M-38 -30 L-10 30 M-14 -30 L14 30 M10 -30 L38 30', null,
    wash(ctx, -29, 29, '#fff', '#fff8d9', '#ffb990'), 11);
  ctx.restore();
  paint(ctx, shell, null, '#b94164');
  shine(ctx, -14, -15);
}
function drawStrawberry(ctx) {
  paint(ctx, 'M0 51 C-16 51 -42 16 -42 -8 C-42 -47 42 -47 42 -8 C42 16 16 51 0 51Z',
    gloss(ctx, -19, -14, 68, '#ffb499', '#ff546a', '#d91d52'), '#af2949');
  for (const [x,y] of [[-27,4],[-10,-5],[11,-5],[28,4],[-14,17],[14,17],[0,32]]) {
    oval(ctx, x, y, 3, 5, '#fff0a7', null, 0, x*.014);
  }
  paint(ctx, 'M-2 -38 Q0 -46 6 -50', null, '#39855c', 7);
  paint(ctx, 'M0 -36 Q-18 -48 -33 -36 L-20 -30 L-34 -19 Q-17 -17 -9 -24 Q-6 -15 0 -12 Q6 -15 9 -24 Q17 -17 34 -19 L20 -30 L33 -36 Q18 -48 0 -36Z',
    wash(ctx, -42, -14, '#d4fb83', '#75cf63', '#2daf76'), '#328553', 4);
  shine(ctx, -28, -10, .7);
}
function drawCherry(ctx) {
  const stems = 'M-26 14 Q1 -10 4 -45 Q6 -24 24 9';
  paint(ctx, stems, null, '#33764e', 9);
  paint(ctx, stems, null, '#9ed85a', 4);
  paint(ctx, 'M3 -40 Q-24 -60 -40 -30 Q-15 -23 3 -40Z',
    wash(ctx, -48, -28, '#c3f579', '#37be71'), '#35865d', 4);
  for (const [x,y] of [[23,14],[-23,24]]) {
    oval(ctx, x, y, 26, 25, gloss(ctx, x-10, y-12, 40, '#ffb996', '#ff486a', '#bd144b'), '#9f2849');
    shine(ctx, x-12, y-10, .85);
  }
}
function drawPudding(ctx) {
  paint(ctx, 'M-35 -24 Q0 -43 35 -24 L46 25 C52 54 -52 54 -46 25Z',
    wash(ctx, -20, 44, '#ffb652', '#fff3ad', '#ffc058'), '#b55a34');
  paint(ctx, 'M-36 -24 C-33 -47 33 -47 36 -24 L39 -9 Q39 2 30 0 C21 -2 29 -14 14 -10 Q-2 -6 -20 -12 Q-25 -4 -39 -9Z',
    wash(ctx, -42, 0, '#ffcb76', '#c86432', '#95412e'), '#9d442c', 4);
  paint(ctx, 'M-23 -27 Q-13 -33 3 -32', null, '#ffe7b5', 5);
  smile(ctx, 13);
}
function drawMarshmallow(ctx) {
  ctx.rotate(-.16);
  paint(ctx, 'M-38 -26 H38 V27 C38 52 -38 52 -38 27Z',
    stops(ctx.createLinearGradient(-38, 0, 38, 0), ['#ffb9cf','#fffdf3','#fff0f9','#deb0eb']), '#b66897');
  oval(ctx, 0, -26, 38, 16, wash(ctx, -42, -10, '#ffe2ed', '#fffdf7'), '#b66897');
  oval(ctx, -4, -26, 19, 6, '#ffc9de');
  shine(ctx, -20, -28, .7);
  smile(ctx, 11);
}
function drawRibbon(ctx) {
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    paint(ctx, 'M2 -6 Q9 27 18 44 L27 31 L43 34 Q23 12 19 -8Z',
      wash(ctx, 0, 43, '#bc346f', '#ff9ab6'), '#ac3564');
    paint(ctx, 'M4 -12 C41 -51 52 -41 49 -7 C48 25 31 20 4 2Z',
      wash(ctx, -36, 17, '#ffe1da', '#ff8eb0', '#e94687'), '#ac3564');
    paint(ctx, 'M12 -6 Q41 -18 38 0 Q30 8 12 -6Z', '#b73468');
    paint(ctx, 'M24 -18 Q31 -24 38 -25', null, '#fff6ed', 5);
    ctx.restore();
  }
  oval(ctx, 0, -6, 14, 15, gloss(ctx, -5, -12, 22, '#fffeba', '#ffad56'), '#bb4e54', 4);
}
function drawNotes(ctx) {
  // A single outline lets both stems flow directly into the note heads.
  paint(ctx, `M-26 10 V-24 Q-26 -31 -19 -32 L34 -44 Q42 -46 42 -37 V13
    C42 30 14 42 5 28 C-4 15 11 1 26 2 Q29 2 29 -2 V-20 L-13 -11 V26
    C-13 43 -41 55 -50 41 C-59 28 -44 14 -29 15 Q-26 15 -26 10 Z`,
    wash(ctx,-44,47,'#8cfaff','#af9aff','#ffb8e9','#d96ec6'),
    wash(ctx,-44,47,'#6750aa','#90468e'));
  paint(ctx, 'M-17 -24 L32 -35', null, '#fff', 4);
  shine(ctx,-40,26,.68); shine(ctx,15,13,.68);
}
function drawConfetti(ctx) {
  ctx.rotate(Math.PI / 4);
  paint(ctx, 'M-26 -15 H26 A15 15 0 0 1 26 15 H-26 A15 15 0 0 1 -26 -15Z',
    wash(ctx, -15, 15, '#fff', '#fff8fa', '#d396b6'), '#b76085');
  paint(ctx, 'M-27 -7 H13', null, '#fff', 5);
}
function drawDonut(ctx) {
  // Compound paths leave a true opening through both pastry and frosting.
  paint(ctx, 'M-49 0 A49 49 0 1 0 49 0 A49 49 0 1 0 -49 0Z M-15 0 A15 15 0 1 0 15 0 A15 15 0 1 0 -15 0Z',
    wash(ctx, -49, 49, '#ffe6a8', '#ffb452', '#df763a'), '#ab5137');
  paint(ctx, 'M-44 -7 Q-45 -28 -27 -33 Q-16 -48 1 -43 Q21 -48 29 -31 Q47 -26 43 -6 C51 7 34 10 34 20 Q33 34 18 29 Q11 27 7 36 Q-3 48 -14 34 Q-18 25 -27 29 Q-41 30 -39 14 Q-50 7 -44 -7Z M-18 -3 A18 17 0 1 0 18 -3 A18 17 0 1 0 -18 -3Z',
    wash(ctx, -44, 39, '#ffdce2', '#ff86ad', '#e84c87'), '#bc4862', 4);
  paint(ctx, 'M-30 -13 L-24 -21 M13 -31 L21 -26 M6 24 L-2 29', null, '#fffad7', 6);
  paint(ctx, 'M-9 -32 L-6 -25 M28 -6 L34 0 M-28 12 L-22 17', null, '#55dfdc', 6);
}
function drawCreamBunny(ctx) {
  for (const side of [-1, 1]) {
    oval(ctx, side*19, -22, 14, 29, '#fff7eb', '#b96d76', 5, side*.23);
    oval(ctx, side*20, -26, 6, 17, '#ff9ebb', null, 0, side*.23);
  }
  oval(ctx, 0, 15, 45, 34, wash(ctx, -19, 49, '#fff', '#fff9e9', '#ffd3cc'), '#b96d76');
  smile(ctx, 13);
  oval(ctx, 0, 17, 3.5, 2.5, '#aa5064');
}
function drawMacaron(ctx) {
  oval(ctx, 0, 15, 46, 22, wash(ctx, 12, 37, '#be648a', '#ffb2ce'), '#9c496a');
  oval(ctx, 0, 3, 48, 15, wash(ctx, 3, 18, '#ffe0ab', '#fffcea'), '#b96275', 4);
  paint(ctx, 'M-48 -6 C-48 -49 48 -49 48 -6 Q48 7 0 7 Q-48 7 -48 -6Z',
    wash(ctx, -39, 7, '#fff', '#ffcade', '#e97ba7'), '#ac507a');
  for (let i=-3; i<=3; i++) oval(ctx, i*12, -1-i*i*.55, 5, 3, '#fff0df');
  paint(ctx, 'M-27 -21 Q-16 -29 -5 -28', null, '#fff', 6);
}
function drawSugarFlower(ctx) {
  for (let i=0; i<5; i++) {
    ctx.save(); ctx.rotate(TAU*i/5);
    paint(ctx, 'M0 0 C-42 -19 -19 -51 0 -51 C19 -51 42 -19 0 0Z',
      wash(ctx, -51, 0, '#fffaf0', '#ffdfed', '#f384ad'), '#c5668d', 4);
    shine(ctx, -9, -36, .72);
    ctx.restore();
  }
  oval(ctx, 0, 0, 18, 18, gloss(ctx, -7, -7, 26, '#fff6b6', '#ffb835', '#f87831'), '#ba6037', 4);
  shine(ctx, -7, -6, .62);
}
function drawMoon(c) {
  paint(c,'M12 -47 C-20 -23 -4 23 40 14 Q53 11 44 24 A49 49 0 1 1 3 -49 Q18 -51 12 -47Z',wash(c,-48,48,'#fffde0','#ffdb65','#ff9853'),'#c07347');
  paint(c,'M-33 -19 Q-40 -6 -35 6',null,'#fff',6);
  c.translate(27,-22); c.scale(.37,.37); drawSparkle(c);
}
function drawPlanet(c) {
  c.rotate(-.34);
  oval(c,0,0,38,38,gloss(c,-12,-16,59,'#d5ffff','#a69aff','#8248c4'),'#6348a2');
  paint(c,'M-36 -10 C-90 19 90 19 36 -10 L39 -2 C96 34 -96 34 -39 -2Z','#ffdf9c','#ae6082',4);
  shine(c,-17,-20,.88);
}
function drawCloud(c) {
  paint(c,'M-31 32 C-56 31 -59 -5 -34 -9 C-29 -43 16 -48 25 -18 C56 -22 64 29 32 32Z',wash(c,-40,33,'#fff','#e7faff','#91cfff'),'#6584b9');
  smile(c,2);
}
function drawSnow(c) {
  for(let i=0;i<6;i++) {
    c.rotate(TAU/6);
    paint(c,'M0 0 V-47 M-14 -36 L0 -23 L14 -36',null,'#649fd2',11);
    paint(c,'M0 0 V-47 M-14 -36 L0 -23 L14 -36',null,'#e0ffff',5);
  }
  oval(c,0,0,11,11,'#fff','#79c9f1',4);
}
function drawCookie(c) {
  oval(c,0,0,47,47,wash(c,-47,47,'#ffedb9','#ffbe65','#d87944'),'#995033');
  for(const [x,y,r] of [[-19,-17,8],[12,-28,6],[28,0,8],[4,13,7],[-26,12,6],[-12,31,5]])
    oval(c,x,y,r,r*.86,'#91503f','#713932',3,.36);
  shine(c,-27,-28,.7);
}
function drawFish(c) {
  paint(c,'M26 -9 Q55 -39 49 -12 Q45 0 49 12 Q55 39 26 9 C-2 52 -53 22 -51 0 C-49 -32 3 -41 26 -9Z',wash(c,-30,30,'#fff4b0','#ffad64','#ff7775'),'#c05147');
  paint(c,'M-4 -11 Q16 -16 9 5 Q6 15 -4 8', '#ffdd90','#d96b4f',4);
  oval(c,-31,-3,5,6,'#773c42'); shine(c,-22,-17,.6);
}
function drawButterfly(c) {
  for(const side of [-1,1]) {
    c.save(); c.scale(side,1);
    paint(c,'M0 -6 C28 -61 70 -41 39 4 C57 26 22 59 0 15Z',wash(c,-40,40,'#ffdeed','#ff94cb','#b99bff'),'#995589');
    shine(c,25,-20,.8); oval(c,24,18,7,7,'#fff5cd'); c.restore();
  }
  paint(c,'M-12 -31 Q0 -27 0 -8 Q0 -27 12 -31',null,'#854872',4);
  oval(c,0,3,6,21,'#854872');
}
function drawSprout(c) {
  paint(c,'M0 32 Q6 6 -8 -9 M0 13 L12 -1',null,'#438959',8);
  paint(c,'M-2 3 Q-48 8 -49 -38 Q-4 -42 -2 3Z M6 10 Q10 -31 48 -27 Q50 13 6 10Z',wash(c,-38,10,'#ecffa0','#6ad697'),'#478952');
  shine(c,-33,-26,.7);
}
const ICON_DRAWERS = [
  drawSparkle, drawHeart, drawBubble, drawPetal,
  drawCandy, drawStrawberry, drawCherry, drawPudding, drawMarshmallow,
  drawRibbon, drawNotes, drawConfetti, drawDonut,
  drawCreamBunny, drawMacaron, drawSugarFlower,
  drawMoon, drawPlanet, drawCloud, drawSnow, drawCookie, drawFish, drawButterfly, drawSprout,
];

function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = ctx.lineJoin = 'round';
  ICON_DRAWERS.forEach((draw, cell) => {
    ctx.save();
    ctx.translate((cell % ATLAS_COLS + .5) * CELL, (Math.floor(cell / ATLAS_COLS) + .5) * CELL);
    ctx.beginPath();
    ctx.rect(-56, -56, 112, 112);
    ctx.clip();
    draw(ctx);
    ctx.restore();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return linearMipmap(texture);
}

/** Ambient world-space ornaments, independent of facial decals and physics.
 * Call update after the body's physics step and before rendering/capturing.
 */
export class JellyEffects {
  constructor(scene, camera) {
    this.camera = camera;
    this._style = 'none';
    this._styleIndex = 0;
    this._time = 0;
    this._disposed = false;
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.halfExtent = new THREE.Vector3();
    this.positions = new Float32Array(CAPACITY * 4 * 3);
    this.colors = new Float32Array(CAPACITY * 4 * 4);
    this.uvs = new Float32Array(CAPACITY * 4 * 2);
    const indices = new Uint16Array(CAPACITY * 6);
    for (let i = 0; i < CAPACITY; i++) {
      const v = i * 4, j = i * 6;
      indices[j] = v; indices[j + 1] = v + 1; indices[j + 2] = v + 2;
      indices[j + 3] = v; indices[j + 4] = v + 2; indices[j + 5] = v + 3;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.setDrawRange(0, 0);
    this.texture = makeAtlas();
    this.material = makeLitBillboardMaterial({
      map: this.texture, vertexColors: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'jellyEffects';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = NO_RAYCAST;
    scene.add(this.mesh);
    // Construct colors once; update only copies their linear RGB components.
    this._palette = PALETTES.map(list => list ? list.map(hex => new THREE.Color(hex)) : null);
  }

  get style() { return this._style; }

  setStyle(style) {
    if (this._disposed) return;
    const index = STYLES.indexOf(style);
    const next = index < 0 ? 0 : index;
    if (this._styleIndex === next) return;
    this._styleIndex = next;
    this._style = STYLES[next];
    this._time = 0;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, COUNTS[next] * 6);
    if (!next) return;
    // Sample inside the transparent gutter, including when filtering smaller mips.
    const inset = 4;
    const cells = MOTION[next].cells;
    for (let i = 0; i < COUNTS[next]; i++) {
      const cell = cells ? cells[i % cells.length] : next - 1;
      const col = cell % ATLAS_COLS, row = Math.floor(cell / ATLAS_COLS);
      const top = 1 - (row * CELL + inset) / ATLAS_H;
      const bottom = 1 - ((row + 1) * CELL - inset) / ATLAS_H;
      const left = (col * CELL + inset) / ATLAS_W;
      const right = ((col + 1) * CELL - inset) / ATLAS_W;
      const j = i * 8;
      this.uvs[j] = left; this.uvs[j + 1] = bottom;
      this.uvs[j + 2] = right; this.uvs[j + 3] = bottom;
      this.uvs[j + 4] = right; this.uvs[j + 5] = top;
      this.uvs[j + 6] = left; this.uvs[j + 7] = top;
    }
    this.geometry.attributes.uv.needsUpdate = true;
  }

  // Solver nodes are local to the group's coordinate frame. Read their current
  // extent, including stretched/tilted bodies, without touching solver state.
  _measure(body) {
    const group = body.group;
    group.updateWorldMatrix(true, false);
    const m = group.matrixWorld.elements;
    const nodes = body.solver?.x;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if (nodes && nodes.length >= 3) {
      for (let i = 0; i + 2 < nodes.length; i += 3) {
        const x = nodes[i], y = nodes[i + 1], z = nodes[i + 2];
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (!Number.isFinite(wx + wy + wz)) continue;
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
    if (minX === Infinity) {
      const radius = body.bodyRadius || 3.2;
      const height = body.physProfile?.height || body.heightRange || radius * 1.5;
      const bottom = body.bottomY ?? -height * 0.5;
      // The same path also supports integrations without an exposed solver.
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? radius : -radius;
        const y = i & 2 ? bottom + height : bottom;
        const z = i & 4 ? radius : -radius;
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
    this.center.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    this.halfExtent.set((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5);
  }

  update(dt, body, reducedMotion = false) {
    if (this._disposed) return;
    if (!this._styleIndex || reducedMotion || !body?.group || body.group.visible === false) {
      this.mesh.visible = false;
      return;
    }
    if (Number.isFinite(dt) && dt > 0) this._time = (this._time + Math.min(dt, 0.1)) % 3600;
    this._measure(body);
    this.camera.updateWorldMatrix(true, false);
    const m = this.camera.matrixWorld.elements;
    this.right.set(m[0], m[1], m[2]).normalize();
    this.up.set(m[4], m[5], m[6]).normalize();
    this.forward.set(m[8], m[9], m[10]).normalize();
    const r = this.right, u = this.up, f = this.forward, h = this.halfExtent;
    const halfW = Math.max(0.05, Math.abs(r.x) * h.x + Math.abs(r.y) * h.y + Math.abs(r.z) * h.z);
    const halfH = Math.max(0.05, Math.abs(u.x) * h.x + Math.abs(u.y) * h.y + Math.abs(u.z) * h.z);
    const depth = Math.abs(f.x) * h.x + Math.abs(f.y) * h.y + Math.abs(f.z) * h.z;
    const unit = Math.max(0.1, Math.min(halfW, halfH));
    const t = this._time, style = this._styleIndex, count = COUNTS[style];
    const cfg = MOTION[style];
    const palette = this._palette[style];
    for (let i = 0; i < count; i++) {
      const seed = ((i * 0.61803398875) % 1);
      const phase = seed * TAU;
      let x, y, z, angle, width, height, alpha;
      const size = unit * (0.14 + (i % 4) * 0.025);
      if (style === 1) {
        const orbit = i * TAU / count + t * (i % 2 ? 0.18 : -0.14);
        const ring = 1.14 + (i % 3) * 0.09;
        x = Math.cos(orbit) * (halfW * ring + size);
        y = Math.sin(orbit) * (halfH * ring + size) + Math.sin(t * 1.1 + phase) * unit * 0.06;
        z = Math.sin(orbit * 2 + phase) * depth * 0.25;
        const twinkle = 0.5 + 0.5 * Math.sin(t * (2.1 + seed) + phase);
        width = height = size * (0.65 + twinkle * 0.6);
        angle = phase * 0.15 + t * (i % 2 ? 0.22 : -0.22);
        alpha = 0.25 + twinkle * 0.65;
      } else {
        const speed = cfg.speed;
        const cycle = (seed + t * speed) % 1;
        const side = i % 2 ? 1 : -1;
        const sway = Math.sin(t * (0.65 + seed * 0.4) + phase);
        // Side lanes leave the face and main silhouette clear. Every sixth
        // particle crosses above the crown for a loose, continuous halo.
        x = side * (halfW + size + unit * (0.13 + (i % 3) * 0.13 + sway * 0.09));
        y = (cycle * 2.55 - 1.05) * halfH;
        if (i % 6 === 0) {
          x = Math.sin(phase + t * 0.2) * halfW * 0.85;
          y = halfH + unit * (0.25 + cycle * 0.65);
        }
        z = Math.sin(phase + t * 0.3) * depth * 0.35;
        alpha = Math.min(1, cycle * 8, (1 - cycle) * 8);
        angle = sway * (cfg.rock || 0);
        width = height = size * (cfg.size || 1.45);
        if (cfg.flutter || (this._style === 'garden' && i % 4 === 0)) {
          width *= .38 + .62 * Math.abs(Math.cos(t*5 + phase));
          x += unit * .18 * Math.sin(t*1.9 + phase);
          y += unit * .09 * Math.sin(t*3.8 + phase);
          angle = .32 * sway;
        } else if (cfg.swim) {
          x += unit * .22 * Math.sin(t*1.6 + phase);
          y += unit * .07 * Math.sin(t*3.2 + phase);
          angle = .18 * Math.cos(t*3.2 + phase);
        } else if (cfg.hop) {
          const hop = Math.abs(Math.sin(3*t + phase));
          y += hop * unit * .16;
          height *= .88 + .16 * hop;
        } else if (cfg.drift && i % 6 !== 0) {
          y = halfH * .35 - y;
          x += unit * .14 * Math.sin(1.3*t + phase);
          angle = phase + t * cfg.spin * side;
        } else if (cfg.heart) {
          x += side * cycle * unit * 0.15;
          alpha *= 0.8;
          width *= 0.85 + cycle * 0.2;
          height = width;
        } else if (cfg.bubble) {
          width = height = size * (1.4 + cycle * 0.9);
          alpha *= 0.68;
          angle = 0;
        } else if (cfg.tumble) {
          y = -y + halfH * 0.35;
          x += Math.sin(t * 1.6 + phase) * unit * 0.12;
          angle = phase + t * (i % 2 ? 0.65 : -0.55);
          width = size * (0.32 + 0.68 * Math.abs(Math.cos(t * 1.8 + phase)));
          height = size * 1.55;
          alpha *= 0.85;
        } else if (cfg.spin) {
          angle = phase + t * (i % 2 ? cfg.spin : -cfg.spin);
        }
      }
      const wx = this.center.x + r.x * x + u.x * y + f.x * z;
      const wy = this.center.y + r.y * x + u.y * y + f.y * z;
      const wz = this.center.z + r.z * x + u.z * y + f.z * z;
      const c = Math.cos(angle), s = Math.sin(angle);
      const color = palette[i % palette.length];
      for (let k = 0; k < 4; k++) {
        const dx = (k === 0 || k === 3 ? -0.5 : 0.5) * width;
        const dy = (k < 2 ? -0.5 : 0.5) * height;
        const rx = dx * c - dy * s, ry = dx * s + dy * c;
        const p = (i * 4 + k) * 3, q = (i * 4 + k) * 4;
        this.positions[p] = wx + r.x * rx + u.x * ry;
        this.positions[p + 1] = wy + r.y * rx + u.y * ry;
        this.positions[p + 2] = wz + r.z * rx + u.z * ry;
        this.colors[q] = color.r; this.colors[q + 1] = color.g;
        this.colors[q + 2] = color.b; this.colors[q + 3] = alpha;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.mesh.visible = true;
  }

  clear() {
    if (this._disposed) return;
    this.setStyle('none');
    this._time = 0;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }

  dispose() {
    if (this._disposed) return;
    this.clear();
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this._disposed = true;
  }
}
