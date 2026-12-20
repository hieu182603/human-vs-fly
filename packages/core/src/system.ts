import type { StateHasher } from './hash.ts';
import type { WorldState } from './world.ts';

/**
 * Fixed system order inside one tick. The order is part of determinism: never reorder without an
 * ADR. Substep phases run SUBSTEPS_PER_TICK times per tick.
 */
export const SYSTEM_PHASES = [
  'commands', // apply held Commands
  'ai', // AI writes Commands (every AI_TICK_DIVISOR ticks)
  'hands', // substep
  'flight', // substep
  'hit', // substep
  'props',
  'perception',
  'emotion',
  'replay',
] as const;
export type SystemPhase = (typeof SYSTEM_PHASES)[number];

export const SUBSTEP_PHASES: ReadonlySet<SystemPhase> = new Set(['hands', 'flight', 'hit']);

export interface StepContext {
  /** Seconds covered by this call: TICK_SECONDS or SUBSTEP_SECONDS. */
  readonly dt: number;
  readonly tick: number;
  /** 0..SUBSTEPS_PER_TICK-1 for substep phases, 0 otherwise. */
  readonly substep: number;
}

export interface SimSystem {
  readonly id: string;
  readonly phase: SystemPhase;
  /** Runs every Nth tick (1 = every tick). */
  readonly tickDivisor: number;
  init?(world: WorldState): void;
  step(world: WorldState, ctx: StepContext): void;
  /**
   * Adds the system's own state (fly velocity, hand pose, ...) to the world hash, so the
   * determinism tests cover it. Systems without state leave this out.
   */
  hashState?(h: StateHasher): void;
}
