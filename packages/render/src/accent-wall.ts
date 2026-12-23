import * as THREE from 'three/webgpu';
import { SeededRng } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';
import { SolidBatch, paint, spill } from './room-geometry.ts';
import { wolfPrint } from './wolf-print.ts';

const SPOTS = [-1.2, 0, 1.2];

/** Local glow at the three lenses, also visible without a post-processing pass. */
function softLens(): THREE.SpriteMaterial {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 4096; i++) {
    const d = Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) / 32;
    pixels.set([255, 230, 160, Math.round(255 * Math.max(0, 1 - d) ** 4)], 4 * i);
  }
  const map = new THREE.DataTexture(pixels, 64, 64);
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return new THREE.SpriteMaterial({
    map,
    opacity: 0.39,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Fixed accent lights. Bake the three pools into the relief instead of adding shadow passes. */
export function buildAccentWall(room: THREE.Group, map: MapDefinition): void {
  const { min, max } = map.bounds;
  const span = max[0] - min[0];
  const wall = new SolidBatch();
  // Recess the relief. The print and the highest tiles stay at the fly's landing plane.
  const backing = -2.009;
  wall.box(0x111118, [span, 2.7, 0.04], [0, 1.35, backing - 0.02]);
  const rng = new SeededRng(47);
  const warm = new THREE.Color(0xfff2c7);
  const rowHeight = 2.7 / 23;
  for (let row = 0; row < 23; row++) {
    for (let x = min[0]; x < max[0];) {
      const width = Math.min(max[0] - x, 0.25 + rng.nextFloat() * 0.43);
      if (width < 0.01) break;
      const depth = 0.003 + rng.nextFloat() * 0.003;
      // Extra vertices along the face keep the light pools continuous across the joints.
      const tile = new THREE.BoxGeometry(width - 0.003, rowHeight - 0.003, depth, 8, 2, 1);
      tile.translate(x + width / 2, rowHeight * (row + 0.5), backing + depth / 2);
      const tone = rng.nextFloat() * 0.48 + 0.7;
      paint(tile, (px, y, z, color) => {
        const drop = 2.7 - y;
        const edge = Math.min(1, 0.1 + (z - backing) / depth);
        const shade = Math.min(1, y + 0.15) * Math.min(1, (max[0] + 0.06 - Math.abs(px)) * 4);
        color.setHex(0x414449).multiplyScalar(tone);
        for (const cx of SPOTS) {
          const distance = (px - cx) / (0.13 + drop * 0.54);
          const pool = Math.exp(-distance * distance) / (0.64 + 9 * drop * drop);
          spill(color, warm, pool * tone);
        }
        color.multiplyScalar(edge * shade);
      });
      wall.add(tile);
      x += width;
    }
  }
  wall.finish(room, 'wall-north', 0.58);
  const trim = new SolidBatch();
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      trim.box(
        0x343339,
        [0.026, 2.7, 0.012],
        [side * (max[0] - 0.2 + i * 0.041), 1.35, -2.005],
        0.002,
      );
    }
  }
  trim.box(0x23232a, [span, 0.01, 0.32], [0, 2.704, -1.85]);
  const light = new THREE.MeshBasicMaterial({ color: 0xfff6d9 });
  light.color.multiplyScalar(3);
  const glow = softLens();
  for (const x of SPOTS) {
    trim.add(
      new THREE.CylinderGeometry(0.074, 0.074, 0.002, 28).translate(x, 2.699, -1.82),
      0x848184,
    );
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.056, 28).rotateX(Math.PI / 2), light);
    lens.position.set(x, 2.697, -1.82);
    room.add(lens);
    const halo = new THREE.Sprite(glow);
    halo.position.set(x, 2.655, -1.735);
    halo.scale.set(0.48, 0.26, 1);
    room.add(halo);
  }
  // Recessed black frame, thin champagne inner bevel and a moonlit print.
  for (const side of [-1, 1]) {
    trim.box(0x101016, [1.46, 0.036, 0.01], [0, 1.69 + side * 0.362, -2.004], 0.001);
    trim.box(0x101016, [0.041, 0.688, 0.01], [side * 0.7095, 1.69, -2.004], 0.001);
    trim.box(0x988c7f, [1.378, 0.004, 0.007], [0, 1.69 + side * 0.342, -2.003]);
    trim.box(0x988c7f, [0.004, 0.68, 0.007], [side * 0.687, 1.69, -2.003]);
  }
  trim.finish(room, 'gallery');
  const print = wolfPrint();
  const picture = new THREE.Mesh(
    new THREE.PlaneGeometry(1.37, 0.68),
    new THREE.MeshStandardMaterial({
      map: print,
      roughness: 0.53,
      emissive: 0xffffff,
      emissiveMap: print,
      emissiveIntensity: 0.19,
    }),
  );
  picture.name = 'wolf-print';
  picture.position.set(0, 1.69, -1.999);
  room.add(picture);
}

// The west wall uses local (u, v) = (-z, y). Each diamond on this grid holds two diffusers.
const STEP = 0.215;
const RISE = (STEP * Math.sqrt(3)) / 2;
const START = -0.37;
const TOP = 2.12;
type Point = readonly [number, number];

export function buildLightPanels(room: THREE.Group, map: MapDefinition): void {
  const { min, max } = map.bounds;
  const panelX = min[0] + 0.002;
  const centers: Point[] = [];
  const vertices: number[] = [];
  const colors: number[] = [];
  const panel = (a: Point, b: Point, c: Point): void => {
    const u = (a[0] + b[0] + c[0]) / 3;
    const v = (a[1] + b[1] + c[1]) / 3;
    centers.push([u, v]);
    const hue = new THREE.Color(0xb37cff).lerp(new THREE.Color(0xff54cb), (u - START) / 2);
    hue.lerp(new THREE.Color(0xffebff), 0.12 + 0.1 * (centers.length % 4));
    const corners = [a, b, c, a];
    for (const [index, end] of corners.entries()) {
      const start = corners[index - 1];
      if (!start) continue;
      vertices.push(panelX, v, -u);
      colors.push(hue.r * 1.6, hue.g * 1.6, hue.b * 1.6);
      for (const p of [start, end]) {
        vertices.push(panelX, v + (p[1] - v) * 0.958, -u - (p[0] - u) * 0.958);
        colors.push(hue.r * 0.92, hue.g * 0.92, hue.b * 0.92);
      }
    }
  };
  const row = (u: number, y: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      const x = u + i * STEP;
      panel([x, y], [x + STEP, y], [x + STEP / 2, y - RISE]);
      panel([x + STEP, y], [x + 1.5 * STEP, y - RISE], [x + STEP / 2, y - RISE]);
    }
  };
  row(START, TOP, 5);
  for (let i = 1; i < 6; i++) row(START + (4 + i / 2) * STEP, TOP - i * RISE, 1);
  row(START + 7 * STEP, TOP - 6 * RISE, 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const panels = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  panels.name = 'triangular-leds';
  room.add(panels);

  const plaster = new THREE.PlaneGeometry(max[2] - min[2], 2.7, 128, 88)
    .rotateY(Math.PI / 2)
    .translate(min[0], 1.35, (min[2] + max[2]) / 2);
  const violet = new THREE.Color(0xb139ff);
  const pink = new THREE.Color(0xff36c5);
  paint(plaster, (_x, y, z, color) => {
    const edge = Math.min(
      1,
      (2.79 - y) * 4,
      (Math.min(z - min[2], max[2] - z) + 0.07) * 3,
      y * 2 + 0.12,
    );
    color.setHex(0x75717e).multiplyScalar(edge);
    for (const [u, v] of centers) {
      const d2 = (u + z) ** 2 + (v - y) ** 2;
      const glow = 0.45 * Math.exp(-d2 * 65) + 0.04 * Math.exp(-d2 * 5);
      spill(color, v > 1.5 ? violet : pink, glow);
    }
    const screen = Math.exp(-8 * ((z + 0.31) ** 2 + (y - 1.13) ** 2));
    spill(color, violet, screen * 0.5);
  });
  const wall = new THREE.Mesh(
    plaster,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
  );
  wall.name = 'wall-west';
  wall.receiveShadow = true;
  room.add(wall);

  // Small hexagonal frames echo the triangular diffusers on the other side of the bend.
  const frames = new SolidBatch();
  for (const [u, v, r] of [
    [1.36, 1.99, 0.155],
    [1.59, 1.93, 0.09],
    [1.52, 1.76, 0.11],
  ] as const) {
    frames.add(
      new THREE.CylinderGeometry(r, r, 0.024, 6).rotateZ(Math.PI / 2).translate(0.012, v, -u),
      0x272635,
    );
    for (let i = 0; i < 6; i++) {
      const edge = (r * Math.sqrt(3)) / 2;
      frames
        .box(0x57525e, [0.034, 0.012, r], [0, edge, 0], 0.002)
        .rotateX((i * Math.PI) / 3)
        .translate(0.026, v, -u);
    }
    frames.add(
      new THREE.OctahedronGeometry(r * 0.41).scale(0.42, 1, 1).translate(0.034, v, -u),
      0xcbbec9,
    );
  }
  const relief = frames.finish(room, 'hexagonal-frames', 0.4);
  relief.geometry.scale(0.06, 1, 1).translate(min[0], 0, 0);
}
