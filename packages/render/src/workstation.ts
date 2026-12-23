import * as THREE from 'three/webgpu';
import type { MapDefinition } from '@hvf/maps';
import { paint, piece, SolidBatch } from './room-geometry.ts';

/** The monitor and woven chair use small, mipmapped textures even on the WebGL fallback. */
function texture(pixels: Uint8Array, width: number, height: number): THREE.DataTexture {
  const map = new THREE.DataTexture(pixels, width, height);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Pink sunset over angular ridgelines. Reflect the skyline in the ripples at the bottom. */
function wallpaper(): THREE.DataTexture {
  const pixels = new Uint8Array(512 * 256 * 4);
  const peaks = [
    [0.6, 0.48, 0.74, 0.5, 0.54, 0.42, 0.46, 0.4, 0.58, 0.47, 0.67, 0.55, 0.71],
    [0.72, 0.56, 0.43, 0.5, 0.4, 0.31, 0.36, 0.33, 0.42, 0.39, 0.51, 0.47, 0.63],
    [0.48, 0.36, 0.41, 0.33, 0.3, 0.26, 0.28, 0.21, 0.26, 0.33, 0.36, 0.5, 0.41],
  ];
  const swatch = (rgb: number) => new THREE.Color(rgb).convertLinearToSRGB();
  const sky = swatch(0x6442cc);
  const horizon = swatch(0xff99cf);
  const sun = swatch(0xfff4da);
  const far = swatch(0xbf64cd);
  const mid = swatch(0x733cae);
  const near = swatch(0x281f65);
  const color = new THREE.Color();
  for (let x = 0; x < 512; x++) {
    const u = x / 512;
    const heights = peaks.map((ridge) => {
      const n = u * (ridge.length - 1);
      const i = Math.floor(n);
      return THREE.MathUtils.lerp(ridge[i] ?? 0, ridge[i + 1] ?? 0, n - i);
    });
    for (let y = 0; y < 256; y++) {
      const v = y / 256;
      const ripple = Math.sin(y * 3.7 + x * 0.046) * Math.cos(y * 2.2);
      const h = v < 0.21 ? 0.42 - v + ripple * 0.055 : v;
      const radius = (2 * u - 1.08) ** 2 + (h - 0.55) ** 2;
      color.copy(horizon).lerp(sky, Math.max(0, h - 0.5) * 2);
      color.lerp(sun, radius < 0.031 ? 1 : 0.75 * Math.exp(-9 * radius));
      if (h < (heights[0] ?? 0)) color.copy(far);
      if (h < (heights[1] ?? 0)) color.copy(mid);
      if (h < (heights[2] ?? 0)) color.copy(near);
      if (v < 0.21) color.lerp(horizon, 0.3 + ripple * 0.17);
      const offset = (y * 512 + x) * 4;
      pixels[offset] = color.r * 255;
      pixels[offset + 1] = color.g * 255;
      pixels[offset + 2] = color.b * 255;
      pixels[offset + 3] = 255;
    }
  }
  return texture(pixels, 512, 256);
}

function monitor(group: THREE.Group, size: THREE.Vector3): void {
  const frame = new SolidBatch();
  const face = size.x / 2;
  frame.box(0x1a1924, [size.x - 0.016, 0.25, 0.3], [-0.008, 0, 0], 0.016);
  frame.box(0x0f1016, [0.024, size.y, size.z], [face - 0.012, 0, 0], 0.005);
  frame.box(0xb5dce8, [0.001, 0.002, 0.009], [face, -size.y / 2 + 0.009, -0.35]);
  frame.finish(group, 'display-bezel', 0.37);
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(size.z - 0.019, size.y - 0.03),
    new THREE.MeshBasicMaterial({ map: wallpaper(), toneMapped: false }),
  );
  panel.rotation.y = Math.PI / 2;
  panel.position.set(face + 0.001, 0.006, 0);
  group.add(panel);
}

function desktop(group: THREE.Group, size: THREE.Vector3): void {
  const desk = new SolidBatch();
  const top = size.y / 2;
  desk.box(0x726879, [size.x, size.y, size.z], [0, 0, 0], 0.006);
  desk.box(0x272634, [size.x - 0.03, 0.014, size.z - 0.06], [-0.015, -top, 0], 0.005);
  desk.box(0x191723, [0.213, 0.004, 0.78], [0, top + 0.002, 0.052], 0.002);
  desk.box(0x12111a, [0.112, 0.012, 0.316], [0.006, top + 0.01, 0.157], 0.005);
  desk.box(0xb165c8, [0.097, 0.002, 0.296], [0.006, top + 0.016, 0.157]);
  // Stagger the key rows and keep the space bar as a single cap.
  for (let row = 0; row < 5; row++) {
    for (let k = 0; k < 15; k++) {
      if (row === 4 && k > 3 && k < 10) continue;
      const bar = row === 4 && k === 3;
      const z = 0.29 - (k + (bar ? 3 : 0)) * 0.019 - (row % 2) * 0.004;
      desk.box(
        k === 0 && row === 0 ? 0xf092bc : 0x403a4d,
        [0.0165, 0.008, bar ? 0.131 : 0.0165],
        [row * 0.019 - 0.032, top + 0.021, z],
      );
    }
  }
  desk.add(
    new THREE.SphereGeometry(1, 18, 12)
      .scale(0.055, 0.027, 0.034)
      .translate(0, top + 0.006, -0.168),
    0x332e40,
  );
  desk.box(0xcfaafa, [0.018, 0.009, 0.005], [-0.02, top + 0.03, -0.168], 0.002);
  desk.finish(group, 'desktop-and-controls', 0.5);

  // A soft pool of reflected screen light on the laminate, without another scene light.
  const glow = new THREE.PlaneGeometry(size.x - 0.012, size.z - 0.012, 6, 56).rotateX(-Math.PI / 2);
  paint(glow, (x, _y, z, color) => {
    const light = (0.085 - 0.33 * x) * Math.exp(-3 * z * z);
    color.setRGB(light * (1 - z), light * 0.28, light * 1.45);
  });
  const reflection = new THREE.Mesh(
    glow,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  );
  reflection.position.y = top + 0.0003;
  group.add(reflection);
}

function seat(group: THREE.Group, size: THREE.Vector3): void {
  const frame = new SolidBatch();
  frame.box(0x363341, [size.x, size.y, size.z], [0, 0, 0], 0.029);
  frame.box(0x1e1f28, [0.27, 0.047, 0.34], [0, -0.04, 0], 0.023);
  for (const side of [-1, 1]) {
    const z = (side * size.z) / 2;
    frame.box(0x313443, [0.034, 0.224, 0.019], [0.062, 0.087, z], 0.009);
    frame.box(0x272832, [0.189, 0.032, 0.05], [0.019, 0.206, z], 0.015);
  }
  const floor = -group.position.y;
  frame.add(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 16).translate(0, -0.162, 0), 0x9f99af);
  frame.add(
    new THREE.CylinderGeometry(0.032, 0.037, 0.2, 16).translate(0, floor + 0.17, 0),
    0x23232c,
  );
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 0.4;
    frame
      .box(0x454554, [0.186, 0.032, 0.036], [0, 0, 0], 0.01)
      .rotateZ(-0.2)
      .translate(0.09, floor + 0.07, 0)
      .rotateY(angle);
    frame.add(
      new THREE.CylinderGeometry(0.023, 0.023, 0.039, 14)
        .rotateX(Math.PI / 2)
        .translate(0.17, floor + 0.023, 0)
        .rotateY(angle),
      0x13141e,
    );
  }
  frame.finish(group, 'chair-base', 0.55);
}

/** Shape the sling and the perimeter tubing from the same lumbar curve. */
function backrest(group: THREE.Group, size: THREE.Vector3): void {
  function point(u: number, v: number): THREE.Vector3 {
    const waist = Math.sin(Math.PI * v);
    return new THREE.Vector3(
      0.015 * v - 0.012 * waist - 0.014 * u ** 2,
      (v - 0.5) * (size.y - 0.024 - 0.075 * u ** 8),
      u * (size.z / 2 - 0.014 - 0.029 * waist),
    );
  }
  const sling = new THREE.PlaneGeometry(1, 1, 28, 22);
  const uv = sling.getAttribute('uv');
  const vertices = sling.getAttribute('position');
  for (let i = 0; i < uv.count; i++) {
    const p = point(1 - 2 * uv.getX(i), uv.getY(i));
    vertices.setXYZ(i, p.x, p.y, p.z);
  }
  sling.computeVertexNormals();
  const fabric = texture(
    new Uint8Array([28, 25, 40, 255, 80, 77, 97, 255, 60, 57, 72, 255, 12, 12, 18, 94]),
    2,
    2,
  );
  fabric.wrapS = fabric.wrapT = THREE.RepeatWrapping;
  fabric.repeat.set(100, 156);
  const material = new THREE.MeshStandardMaterial({
    map: fabric,
    roughness: 1,
    transparent: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  group.add(new THREE.Mesh(sling, material));

  const frame = new SolidBatch();
  const rim: THREE.Vector3[] = [];
  for (const side of [1, -1]) {
    for (let i = 0; i < 14; i++) rim.push(point(side * ((2 * i) / 14 - 1), side > 0 ? 0 : 1));
    for (let i = 0; i < 12; i++) rim.push(point(side, side > 0 ? i / 12 : 1 - i / 12));
    const rail = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.045, -0.358, 0.09 * side),
      new THREE.Vector3(0.009, -0.286, 0.115 * side),
      new THREE.Vector3(0.01, -0.074, 0.158 * side),
      point(side, 0.55),
    ]);
    frame.add(new THREE.TubeGeometry(rail, 16, 0.015, 8), 0x545461);
  }
  frame.add(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 104, 0.012, 8, true),
    0x1e1d28,
  );
  for (let i = 0; i < 6; i++)
    frame.box(0x252330, [0.014, 0.012, 0.292], [0.013, -0.154 + 0.02 * i, 0], 0.005);
  frame.finish(group, 'chair-frame', 0.48);
}

export function buildWorkstation(room: THREE.Group, map: MapDefinition): void {
  const parts = { desk: desktop, monitor, 'chair-seat': seat, 'chair-back': backrest };
  for (const [id, build] of Object.entries(parts)) {
    const { group, size } = piece(room, map, id);
    build(group, size);
  }
}
