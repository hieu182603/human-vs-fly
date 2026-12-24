import * as THREE from 'three/webgpu';
import { SeededRng } from '@hvf/core';

/** Small painted textures of the moonlit bedroom: star cloth and the view behind the curtain. */

type Rgb = readonly [number, number, number];

const rgb = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
/** 1 inside, 0 outside, with an edge `soft` wide around distance 0. */
const cover = (distance: number, soft: number): number => clamp01(0.5 - distance / soft);
/** 0 below `from`, 1 above `to`. */
const ramp = (from: number, to: number, x: number): number => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const blend = (under: Rgb, over: Rgb, amount: number): Rgb => [
  under[0] + (over[0] - under[0]) * amount,
  under[1] + (over[1] - under[1]) * amount,
  under[2] + (over[2] - under[2]) * amount,
];

function painted(
  width: number,
  height: number,
  sample: (x: number, y: number) => Rgb,
): THREE.DataTexture {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = sample(x, y);
      pixels.set([Math.min(255, r), Math.min(255, g), Math.min(255, b), 255], (y * width + x) * 4);
    }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Signed distance to a five-pointed star of outer radius `r`, one point along +y. */
function star(x: number, y: number, r: number): number {
  const half = Math.PI / 5;
  const turn = Math.atan2(x, y);
  const sector = Math.abs(turn - Math.round(turn / (2 * half)) * 2 * half);
  const d = Math.hypot(x, y);
  const px = d * Math.cos(sector);
  const py = d * Math.sin(sector);
  // The edge runs from the tip (r, 0) to the notch between two points.
  const inner = 0.5 * r;
  const ex = inner * Math.cos(half) - r;
  const ey = inner * Math.sin(half);
  return ((px - r) * ey - py * ex) / Math.hypot(ex, ey);
}

/** Signed distance to a crescent moon opening to the upper right. */
function crescent(x: number, y: number, r: number): number {
  return Math.max(Math.hypot(x, y) - r, r * 0.86 - Math.hypot(x - r * 0.46, y - r * 0.28));
}

export interface StarCloth {
  readonly ground: number;
  readonly print: number;
  readonly stars: number;
  readonly moons: number;
  readonly seed: number;
}

/** Side of one repeat of the star print, metres. */
export const STAR_CLOTH_TILE = 0.8;

/** Woven cloth printed with stars and crescent moons. Tiles in both directions. */
export function starCloth({ ground, print, stars, moons, seed }: StarCloth): THREE.DataTexture {
  const size = 512;
  const rng = new SeededRng(seed);
  const marks: { x: number; y: number; r: number; turn: number; moon: boolean }[] = [];
  for (let i = 0; i < 4000 && marks.length < stars + moons; i++) {
    const moon = marks.length < moons;
    const mark = {
      x: rng.nextFloat() * size,
      y: rng.nextFloat() * size,
      r: moon ? 26 + rng.nextFloat() * 7 : 8 + rng.nextFloat() ** 2 * 15,
      turn: (rng.nextFloat() - 0.5) * 0.9,
      moon,
    };
    const crowded = marks.some((m) => {
      const dx = Math.abs(m.x - mark.x);
      const dy = Math.abs(m.y - mark.y);
      const gap = Math.hypot(Math.min(dx, size - dx), Math.min(dy, size - dy));
      return gap < (m.r + mark.r) * 1.35 + 6;
    });
    if (!crowded) marks.push(mark);
  }
  const under = rgb(ground);
  const over = rgb(print);
  const texture = painted(size, size, (x, y) => {
    let amount = 0;
    for (const m of marks) {
      // The nearest copy of the mark, so it continues across the seam of the tile.
      const dx = ((x - m.x + size * 1.5) % size) - size / 2;
      const dy = ((y - m.y + size * 1.5) % size) - size / 2;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > m.r + 2) continue;
      const c = Math.cos(m.turn);
      const s = Math.sin(m.turn);
      const u = dx * c - dy * s;
      const v = dx * s + dy * c;
      amount = Math.max(amount, cover((m.moon ? crescent : star)(u, v, m.r), 2.2));
    }
    const thread = ((x >> 1) + (y >> 1)) % 2 === 0 ? x : y;
    const weave = 0.86 + 0.1 * (thread % 2) + 0.05 * Math.sin(17 * x + 23 * y);
    const [r, g, b] = blend(under, over, amount);
    return [r * weave, g * weave, b * weave];
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** The window opening on the curtain, in metres from its lower edge and from its middle. */
const OPENING = { bottom: 0.26, top: 1.98, half: 0.62, bar: 0.02, middle: 1.12 } as const;
const MOON = { across: 0.13, up: 1.58, radius: 0.105 } as const;

/** Moon, stars and the lit town, as they show through the linen. Covers the whole curtain. */
export function nightView(width: number, height: number): THREE.DataTexture {
  const columns = 256;
  const rows = 384;
  const rng = new SeededRng(27);
  const stars = Array.from({ length: 46 }, () => ({
    across: (rng.nextFloat() - 0.5) * 1.24,
    up: 0.85 + rng.nextFloat() * 1.1,
    size: 0.005 + rng.nextFloat() ** 3 * 0.009,
  }));
  const houses: { from: number; to: number; roof: number; lit: number }[] = [];
  for (let from = -0.64; from < 0.64;) {
    const to = from + 0.07 + rng.nextFloat() * 0.09;
    houses.push({ from, to, roof: 0.5 + rng.nextFloat() * 0.34, lit: rng.nextInt(0, 1000) });
    from = to;
  }
  const linen = rgb(0x8fb4ff);
  return painted(columns, rows, (x, y) => {
    const across = ((x + 0.5) / columns - 0.5) * width;
    const up = ((y + 0.5) / rows) * height;
    const t = (up - OPENING.bottom) / (OPENING.top - OPENING.bottom);
    let colour = blend(rgb(0x8d6be0), rgb(0x2a48b8), ramp(0.1, 0.55, t));
    colour = blend(colour, rgb(0x14226e), ramp(0.5, 1.05, t));
    for (const s of stars)
      colour = blend(
        colour,
        [255, 250, 226],
        Math.exp(-(((across - s.across) ** 2 + (up - s.up) ** 2) / s.size ** 2)),
      );
    const moon = Math.hypot(across - MOON.across, up - MOON.up);
    colour = blend(colour, rgb(0xbcd4ff), 0.75 * Math.exp(-((moon / 0.24) ** 2)));
    const crater = 0.1 * Math.exp(-((Math.hypot(across - 0.16, up - 1.62) / 0.03) ** 2));
    colour = blend(colour, [255, 246, 214], cover(moon - MOON.radius, 0.016) * (1 - crater));
    const house = houses.find((h) => across >= h.from && across < h.to);
    if (house && up < house.roof) {
      colour = blend(rgb(0x1a2560), rgb(0x3a3f94), ramp(0.75, 0.3, up));
      const column = Math.floor((across - house.from) / 0.036);
      const row = Math.floor((house.roof - up) / 0.055);
      const u = ((across - house.from) / 0.036) % 1;
      const v = ((house.roof - up) / 0.055) % 1;
      const lit = (column * 3 + row * 5 + ((column * row) % 3) + house.lit) % 7 < 2;
      if (lit && u > 0.3 && u < 0.8 && v > 0.35 && v < 0.8) colour = rgb(0xffcf7a);
    }
    // The linen softens everything behind it, and the wall around the window lets nothing in.
    colour = blend(colour, linen, 0.13);
    const frame = Math.max(
      Math.abs(across) - OPENING.half,
      OPENING.bottom - up,
      up - OPENING.top,
      OPENING.bar - Math.min(Math.abs(across), Math.abs(up - OPENING.middle)),
    );
    return blend(rgb(0x1c2a5e), colour, cover(frame, 0.03));
  });
}
