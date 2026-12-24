import { DEFAULT_BODY_PARAMS, bodyPointOffset, type BodyPoint } from '@hvf/hands';
import type { PoseBody } from '@hvf/core';

/**
 * Constants and helpers shared by the worker and the main thread. Kept apart from the Simulation
 * so the main thread can import them without pulling the sim and Rapier into its bundle. The pose
 * buffer layout lives in @hvf/core (pose.ts).
 */

/** Match lengths the player can pick, seconds (decided D-04: 5 minutes default, 3 and 8). */
export const MATCH_DURATIONS = [180, 300, 480] as const;
export type MatchDuration = (typeof MATCH_DURATIONS)[number];
export const DEFAULT_MATCH_SECONDS: MatchDuration = 300;
/** Countdown before the clock runs (MVP-FLOW-04). */
export const COUNTDOWN_SECONDS = 3;

/** Human seated on the bed edge next to the right nightstand (Phase 0 pose and bedroom start point). */
export const PHASE0_HUMAN_SPAWN = [0.75, 0.5, -1.3] as const;

/**
 * A body point (eye, head, shoulder) of a human in the world: agent position plus the offset of
 * its body pose, the same numbers the sim uses. The main thread places the camera with it.
 */
export function humanPoint(
  agent: readonly [number, number, number],
  pose: Pick<PoseBody, 'from' | 'to' | 'progress' | 'yaw'>,
  point: BodyPoint = 'eye',
): [number, number, number] {
  const e = bodyPointOffset(DEFAULT_BODY_PARAMS, pose, point);
  return [agent[0] + e.x, agent[1] + e.y, agent[2] + e.z];
}

/**
 * Expected result of runScriptedMatch(DETERMINISM_GOLDEN.seed, DETERMINISM_GOLDEN.ticks).
 * The Node test and the Playwright test in Chromium both compare against it, so Node and the
 * browser are proven to produce the same state on every tick (MVP-TECH-01). When a change to the
 * sim legitimately changes the result, update the hash here in the same commit.
 * Includes the 3.9 m by 4.3 m bedroom, workstation collisions, assisted flight and sliding, and
 * the proportions of the Blender character.
 */
export const DETERMINISM_GOLDEN = { seed: 20261220, ticks: 3600, hash: 2294449343 } as const;
