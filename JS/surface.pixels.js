// Shared by the initial render and worker refresh. R = height, G = legacy, B = roughness.
export function derive(sd, rd, w, h) {
  const n = w * h;
  const hp = new Uint8ClampedArray(n * 4);
  const rp = new Uint8ClampedArray(n * 4);
  const np = new Uint8ClampedArray(n * 4);
  const gray = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = sd[j + 3] / 255;
    const lum = (0.299 * sd[j] + 0.587 * sd[j + 1] + 0.114 * sd[j + 2]) / 255;
    let hv;
    if (rd && rd[j + 1] <= 128) {
      hv = rd[j] / 255;
    } else {
      hv = a * 0.72 + a * (1 - lum) * 0.28;
    }
    if (hv < 0) hv = 0; else if (hv > 1) hv = 1;
    const g = (hv * 255 + 0.5) | 0;
    hp[j] = hp[j + 1] = hp[j + 2] = g; hp[j + 3] = 255;
    // Legacy eyes retain their original finish. Untagged props should not
    // turn glossy just because their colour texture is opaque.
    const rough = !rd ? .92 : rd[j + 1] > 128 ? .42 : rd[j + 2] / 255;
    const r = (((1 - a) + a * rough) * 255 + 0.5) | 0;
    rp[j] = rp[j + 1] = rp[j + 2] = r; rp[j + 3] = 255;
    gray[i] = g / 255;
  }
  for (let y = 0; y < h; y++) {
    const yc = y * w;
    const yp = (y > 0 ? y - 1 : 0) * w;
    const yn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0;
      const xr = x < w - 1 ? x + 1 : w - 1;
      const tl = gray[yp + xl], tc = gray[yp + x], tr = gray[yp + xr];
      const ml = gray[yc + xl], mr = gray[yc + xr];
      const bl = gray[yn + xl], bc = gray[yn + x], br = gray[yn + xr];
      const dx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const dy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const nx = -dx * 2.2, ny = dy * 2.2;
      const il = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const j = (yc + x) * 4;
      np[j] = (nx * il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 1] = (ny * il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 2] = (il * 0.5 + 0.5) * 255 + 0.5 | 0;
      np[j + 3] = 255;
    }
  }
  return { height: hp, roughness: rp, normal: np };
}

