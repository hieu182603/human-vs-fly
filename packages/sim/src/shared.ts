import { CAPSULE_COUNT, CAPSULE_STRIDE } from '@hvf/hands';

/**
 * Constants shared by the worker and the main thread. Kept apart from the Simulation so the main
 * thread can import them without pulling the sim and Rapier into its bundle.
 */

/** Floats per hand in a pose buffer: header (human, side, phase, charge, spread) + capsules. */
export const POSE_HAND_STRIDE = 5 + CAPSULE_COUNT * CAPSULE_STRIDE;
/** Floats per fly in a pose buffer: agent id, mode index (FLY_MODES). */
export const POSE_FLY_STRIDE = 2;

export function poseLength(hands: number, flies: number): number {
  return 2 + hands * POSE_HAND_STRIDE + flies * POSE_FLY_STRIDE;
}

/** Human seated on the bed edge next to the right nightstand (Phase 0 pose). */
export const PHASE0_HUMAN_SPAWN = [0.75, 0.5, -1.3] as const;

/**
 * Expected result of runScriptedMatch(DETERMINISM_GOLDEN.seed, DETERMINISM_GOLDEN.ticks).
 * The Node test and the Playwright test in Chromium both compare against it, so Node and the
 * browser are proven to produce the same state on every tick (MVP-TECH-01). When a change to the
 * sim legitimately changes the result, update the hash here in the same commit.
 */
export const DETERMINISM_GOLDEN = { seed: 20261220, ticks: 3600, hash: 3726747086 } as const;
