// Pure optical helpers shared by the worker and CPU validation. Values are linear.
export function refract(dir, n, eta, out) {
  // Equal media never bend, even when a normal map tilts the shading normal.
  if (eta === 1) { out.copy(dir); return true; }
  const c = Math.max(0, Math.min(1, -dir.dot(n)));
  const k = 1 - eta * eta * (1 - c * c);
  if (k < 0) return false;
  out.copy(dir).multiplyScalar(eta).addScaledVector(n, eta * c - Math.sqrt(k)).normalize();
  return true;
}
export function fresnel(c, n1, n2) {
  if (n1 === n2) return 0;
  const sin2 = (n1 / n2) ** 2 * Math.max(0, 1 - c * c);
  if (sin2 >= 1) return 1;
  const ct = Math.sqrt(1 - sin2);
  const rs = (n1 * c - n2 * ct) / Math.max(1e-12, n1 * c + n2 * ct);
  const rp = (n1 * ct - n2 * c) / Math.max(1e-12, n1 * ct + n2 * c);
  return (rs * rs + rp * rp) * 0.5;
}
function texel(i, size, wrap) {
  if (wrap === 1000) return ((i % size) + size) % size;
  if (wrap === 1002) {
    const period = 2 * size, j = ((i % period) + period) % period;
    return j < size ? j : period - 1 - j;
  }
  return Math.max(0, Math.min(size - 1, i));
}
// The byte data is not sRGB: normal maps encode vectors, not light. flipY is
// Three's upload orientation; RGBA row zero is the source image's first row.
export function sampleNormal(map, u, v, out) {
  const x = u * map.width - 0.5;
  const y = (map.flipY ? 1 - v : v) * map.height - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const x0 = texel(ix, map.width, map.wrapS), x1 = texel(ix + 1, map.width, map.wrapS);
  const y0 = texel(iy, map.height, map.wrapT), y1 = texel(iy + 1, map.height, map.wrapT);
  const a = (y0 * map.width + x0) * 4, b = (y0 * map.width + x1) * 4;
  const c = (y1 * map.width + x0) * 4, d = (y1 * map.width + x1) * 4;
  const value = channel => ((map.data[a + channel] * (1 - fx) + map.data[b + channel] * fx) * (1 - fy)
    + (map.data[c + channel] * (1 - fx) + map.data[d + channel] * fx) * fy) / 255 * 2 - 1;
  return out.set(value(0) * (map.scale?.[0] ?? 1), value(1) * (map.scale?.[1] ?? 1), value(2)).normalize();
}
