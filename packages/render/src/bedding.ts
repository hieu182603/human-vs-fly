import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { MapDefinition } from '@hvf/maps';
import { STAR_CLOTH_TILE, starCloth } from './night-prints.ts';
import { paint, piece } from './room-geometry.ts';

/** A small tile of alternating warp and weft, mipmapped so it disappears at room scale. */
function weave(): THREE.DataTexture {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const thread = ((x >> 1) + (y >> 1)) % 2 === 0 ? x : y;
      const value = 179 + 49 * (thread % 2) + 25 * Math.sin(17 * x + 23 * y);
      pixels.set([value, value, value, 255], (y * 64 + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, 64, 64);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function sizeWeave(geometry: THREE.BufferGeometry, width: number, depth: number): void {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * width * 10, uv.getY(i) * depth * 10);
  }
}

/** Shape each sheet once and shade the occluded parts of its folds, even on low settings. */
function tailor(
  geometry: THREE.BufferGeometry,
  width: number,
  depth: number,
  shape: (point: THREE.Vector3) => number,
): THREE.BufferGeometry {
  sizeWeave(geometry, width, depth);
  const vertices = geometry.getAttribute('position');
  const light = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < vertices.count; i++) {
    const shade = shape(p.fromBufferAttribute(vertices, i));
    vertices.setXYZ(i, p.x, p.y, p.z);
    light.setXYZ(i, shade, shade, shade);
  }
  geometry.setAttribute('color', light);
  geometry.computeVertexNormals();
  return geometry;
}

function pillow(size: THREE.Vector3, side: number): THREE.BufferGeometry {
  const width = size.x / 2 - 0.012;
  return tailor(new THREE.BoxGeometry(2, 2, 2, 32, 2, 18), width, size.z, (p) => {
    const { x, y, z } = p;
    const fill = Math.max(0, (1 - x * x) * (1 - z * z)) ** 0.42;
    const crease = Math.sin(21 * x + 3 * z + side) + Math.sin(14 * z - 4 * x + side);
    const seam = y === 0 ? 1 : 0;
    p.set(
      x * (width / 2 - 0.012 * z ** 6 + 0.005 * seam),
      y * (0.005 + fill * size.y * 0.48) + 0.0035 * crease * (1 - fill) - 0.017 * z,
      z * (size.z / 2 - 0.012 * x ** 6 + 0.005 * seam),
    );
    return 0.65 + 0.36 * fill + 0.06 * crease + 0.75 * seam;
  });
}

function bell(t: number): number {
  return Math.exp(-t * t);
}

function duvet(size: THREE.Vector3, ridge: THREE.Vector3): THREE.BufferGeometry {
  const width = size.x + 0.32;
  const depth = size.z + 0.15;
  const grid = new THREE.PlaneGeometry(width, depth, 104, 80).rotateX(-Math.PI / 2);
  return tailor(grid, width, depth, (p) => {
    const x = p.x;
    const z = p.z + 0.075;
    // Bend the cloth around the nearest edge. Extra length gathers at the two foot corners.
    const dx = Math.max(0, Math.abs(x) - size.x / 2 + 0.065);
    const dz = Math.max(0, z - size.z / 2 + 0.065);
    const distance = Math.hypot(dx, dz);
    const angle = Math.min(Math.PI / 2, distance / 0.1);
    const drop = 0.1 * (1 - Math.cos(angle)) + distance - 0.1 * angle;
    const gathers = Math.sin(27 * x + 17 * z) + 0.5 * Math.sin(18 * x - 32 * z);
    const bend = distance ? 1 - (0.1 * Math.sin(angle) + drop * 0.08 * gathers) / distance : 0;
    const ripple = Math.sin(23 * z + 4 * x + Math.sin(9 * x)) + 0.6 * Math.sin(37 * x + 15 * z);
    const tuck = bell((Math.abs(x) - 0.62) / 0.28) * Math.sin(36 * z + 5 * Math.sin(7 * x + z));
    const stitch = Math.cos(31 * x + 0.6 * ripple) ** 32;
    const crease =
      bell((x + 0.42 * z + 0.51) / 0.047) * bell((z + 0.23) / 0.33) +
      bell((z - 0.2 * x - 0.32) / 0.045) * bell((x - 0.51) / 0.25) +
      bell((x - 0.17 * z + 0.08) / 0.07) * bell((z - 0.53) / 0.21);
    const hem = Math.min(width / 2 - Math.abs(x), depth / 2 - p.z);
    const head = z + size.z / 2;
    const turn = Math.max(0, 1 - head / 0.064);
    p.set(
      x - Math.sign(x) * dx * bend,
      size.y / 2 +
        0.003 * ripple +
        0.022 * crease +
        0.009 * tuck -
        0.0018 * stitch -
        drop -
        0.05 * turn ** 2,
      z - dz * bend + 0.015 * Math.sin(7 * x) + 0.025 * turn ** 2,
    );
    const shadow = bell((z - ridge.z - 0.09) / 0.065) * bell(((x - ridge.x) / 0.48) ** 3);
    const binding = hem < 0.01 ? 0.38 : hem < 0.03 ? -0.26 : head < 0.16 ? 0.23 : 0;
    return (
      1 +
      binding +
      0.04 * ripple +
      0.18 * crease +
      0.1 * tuck -
      0.13 * stitch -
      0.5 * shadow -
      0.5 * turn
    );
  });
}

/** Fold back over the front lip so the hiding place stays on the near face of the roll. */
function rolledEdge(size: THREE.Vector3): THREE.BufferGeometry {
  const grid = new THREE.PlaneGeometry(2, 2, 48, 14).rotateX(-Math.PI / 2);
  return tailor(grid, size.x, size.z, (p) => {
    const x = p.x;
    // The eleventh row sits exactly at the map's landing point (angle pi).
    const angle = ((p.z + 1) * 7 * Math.PI) / 11;
    const wave = 0.022 * Math.sin(5 * x) + 0.009 * Math.sin(14 * x);
    const curl = Math.sin(angle);
    p.set(
      (x * size.x) / 2,
      size.y * (0.72 * curl - 0.36 * (1 + Math.cos(angle))) - 0.055 * x ** 4 + wave * 0.38,
      (-Math.cos(angle) * size.z) / 2 + wave,
    );
    return 0.84 + 0.34 * curl + wave * 5 + (Math.abs(angle - Math.PI) < 0.13 ? 0.36 : 0);
  });
}

export function buildBedding(room: THREE.Group, map: MapDefinition): void {
  const linen = weave();
  function starPrint(ground: number, print: number, stars: number, moons: number, seed: number) {
    const texture = starCloth({ ground, print, stars, moons, seed });
    // The cloth UVs count tenths of a metre (sizeWeave).
    texture.repeat.setScalar(0.1 / STAR_CLOTH_TILE);
    return texture;
  }
  function cloth(
    group: THREE.Group,
    geometry: THREE.BufferGeometry,
    color: number,
    map: THREE.Texture = linen,
  ) {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 1,
      map,
      vertexColors: geometry.hasAttribute('color'),
      side: geometry instanceof THREE.PlaneGeometry ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  const { group, size } = piece(room, map, 'mattress');
  const base = new RoundedBoxGeometry(size.x, 0.08, size.z, 2, 0.012);
  sizeWeave(base, size.x, size.z);
  cloth(group, base, 0x353644).position.y = 0.04 - size.y / 2;
  const sheet = new RoundedBoxGeometry(size.x, size.y - 0.08, size.z, 2, 0.042);
  sizeWeave(sheet, size.x, size.z);
  cloth(group, sheet, 0x7f86ad).position.y = 0.04;
  const pillows = piece(room, map, 'pillow');
  // Contact darkening under the two pillows also works when mobile shadows are disabled.
  const contact = new THREE.PlaneGeometry(size.x - 0.1, 0.72, 48, 24).rotateX(-Math.PI / 2);
  paint(contact, (x, _y, z, c) => {
    const d = (Math.abs(x) - pillows.size.x / 4) / 0.34;
    const amount = Math.exp(-(d ** 4 + ((z + 0.12) / 0.23) ** 4));
    c.setScalar(1 - 0.78 * amount);
  });
  const shadow = new THREE.Mesh(
    contact,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.MultiplyBlending,
      toneMapped: false,
    }),
  );
  shadow.position.set(0, size.y / 2 + 0.0005, -size.z / 2 + 0.41);
  group.add(shadow);
  const pillowcase = starPrint(0xc6cdf6, 0xf5c35c, 26, 3, 11);
  for (const side of [-1, 1]) {
    const cushion = cloth(pillows.group, pillow(pillows.size, side), 0xffffff, pillowcase);
    cushion.position.x = (side * pillows.size.x) / 4;
    cushion.rotation.y = side * 0.04;
  }
  const blanket = piece(room, map, 'blanket');
  const fold = piece(room, map, 'blanket-fold');
  const ridge = fold.group.position.clone().sub(blanket.group.position);
  const night = starPrint(0x3a55bd, 0xffce62, 34, 4, 5);
  cloth(blanket.group, duvet(blanket.size, ridge), 0xffffff, night);
  cloth(fold.group, rolledEdge(fold.size), 0xffffff, night);
}
