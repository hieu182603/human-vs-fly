import { dcos, dsin } from './dmath.ts';

/**
 * Small deterministic vector and collision helpers shared by the sim systems. Only +, -, *, / and
 * Math.sqrt are used, so results are bit-identical in every engine (ADR 0004).
 *
 * Static map collision is a list of axis-aligned boxes (StaticBox). @hvf/maps turns a map
 * definition into this list, so flight, hands and hit can collide with the world without
 * depending on the map schema.
 */
export interface V3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });
export const vAdd = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vSub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vScale = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
/** a + b * s */
export const vMad = (a: V3, b: V3, s: number): V3 => ({
  x: a.x + b.x * s,
  y: a.y + b.y * s,
  z: a.z + b.z * s,
});
export const vDot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vCross = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const vLen = (a: V3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const vDist = (a: V3, b: V3): number => vLen(vSub(a, b));
export const vLerp = (a: V3, b: V3, t: number): V3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

/** Unit vector, or `fallback` when the input is (almost) zero. */
export function vNorm(a: V3, fallback: V3 = { x: 0, y: 1, z: 0 }): V3 {
  const l = vLen(a);
  return l > 1e-12 ? vScale(a, 1 / l) : { ...fallback };
}

/** Clamps the length of a to at most max. */
export function vClampLen(a: V3, max: number): V3 {
  const l = vLen(a);
  return l > max && l > 0 ? vScale(a, max / l) : a;
}

export function vFromArray(a: ArrayLike<number>, offset = 0): V3 {
  return { x: a[offset] as number, y: a[offset + 1] as number, z: a[offset + 2] as number };
}

export function vToArray(v: V3, out: { [i: number]: number }, offset = 0): void {
  out[offset] = v.x;
  out[offset + 1] = v.y;
  out[offset + 2] = v.z;
}

/** Closest point on segment AB to P: returns its parameter s in [0, 1] and the distance. */
export function segmentPointDistance(a: V3, b: V3, p: V3): { s: number; dist: number } {
  const ab = vSub(b, a);
  const denom = vDot(ab, ab);
  let s = denom > 0 ? vDot(vSub(p, a), ab) / denom : 0;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  return { s, dist: vDist(vMad(a, ab, s), p) };
}

/** Quaternion (x, y, z, w) from an orthonormal basis given as the columns right, up, back. */
export function quatFromBasis(right: V3, up: V3, back: V3): [number, number, number, number] {
  const m00 = right.x,
    m11 = up.y,
    m22 = back.z;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(up.z - back.y) * s, (back.x - right.z) * s, (right.y - up.x) * s, 0.25 / s];
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return [0.25 * s, (up.x + right.y) / s, (back.x + right.z) / s, (up.z - back.y) / s];
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return [(up.x + right.y) / s, 0.25 * s, (back.y + up.z) / s, (back.x - right.z) / s];
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return [(back.x + right.z) / s, (back.y + up.z) / s, 0.25 * s, (right.y - up.x) / s];
}

export interface StaticBox {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  /** Hard surfaces let a strike pinch the fly; soft ones only stun it (MVP-HIT-02). */
  readonly hardness: 'hard' | 'soft';
  readonly landable: boolean;
}

export interface SweepHit {
  /** Fraction of the motion at first contact, 0..1. */
  readonly t: number;
  /** Outward face normal of the box at the contact. */
  readonly normal: V3;
  readonly box: StaticBox;
}

/**
 * Sweeps a sphere of radius r from p along delta against boxes inflated by r (slab method).
 * Box edges and corners are treated as square, which is conservative for a sphere. A box the
 * sphere already overlaps at the start is skipped, so nothing can get stuck inside a box.
 */
export function sweepSphere(
  boxes: readonly StaticBox[],
  p: V3,
  delta: V3,
  r: number,
  filter?: (box: StaticBox) => boolean,
): SweepHit | null {
  let best: SweepHit | null = null;
  const o = [p.x, p.y, p.z];
  const d = [delta.x, delta.y, delta.z];
  for (const box of boxes) {
    if (filter && !filter(box)) continue;
    let tNear = -Infinity;
    let tFar = Infinity;
    let axis = -1;
    let sign = 0;
    let inside = true;
    let miss = false;
    for (let i = 0; i < 3; i++) {
      const lo = (box.min[i] as number) - r;
      const hi = (box.max[i] as number) + r;
      const oi = o[i] as number;
      const di = d[i] as number;
      if (oi <= lo || oi >= hi) inside = false;
      if (di === 0) {
        if (oi <= lo || oi >= hi) {
          miss = true;
          break;
        }
        continue;
      }
      let t1 = (lo - oi) / di;
      let t2 = (hi - oi) / di;
      let s = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        s = 1;
      }
      if (t1 > tNear) {
        tNear = t1;
        axis = i;
        sign = s;
      }
      if (t2 < tFar) tFar = t2;
      if (tNear > tFar) {
        miss = true;
        break;
      }
    }
    if (miss || inside || axis < 0) continue;
    if (tFar < 0 || tNear > 1 || tNear < 0) continue;
    if (!best || tNear < best.t) {
      const normal = { x: 0, y: 0, z: 0 };
      if (axis === 0) normal.x = sign;
      else if (axis === 1) normal.y = sign;
      else normal.z = sign;
      best = { t: tNear, normal, box };
    }
  }
  return best;
}

/** Distance from a point to the surface of a box (0 when inside). */
export function pointBoxDistance(box: StaticBox, p: V3): number {
  const c = [p.x, p.y, p.z];
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const v = c[i] as number;
    const lo = box.min[i] as number;
    const hi = box.max[i] as number;
    const e = v < lo ? lo - v : v > hi ? v - hi : 0;
    sum += e * e;
  }
  return Math.sqrt(sum);
}

/**
 * Finds the box face a sphere is resting on: the nearest box whose surface is within r + tol of
 * the centre. Returns the outward normal of the face the centre lies outside of.
 */
export function restingFace(
  boxes: readonly StaticBox[],
  p: V3,
  r: number,
  tol: number,
  filter?: (box: StaticBox) => boolean,
): { box: StaticBox; normal: V3; dist: number } | null {
  let best: { box: StaticBox; normal: V3; dist: number } | null = null;
  const c = [p.x, p.y, p.z];
  for (const box of boxes) {
    if (filter && !filter(box)) continue;
    const dist = pointBoxDistance(box, p);
    if (dist > r + tol || dist <= 0) continue;
    if (best && dist >= best.dist) continue;
    // Pick the axis with the largest outside distance as the face normal.
    let axis = 0;
    let sign = 0;
    let bestOut = 0;
    for (let i = 0; i < 3; i++) {
      const v = c[i] as number;
      const lo = box.min[i] as number;
      const hi = box.max[i] as number;
      const out = v < lo ? lo - v : v > hi ? v - hi : 0;
      if (out > bestOut) {
        bestOut = out;
        axis = i;
        sign = v < lo ? -1 : 1;
      }
    }
    const normal = { x: 0, y: 0, z: 0 };
    if (axis === 0) normal.x = sign;
    else if (axis === 1) normal.y = sign;
    else normal.z = sign;
    best = { box, normal, dist };
  }
  return best;
}

/**
 * Rotates the unit vector `from` toward the unit vector `to` by at most maxAngle radians
 * (Rodrigues formula with the deterministic dsin/dcos).
 */
export function rotateTowards(from: V3, to: V3, maxAngle: number): V3 {
  const c = vDot(from, to);
  if (c >= dcos(maxAngle)) return { ...to };
  let axis = vCross(from, to);
  const l = vLen(axis);
  if (l < 1e-9) {
    const helper = Math.abs(from.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
    axis = vNorm(vCross(from, helper));
  } else {
    axis = vScale(axis, 1 / l);
  }
  const cs = dcos(maxAngle);
  const sn = dsin(maxAngle);
  const r = vAdd(
    vAdd(vScale(from, cs), vScale(vCross(axis, from), sn)),
    vScale(axis, vDot(axis, from) * (1 - cs)),
  );
  return vNorm(r, from);
}
