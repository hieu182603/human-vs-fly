/**
 * Deterministic math. +, -, *, / and Math.sqrt are exactly rounded by IEEE 754 and therefore
 * identical in every engine. Math.sin, Math.cos and other transcendental functions are not
 * guaranteed to be, so sim code uses these polynomial versions instead (lint enforces it).
 * See docs/adr/0004-determinism.md.
 */
export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
const HALF_PI = 1.5707963267948966;

/** Reduces x to [-PI, PI] using only exact-rounded operations and Math.round. */
function wrapPi(x: number): number {
  return x - TAU * Math.round(x / TAU);
}

/** Taylor series to x^15 on [-PI/2, PI/2]; max error about 1e-9 there. */
function sinCore(x: number): number {
  const x2 = x * x;
  return (
    x *
    (1 +
      x2 *
        (-1 / 6 +
          x2 *
            (1 / 120 +
              x2 *
                (-1 / 5040 +
                  x2 *
                    (1 / 362880 +
                      x2 * (-1 / 39916800 + x2 * (1 / 6227020800 + x2 * (-1 / 1307674368000))))))))
  );
}

export function dsin(x: number): number {
  let r = wrapPi(x);
  if (r > HALF_PI) r = PI - r;
  else if (r < -HALF_PI) r = -PI - r;
  return sinCore(r);
}

export function dcos(x: number): number {
  return dsin(x + HALF_PI);
}

export function dsqrt(x: number): number {
  return Math.sqrt(x); // exactly rounded per IEEE 754, safe
}

export function clamp(x: number, min: number, max: number): number {
  return x < min ? min : x > max ? max : x;
}
