// Local coordinates: +y points towards the centre of the plate.
const cocoa = '#965f5b', cream = '#fff5e8', blush = '#ed9cb0';
const icing = ['#e696af', '#92c8ba', '#bdabd9', '#f0bf79'];

function oval(ctx, x, y, rx, ry, color, tilt = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
  ctx.fill();
}

function smile(ctx, y) {
  for (const side of [-1, 1]) {
    oval(ctx, side * 8, y, 2, 2.6, cocoa);
    oval(ctx, side * 13, y + 4, 3.6, 2.3, blush);
  }
  ctx.strokeStyle = cocoa;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-3, y + 3);
  ctx.quadraticCurveTo(0, y + 7, 3, y + 3);
  ctx.stroke();
}

function bunny(ctx) {
  for (const s of [-1, 1]) {
    oval(ctx, s * 10, -14, 8, 18, '#db9ea3', s * .24);
    oval(ctx, s * 10, -14, 6, 16, cream, s * .24);
    oval(ctx, s * 10, -14, 3, 11, '#f7b7c6', s * .24);
  }
  oval(ctx, 0, 7, 24, 19, '#db9ea3');
  oval(ctx, 0, 7, 22, 17, cream);
  smile(ctx, 6);
}

function bear(ctx) {
  for (const s of [-1, 1]) {
    oval(ctx, s * 18, -14, 10, 10, '#ce9062');
    oval(ctx, s * 18, -14, 6, 6, '#f9cead');
  }
  oval(ctx, 0, 2, 24, 21, '#eaba80');
  oval(ctx, 0, 8, 9, 7, cream);
  smile(ctx, 1);
  oval(ctx, 0, 4, 2.8, 1.7, cocoa);
}

function paw(ctx, i) {
  ctx.rotate(i % 2 ? -.28 : .28);
  const pink = i % 2 ? '#e399ab' : '#c296b8';
  for (const s of [-1, 1]) {
    oval(ctx, s * 19, -8, 6, 8, pink, s * .5);
    oval(ctx, s * 7, -18, 6, 8, pink, s * .2);
    oval(ctx, s * 8, 13, 11, 9, pink, s * .3);
  }
  oval(ctx, 0, 7, 12, 11, pink);
  oval(ctx, -10, 10, 4, 2, cream, -.7);
}

function pudding(ctx) {
  oval(ctx, 0, 17, 28, 8, '#c38970');
  ctx.fillStyle = '#f1c475';
  ctx.beginPath();
  ctx.moveTo(-17, -11);
  ctx.lineTo(-23, 15);
  ctx.bezierCurveTo(-23, 24, 23, 24, 23, 15);
  ctx.lineTo(17, -11);
  ctx.fill();
  oval(ctx, 0, -11, 17, 6, '#bd7756');
  oval(ctx, -11, -8, 3, 7, '#bd7756');
  oval(ctx, 3, -20, 7, 7, '#da6884');
  oval(ctx, 1, -23, 2, 2, cream);
  smile(ctx, 6);
}

function macaron(ctx, i) {
  ctx.rotate(i % 2 ? .28 : -.28);
  const color = icing[i % icing.length];
  oval(ctx, 0, 0, 26, 11, '#cb958c');
  oval(ctx, 0, 0, 25, 9, cream);
  for (const s of [-1, 1]) {
    oval(ctx, 0, 11 * s, 25, 10, color);
    oval(ctx, 0, 7 * s, 27, 4, color);
    for (let x = -21; x <= 21; x += 6) oval(ctx, x, 6 * s, 1, 1, cream);
  }
  oval(ctx, -10, -15, 6, 2, cream, -.25);
}

function donut(ctx, i) {
  ctx.beginPath();
  ctx.arc(0, 0, 17, 0, Math.PI * 2);
  ctx.lineWidth = 19;
  ctx.strokeStyle = '#cd905b';
  ctx.stroke();
  ctx.lineWidth = 15;
  ctx.strokeStyle = icing[i % icing.length];
  ctx.stroke();
  for (let n = 0; n < 12; n++) {
    ctx.rotate(Math.PI / 6);
    oval(ctx, 0, n % 2 ? 15 : 19, 3, 1.4, [cream, cocoa, '#ffdf89'][n % 3], n * .8);
  }
}

function tulip(ctx, i) {
  ctx.rotate(i % 2 ? -.2 : .2);
  oval(ctx, 0, 13, 2, 17, '#75a082');
  for (const s of [-1, 1]) oval(ctx, s * 10, 16, 5, 14, '#95ba83', s * .75);
  oval(ctx, 0, -12, 10, 17, i % 2 ? '#db7597' : '#e49c56');
  for (const s of [-1, 1]) oval(ctx, s * 8, -9, 9, 18, i % 2 ? '#ed9cb0' : '#f3c57f', s * .5);
}

function cloud(ctx) {
  for (const pad of [2, 0]) {
    const fill = pad ? '#8ca9cc' : '#eaf4ff';
    oval(ctx, 0, -6, 15 + pad, 15 + pad, fill);
    for (const s of [-1, 1]) oval(ctx, s * 16, 3, 12 + pad, 12 + pad, fill);
    oval(ctx, 0, 8, 20 + pad, 9 + pad, fill);
  }
  smile(ctx, 2);
  for (const x of [-13, 0, 13]) oval(ctx, x, 25, 2, 4, '#93bbda', .32);
}

export const extraPlateArt = { bunny, bear, paw, pudding, macaron, donut, tulip, cloud };
