import type { SimSystem } from '@hvf/core';

/**
 * Reduced hand skeleton kept by the sim (TDD 3.6): shoulder, elbow, wrist, 5 fingers x 3
 * phalanges. Each phalanx is one capsule; the palm is one box. The render mesh follows this pose
 * through IK in @hvf/render.
 */
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'little'] as const;
export const PHALANGES = ['proximal', 'middle', 'distal'] as const;
export type Finger = (typeof FINGERS)[number];
export type Phalanx = (typeof PHALANGES)[number];

export interface CapsuleSpec {
  readonly id: string;
  readonly finger: Finger;
  readonly phalanx: Phalanx;
  /** metres */
  readonly length: number;
  readonly radius: number;
}

/** Adult hand starting values (metres); measured and locked in Phase 0. */
const LENGTHS: Record<Finger, readonly [number, number, number]> = {
  thumb: [0.046, 0.032, 0.027],
  index: [0.046, 0.026, 0.021],
  middle: [0.05, 0.031, 0.023],
  ring: [0.047, 0.03, 0.023],
  little: [0.038, 0.021, 0.019],
};

export const HAND_CAPSULES: readonly CapsuleSpec[] = FINGERS.flatMap((finger) =>
  PHALANGES.map((phalanx, i) => ({
    id: `${finger}.${phalanx}`,
    finger,
    phalanx,
    length: LENGTHS[finger][i] as number,
    radius: finger === 'thumb' ? 0.011 : 0.009,
  })),
);

export const PALM_HALF_EXTENTS = [0.042, 0.012, 0.048] as const;

export interface HandParams {
  /** Seconds a hand stays slowed after a hard miss on a hard surface (Hand Pain). */
  readonly handPainSeconds: number;
  /** Finger spread in radians at zero power and at full power (spread grows with force and rage). */
  readonly spreadAtRest: number;
  readonly spreadAtFullPower: number;
  /** Top hand speed, m/s (Gate 0 harness tests up to 15 m/s). */
  readonly maxHandSpeed: number;
}

export const DEFAULT_HAND_PARAMS: HandParams = {
  handPainSeconds: 3,
  spreadAtRest: 0.05,
  spreadAtFullPower: 0.22,
  maxHandSpeed: 15,
};

/** Hands system (substep phase). STUB: procedural swing comes in Phase 0 and M2. */
export function createHandsSystem(
  params: HandParams = DEFAULT_HAND_PARAMS,
): SimSystem & { readonly params: HandParams } {
  return { id: 'hands', phase: 'hands', tickDivisor: 1, params, step: () => {} };
}
