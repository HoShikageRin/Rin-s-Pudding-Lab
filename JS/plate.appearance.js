import { CanvasTexture, SRGBColorSpace } from 'three';

import { extraPlateArt } from './plate.motifs.js';
const PALETTES = {
  strawberry: { rim: '#efd3db', dot: '#e2bac9' },
  cherry: { rim: '#efd3db', dot: '#e2bac9' },
  candy: { rim: '#dcd0e8', dot: '#e4c18c' },
  sakura: { rim: '#eed5df', dot: '#d8b4c6' },
  daisy: { rim: '#dddcc1', dot: '#d8bd76' },
  lemon: { rim: '#e7dfb0', dot: '#b7bd83' },
  blueberry: { rim: '#d5d9ea', dot: '#a9aecb' },
  matcha: { rim: '#d5dfc6', dot: '#a7ba95' },
  stars: { rim: '#dfd6ed', dot: '#dabd80' },
  ribbon: { rim: '#e8cfdc', dot: '#c8b5d6' },
  bunny: { rim: '#f1cada', dot: '#df96ab' },
  bear: { rim: '#ebd1b4', dot: '#d7a163' },
  paw: { rim: '#e9cedd', dot: '#cba0bf' },
  pudding: { rim: '#efd3b9', dot: '#d29772' },
  macaron: { rim: '#decfea', dot: '#81b9ae' },
  donut: { rim: '#f2ced8', dot: '#da9f77' },
  tulip: { rim: '#d0e3ca', dot: '#df91a6' },
  cloud: { rim: '#c4d9f1', dot: '#d6b071' },
};
const SIZE = 1024;

function circle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function leaf(ctx, x, y, angle, color = '#8aab8c') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, 0, 5, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function strawberry(ctx) {
  ctx.fillStyle = '#df8295';
  ctx.beginPath();
  ctx.moveTo(0, 23);
  ctx.bezierCurveTo(-9, 16, -23, -1, -19, -11);
  ctx.bezierCurveTo(-15, -22, -4, -20, 0, -16);
  ctx.bezierCurveTo(5, -22, 18, -19, 20, -9);
  ctx.bezierCurveTo(23, 1, 8, 18, 0, 23);
  ctx.fill();
  for (const [x, y] of [[-10, -7], [3, -7], [11, 0], [-6, 3], [2, 12]]) {
    ctx.fillStyle = '#fff0c4';
    ctx.beginPath();
    ctx.ellipse(x, y, 1.4, 2.2, -0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  leaf(ctx, -7, -18, -0.85);
  leaf(ctx, 5, -18, 0.9);
  leaf(ctx, 0, -23, 0);
}

function cherry(ctx) {
  ctx.strokeStyle = '#829e7c';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-12, 10);
  ctx.quadraticCurveTo(-8, -13, 7, -22);
  ctx.quadraticCurveTo(9, -10, 15, 8);
  ctx.stroke();
  leaf(ctx, 1, -18, -1.1);
  circle(ctx, -12, 11, 11, '#d68091');
  circle(ctx, 15, 11, 11, '#df8b99');
  circle(ctx, -15, 7, 2.3, '#f8cbd0');
  circle(ctx, 12, 7, 2.3, '#f8cbd0');
}

function candy(ctx, index) {
  const colors = ['#dfa3b9', '#b5a5d3', '#8ebcb5', '#e2bd7c'];
  const color = colors[index % colors.length];
  ctx.fillStyle = color;
  for (const direction of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(direction * 12, 0);
    ctx.lineTo(direction * 26, -12);
    ctx.quadraticCurveTo(direction * 22, 0, direction * 26, 12);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, 16, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fff5ed';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-4, -9);
  ctx.lineTo(3, 9);
  ctx.stroke();
}

function sakura(ctx, index) {
  const petals = ['#efbccf', '#e9adc5', '#f1c7d6'];
  ctx.fillStyle = petals[index % petals.length];
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate(i * Math.PI * 2 / 5 + 0.12);
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.bezierCurveTo(-16, -8, -15, -25, -5, -26);
    ctx.lineTo(0, -21);
    ctx.lineTo(5, -26);
    ctx.bezierCurveTo(15, -25, 16, -8, 0, 2);
    ctx.fill();
    ctx.restore();
  }
  circle(ctx, 0, 0, 4.5, '#e6b46f');
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    circle(ctx, Math.sin(angle) * 8, Math.cos(angle) * 8, 1.5, '#bb7e98');
  }
}

function daisy(ctx, index) {
  leaf(ctx, 15, 16, 0.8, '#a8b995');
  ctx.fillStyle = index % 2 ? '#fff4d5' : '#faf1e3';
  ctx.strokeStyle = '#ddd1b6';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 9; i++) {
    ctx.save();
    ctx.rotate(i * Math.PI * 2 / 9);
    ctx.beginPath();
    ctx.ellipse(0, -14, 5.5, 11, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  circle(ctx, 0, 0, 8, '#dfba6a');
  circle(ctx, -2, -2, 2, '#f5dca0');
  for (const [x, y] of [[3, 1], [-3, 3], [1, -4]]) circle(ctx, x, y, 1, '#c99d55');
}

function lemon(ctx, index) {
  leaf(ctx, 13, -20, 0.9, '#9eaf81');
  ctx.save();
  ctx.rotate(index % 2 ? -0.3 : 0.25);
  ctx.fillStyle = index % 2 ? '#e8c86e' : '#efd580';
  ctx.beginPath();
  ctx.moveTo(0, -27);
  ctx.bezierCurveTo(6, -21, 20, -18, 20, 0);
  ctx.bezierCurveTo(20, 17, 6, 21, 0, 27);
  ctx.bezierCurveTo(-6, 21, -20, 17, -20, 0);
  ctx.bezierCurveTo(-20, -18, -6, -21, 0, -27);
  ctx.fill();
  ctx.fillStyle = '#faf0bd';
  ctx.beginPath();
  ctx.ellipse(0, 0, 15, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e7c775';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 3, Math.sin(angle) * 3);
    ctx.lineTo(Math.cos(angle) * 12, Math.sin(angle) * 17);
    ctx.stroke();
  }
  ctx.restore();
}

function blueberry(ctx, index) {
  leaf(ctx, -10, -19, -0.8, '#94aa98');
  leaf(ctx, 4, -22, 0.5, '#a7b99b');
  const colors = ['#929bc2', '#7f8db6', '#a3a7cd'];
  for (const [i, x, y] of [[0, -12, -3], [1, 12, 0], [2, 0, 17]]) {
    circle(ctx, x, y, 12, colors[(index + i) % colors.length]);
    circle(ctx, x - 4, y - 5, 2.8, '#cbd0e5');
    ctx.strokeStyle = '#626f99';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let j = 0; j < 6; j++) {
      const angle = j * Math.PI / 3;
      const radius = j % 2 ? 2 : 4;
      const px = x + Math.cos(angle) * radius;
      const py = y + 3 + Math.sin(angle) * radius;
      if (j === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

function matcha(ctx, index) {
  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#b2bd9f';
  for (const x of [-6, 6]) {
    ctx.beginPath();
    ctx.moveTo(x, -13);
    ctx.bezierCurveTo(x - 6, -18, x + 6, -23, x, -28);
    ctx.stroke();
  }
  ctx.fillStyle = index % 2 ? '#c0cba9' : '#afbf9a';
  ctx.beginPath();
  ctx.moveTo(-24, -6);
  ctx.bezierCurveTo(-22, 24, 22, 24, 24, -6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e7e5cc';
  ctx.beginPath();
  ctx.ellipse(0, -6, 24, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#879f6e';
  ctx.beginPath();
  ctx.ellipse(0, -6, 19, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e8ebd7';
  ctx.beginPath();
  ctx.moveTo(-13, 5);
  ctx.quadraticCurveTo(-9, 13, -2, 14);
  ctx.stroke();
  ctx.strokeStyle = '#8fa57c';
  ctx.beginPath();
  ctx.moveTo(-10, 22);
  ctx.quadraticCurveTo(0, 25, 10, 22);
  ctx.stroke();
}

function star(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5 - Math.PI / 2;
    const length = i % 2 ? radius * 0.46 : radius;
    const px = x + Math.cos(angle) * length;
    const py = y + Math.sin(angle) * length;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function stars(ctx, index) {
  star(ctx, -5, -3, 23, index % 2 ? '#dac1df' : '#e6cb87');
  star(ctx, 20, 17, 8, '#bab3d6');
  circle(ctx, -23, 18, 2.5, '#d6bf8e');
  ctx.strokeStyle = '#fbf0d3';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-10, -8);
  ctx.lineTo(-4, -13);
  ctx.stroke();
}

function ribbon(ctx, index) {
  const colors = ['#daa0ba', '#c0afd1', '#d9b1bd'];
  ctx.fillStyle = colors[index % colors.length];
  for (const direction of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(direction * 3, 1);
    ctx.lineTo(direction * 19, 27);
    ctx.lineTo(direction * 17, 14);
    ctx.lineTo(direction * 27, 16);
    ctx.lineTo(direction * 9, -3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(direction * 2, 0);
    ctx.bezierCurveTo(direction * 33, -28, direction * 34, 11, direction * 2, 0);
    ctx.fill();
    ctx.strokeStyle = '#f5e0e8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(direction * 10, -2);
    ctx.quadraticCurveTo(direction * 21, -10, direction * 24, -5);
    ctx.stroke();
  }
  circle(ctx, 0, 0, 5, '#bd8ca8');
}

const ART = { strawberry, cherry, candy, sakura, daisy, lemon, blueberry, matcha, stars, ribbon, ...extraPlateArt };
const THEMES = new Set(Object.keys(ART));

/** The top disk uses a square planar UV projection. */
function makePatternTexture(theme) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Plate pattern needs a 2D canvas context.');
  // White multiplies the existing glaze color without brightening the clear center.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.translate(SIZE / 2, SIZE / 2);
  const palette = PALETTES[theme];
  ctx.strokeStyle = palette.rim;
  ctx.lineWidth = 3;
  for (const radius of [376, 481]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  const count = 16;
  for (let i = 0; i < count; i++) {
    const angle = i * Math.PI * 2 / count;
    ctx.save();
    ctx.translate(Math.cos(angle) * 432, Math.sin(angle) * 432);
    ctx.rotate(angle + Math.PI / 2);
    ART[theme](ctx, i);
    ctx.restore();
    const between = angle + Math.PI / count;
    circle(ctx, Math.cos(between) * 432, Math.sin(between) * 432, 4,
      palette.dot);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.name = `plate-${theme}`;
  return texture;
}

/**
 * Keeps decoration in the plate's opaque glaze. Plate material groups are
 * 0: side, 1: top cap, 2: bottom cap, so the rim artwork never wraps on the side.
 * Owns only its cloned top material and lazily cached textures. The caller owns
 * base materials and must call setMaterial(nextBase) before disposing the old one.
 */
export function createPlateAppearance({ plate, config, root = document }) {
  const toggle = root.getElementById('togglePlatePattern');
  const select = root.getElementById('platePatternSelect');
  const quickReset = root.getElementById('quickResetJellyBtn');
  const originalReset = root.getElementById('resetJellyBtn');
  const textures = new Map();
  let base = Array.isArray(plate.material) ? plate.material[0] : plate.material;
  let top = null;

  config.platePatternEnabled = config.platePatternEnabled !== false;
  config.platePattern = THEMES.has(config.platePattern) ? config.platePattern : 'strawberry';

  function refresh() {
    if (toggle) toggle.checked = config.platePatternEnabled;
    if (select) {
      select.value = config.platePattern;
      select.disabled = !config.platePatternEnabled;
    }
    if (!config.platePatternEnabled) {
      plate.material = base;
      return;
    }
    if (!top) {
      top = base.clone();
      top.name = 'plate-pattern-glaze';
      top.transparent = false;
      top.opacity = 1;
      top.depthWrite = true;
      if ('transmission' in top) top.transmission = 0;
    }
    const theme = THEMES.has(config.platePattern) ? config.platePattern : 'strawberry';
    // Each full-size canvas costs 4 MiB before GPU upload. Keep only the last
    // three selections, even when previewing every pattern in the menu.
    const texture = textures.get(theme) ?? makePatternTexture(theme);
    textures.delete(theme);
    textures.set(theme, texture);
    top.map = texture;
    if (textures.size > 3) {
      const oldest = textures.keys().next().value;
      textures.get(oldest).dispose();
      textures.delete(oldest);
    }
    top.needsUpdate = true;
    plate.material = [base, top, base];
  }

  function onToggle() {
    config.platePatternEnabled = toggle.checked;
    refresh();
  }
  function onSelect() {
    config.platePattern = THEMES.has(select.value) ? select.value : 'strawberry';
    refresh();
  }
  function onReset() { originalReset?.click(); }
  toggle?.addEventListener('change', onToggle);
  select?.addEventListener('change', onSelect);
  quickReset?.addEventListener('click', onReset);
  refresh();

  return {
    refresh,
    setMaterial(nextBase) {
      if (nextBase === base) return;
      if (top) top.dispose();
      top = null;
      base = nextBase;
      refresh();
    },
    dispose() {
      toggle?.removeEventListener('change', onToggle);
      select?.removeEventListener('change', onSelect);
      quickReset?.removeEventListener('click', onReset);
      plate.material = base;
      if (top) top.dispose();
      for (const texture of textures.values()) texture.dispose();
      textures.clear();
    },
  };
}
