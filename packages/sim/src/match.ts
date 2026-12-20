import {
  SIM_HZ,
  SeededRng,
  type AgentSpec,
  type LightState,
  type Role,
  type SimSystem,
  type StateHasher,
  type WorldState,
} from '@hvf/core';
import type { FlightSystem } from '@hvf/flight';
import type { MapDefinition } from '@hvf/maps';

import { COUNTDOWN_SECONDS, DEFAULT_MATCH_SECONDS } from './shared.ts';

export { COUNTDOWN_SECONDS, DEFAULT_MATCH_SECONDS, MATCH_DURATIONS } from './shared.ts';
export type { MatchDuration } from './shared.ts';

export const MATCH_PHASES = ['countdown', 'playing', 'ended'] as const;
export type MatchPhase = (typeof MATCH_PHASES)[number];

export interface MatchConfig {
  readonly durationSeconds: number;
  readonly countdownSeconds: number;
}

export interface MatchResult {
  readonly winner: 'human' | 'fly';
  readonly reason: 'kill' | 'timeout';
  readonly tick: number;
}

export interface MatchState {
  phase: MatchPhase;
  countdownTicks: number;
  ticksLeft: number;
  /** Bedroom lights (MVP-MAP-02). The match starts with the lights off; switching arrives in M3. */
  lights: LightState;
  result: MatchResult | null;
}

export interface MatchSystem extends SimSystem {
  readonly state: MatchState;
  readonly config: MatchConfig;
  /** During the countdown nothing moves: only the commands phase runs. */
  frozen(): boolean;
}

/**
 * Match rules for the start and end of a match (MVP-FLOW-04, MVP-MATCH-01/02 basics): a 3 s
 * countdown with the world frozen, then the clock; the human wins when a fly dies, the fly wins
 * when the clock runs out. Rage, forfeit and score arrive in M6. Runs first in the commands phase.
 */
export function createMatchSystem(flight: FlightSystem, config: MatchConfig): MatchSystem {
  if (!(config.durationSeconds > 0)) throw new Error('durationSeconds must be positive');
  if (!(config.countdownSeconds >= 0)) throw new Error('countdownSeconds must not be negative');
  const state: MatchState = {
    phase: config.countdownSeconds > 0 ? 'countdown' : 'playing',
    countdownTicks: Math.round(config.countdownSeconds * SIM_HZ),
    ticksLeft: Math.round(config.durationSeconds * SIM_HZ),
    lights: 'off',
    result: null,
  };
  let announced = state.phase === 'playing';

  function end(world: WorldState, winner: 'human' | 'fly', reason: 'kill' | 'timeout'): void {
    state.phase = 'ended';
    state.result = { winner, reason, tick: world.tick };
    world.events.push({ type: 'MatchEnded', tick: world.tick, winner, reason });
  }

  return {
    id: 'match',
    phase: 'commands',
    tickDivisor: 1,
    state,
    config,
    frozen: () => state.phase === 'countdown',
    step(world) {
      if (!announced) {
        if (state.countdownTicks > 0) state.countdownTicks--;
        if (state.countdownTicks > 0) return;
        state.phase = 'playing';
        announced = true;
        world.events.push({ type: 'MatchStarted', tick: world.tick });
        // This tick was still frozen (frozen() is read before the systems run); the clock starts next tick.
        return;
      }
      if (state.phase !== 'playing') return;
      if (flight.all().some((f) => f.mode === 'dead')) {
        end(world, 'human', 'kill');
        return;
      }
      state.ticksLeft--;
      if (state.ticksLeft <= 0) {
        state.ticksLeft = 0;
        end(world, 'fly', 'timeout');
      }
    },
    hashState(h: StateHasher) {
      h.string(state.phase).u32(state.countdownTicks).u32(state.ticksLeft).string(state.lights);
      h.string(state.result ? `${state.result.winner}:${state.result.reason}` : '');
      h.u32(state.result?.tick ?? 0);
    },
  };
}

export type PlayerRole = Role | 'none';

export interface PlannedMatch {
  readonly seed: number;
  readonly agents: readonly AgentSpec[];
  /** Index into map.flySpawns drawn from the seed. */
  readonly flySpawnIndex: number;
  readonly config: MatchConfig;
}

/**
 * MVP-FLOW-04: from a seed, a map and the role the player picked, builds the agents of a match.
 * The human always starts lying asleep in bed; the fly starts at one of the map's 4 spawn points,
 * chosen by the seed. The same seed always gives the same start.
 */
export function planMatch(
  seed: number,
  map: MapDefinition,
  playerRole: PlayerRole,
  durationSeconds: number = DEFAULT_MATCH_SECONDS,
): PlannedMatch {
  if (map.flySpawns.length === 0) throw new Error(`map ${map.id} has no fly spawns`);
  const rng = new SeededRng((seed ^ 0x5f1a7) >>> 0);
  const flySpawnIndex = rng.nextInt(0, map.flySpawns.length - 1);
  const flySpawn = map.flySpawns[flySpawnIndex] as readonly [number, number, number];
  return {
    seed,
    flySpawnIndex,
    agents: [
      {
        role: 'human',
        controller: playerRole === 'human' ? 'local-player' : 'ai',
        spawn: map.humanStart,
        posture: 'lying',
      },
      { role: 'fly', controller: playerRole === 'fly' ? 'local-player' : 'ai', spawn: flySpawn },
    ],
    config: { durationSeconds, countdownSeconds: COUNTDOWN_SECONDS },
  };
}
