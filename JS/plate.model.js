import { BufferGeometry, Float32BufferAttribute } from 'three';

// Keep the whole supporting disk flat. Only the underside of the rolled edge
// is fluted; marks, projected light and contacts all use the circular top.
export function makePlateGeometry(radius) {
  const geometry = new BufferGeometry();
  const segments = 192;
  const positions = [], colors = [], uvs = [], indices = [];
  const top = .1;
  geometry.parameters = { radiusTop: radius, height: top * 2, radialSegments: segments };

  // Radius fraction, local height, linear glaze value, depth of petal fluting.
  // The subtle value changes keep the profile readable under ambient light.
  function ring(r, y, value, flute = 0) {
    const start = positions.length / 3;
    const count = r ? segments : 1;
    for (let i = 0; i < count; i++) {
      const angle = i * 2 * Math.PI / segments;
      const petal = .5 - .5 * Math.cos(24 * angle);
      const distance = r - flute * petal;
      const x = distance * Math.sin(angle), z = distance * Math.cos(angle);
      positions.push(radius * x, y, radius * z);
      uvs.push(.5 + z / 2, .5 + x / 2);
      const shade = value - flute * 4 * petal;
      colors.push(shade, shade, shade);
      if (!start) continue;
      const next = (i + 1) % segments;
      if (start === 1) indices.push(0, start + i, start + next);
      else if (r) {
        const prev = start - segments;
        indices.push(prev + i, start + i, start + next, prev + i, start + next, prev + next);
      }
    }
    if (!r && start) {
      const prev = start - segments;
      for (let i = 0; i < segments; i++) indices.push(prev + i, start, prev + (i + 1) % segments);
    }
  }

  ring(0, top, 1);
  ring(.69, top, 1);
  ring(.72, top, .94);
  ring(.735, top, .89);
  ring(.76, top, 1);
  ring(.95, top, 1);
  ring(.963, top, .86);
  ring(.973, top, 1.08);
  ring(.99, top, 1.05);
  ring(1, top, .97);
  const capEnd = indices.length;
  ring(1, .087, .98);
  ring(.998, .067, 1.04, .001);
  ring(.992, .046, .95, .004);
  ring(.979, .027, .82, .009);
  ring(.949, .008, .9, .013);
  ring(.89, -.014, .92, .012);
  ring(.77, -.035, .9, .004);
  ring(.64, -.043, .88);
  ring(.61, -.05, .82);
  const sideEnd = indices.length;
  ring(.599, -.068, .91);
  ring(.595, -.091, .96);
  ring(.588, -top, .93);
  ring(.554, -top, .88);
  ring(.547, -.092, .84);
  ring(.544, -.066, .82);
  ring(.531, -.048, .8);
  ring(.49, -.043, .85);
  ring(0, -.04, .9);

  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.addGroup(capEnd, sideEnd - capEnd, 0);
  geometry.addGroup(0, capEnd, 1);
  geometry.addGroup(sideEnd, indices.length - sideEnd, 2);
  geometry.computeVertexNormals();
  return geometry;
}
