import {
  SIM_HZ,
  SeededRng,
  type AgentSpec,
  type FlySpecies,
  type Role,
  type SimEvent,
  type SimSystem,
  type StateHasher,
  type WorldState,
} from '@hvf/core';
import type { FlightSystem } from '@hvf/flight';
import type { HandsSystem } from '@hvf/hands';
import type { MapDefinition } from '@hvf/maps';

import { DEFAULT_DIFFICULTY, type Difficulty } from './difficulty.ts';
import { createTrickTracker, trickPoints, type TrickTracker, type TrickView } from './pranks.ts';
import {
  RAGE_CINEMATIC_MAX_TICKS,
  RAGE_TICKS,
  WAKE_ANNOYANCE,
  annoyanceLevelIndex,
} from './rage.ts';
import {
  flyScore,
  humanScore,
  wholeSeconds,
  type ScoreBreakdown,
  type ScoreInputs,
} from './score.ts';
import { COUNTDOWN_SECONDS, DEFAULT_MATCH_SECONDS } from './shared.ts';

export { COUNTDOWN_SECONDS, DEFAULT_MATCH_SECONDS, MATCH_DURATIONS } from './shared.ts';
export type { MatchDuration } from './shared.ts';

export const MATCH_PHASES = ['countdown', 'playing', 'ended'] as const;
export type MatchPhase = (typeof MATCH_PHASES)[number];

export interface MatchConfig {
  readonly durationSeconds: number;
  readonly countdownSeconds: number;
  /** Difficulty of the AI (MVP-MATCH-04); the AI systems read it from here. Normal when left out. */
  readonly difficulty?: Difficulty;
}

export type MatchEndReason = 'kill' | 'timeout' | 'forfeit' | 'slept';

export interface MatchResult {
  readonly winner: 'human' | 'fly';
  readonly reason: MatchEndReason;
  readonly tick: number;
}

/** none: not yet; pending: Rage cinematic running; active: the 45 s clock runs; done: over. */
export const RAGE_PHASES = ['none', 'pending', 'active', 'done'] as const;
export type RagePhase = (typeof RAGE_PHASES)[number];

export interface RageState {
  phase: RagePhase;
  /** Ticks waited for the host to report the cinematic over. */
  pendingTicks: number;
  /** Ticks left on the 45 s rage clock (RAGE_TICKS while it has not started). */
  ticksLeft: number;
  enteredTick: number;
  startedTick: number;
  endedTick: number;
  outcome: 'none' | 'exhausted' | 'killed' | 'timeout';
}

export interface MatchState {
  phase: MatchPhase;
  countdownTicks: number;
  ticksLeft: number;
  result: MatchResult | null;
  rage: RageState;
}

/** Counters kept by the match for the result screen (MVP-FLOW-06) and the score. */
export interface MatchStats {
  /** Strikes and claps the human started. */
  swings: number;
  misses: number;
  hits: number;
  nearMisses: number;
  selfSlaps: number;
  handPains: number;
  propsBroken: number;
  /** Sum of PropBroken damage values. */
  damage: number;
  meals: number;
  epicFails: number;
  /** Annoyance now, its highest value and the sum of its increases. */
  annoyance: number;
  maxAnnoyance: number;
  annoyanceCaused: number;
  /** Ticks the match clock ran (no countdown, pause or cinematic). */
  playTicks: number;
}

export interface MatchSummary {
  readonly seed: number;
  readonly durationSeconds: number;
  readonly difficulty: Difficulty;
  readonly result: MatchResult;
  readonly scores: { readonly human: ScoreBreakdown; readonly fly: ScoreBreakdown };
  readonly stats: Readonly<MatchStats>;
  /** Pranks and combo of both roles (MVP-MATCH-06). */
  readonly tricks: { readonly human: TrickView; readonly fly: TrickView };
  readonly rage: {
    readonly entered: boolean;
    readonly outcome: RageState['outcome'];
    readonly startedTick: number;
    readonly endedTick: number;
  };
}

/** Everything the HUD shows, read from the sim and nothing else (MVP-UI-01, MVP-UI-02). */
export interface MatchHud {
  readonly phase: MatchPhase;
  readonly countdownTicks: number;
  readonly ticksLeft: number;
  readonly ragePhase: RagePhase;
  /** Seconds-clock of the rage in ticks; RAGE_TICKS until it starts. */
  readonly rageTicksLeft: number;
  readonly annoyance: number;
  /** 0..4: calm, irritated, annoyed, angry, rage. */
  readonly annoyanceLevel: number;
  /** The fly has woken the human, so the clock running out is a fly win (MVP-MATCH-02). */
  readonly humanWoken: boolean;
  readonly handPain: { readonly left: boolean; readonly right: boolean };
  /** A hand is rushing at the fly (fly HUD danger marker). */
  readonly danger: boolean;
  /** Points so far, for the player's role (live score on the HUD). */
  readonly score: { readonly human: number; readonly fly: number };
  /** Pranks and combo of both roles (MVP-MATCH-06). */
  readonly tricks: { readonly human: TrickView; readonly fly: TrickView };
}

export interface MatchDeps {
  readonly hands?: HandsSystem;
  /** Called when rage becomes active (true) or ends (false): applies or removes the boosts. */
  readonly onRage?: (active: boolean) => void;
}

export interface MatchSystem extends SimSystem {
  readonly state: MatchState;
  readonly stats: Readonly<MatchStats>;
  readonly config: MatchConfig;
  /** Runs in the last phase: reads the tick's events for score, rage and Epic Fail. */
  readonly observer: SimSystem;
  /** During the countdown and the Rage cinematic nothing moves: only the commands phase runs. */
  frozen(): boolean;
  /** The host reports the Rage cinematic over (or switched off): the 45 s clock starts. */
  cinematicDone(): void;
  /** Present once the match has ended. */
  summary(): MatchSummary | null;
  hud(world: WorldState): MatchHud;
}

const BLANK_STATS = (): MatchStats => ({
  swings: 0,
  misses: 0,
  hits: 0,
  nearMisses: 0,
  selfSlaps: 0,
  handPains: 0,
  propsBroken: 0,
  damage: 0,
  meals: 0,
  epicFails: 0,
  annoyance: 0,
  maxAnnoyance: 0,
  annoyanceCaused: 0,
  playTicks: 0,
});

/** A miss and a cause of embarrassment within this many ticks of each other make an Epic Fail. */
export const EPIC_FAIL_WINDOW_TICKS = Math.round(0.5 * SIM_HZ);
/** A hand within this distance, striking toward the fly, is danger on the fly HUD, metres. */
const DANGER_RANGE_M = 1.2;

/**
 * Match rules (MVP-FLOW-04, MVP-MATCH-01 to 05). A 3 s countdown with the world frozen, then the
 * clock. The human wins when a fly dies; the fly wins when the clock runs
 * out, but only if it woke the human (WAKE_ANNOYANCE); otherwise the human slept well and wins,
 * so hiding or hovering all match is no strategy. The first time the
 * human's Annoyance reaches Rage (a RageEntered event from the emotion model) the match freezes
 * for the Rage cinematic; the host then calls cinematicDone() and a 45 s rage clock runs: the
 * human's hands and body get the boosts and costs of rage.ts. If it runs out with the fly alive
 * the human gives up and the fly wins (forfeit). A kill during rage is a human win. The observer
 * system counts score and statistics from the tick's events and turns a miss that comes with a
 * self-slap, Hand Pain or a broken prop into an EpicFail event. Runs first in the commands phase.
 */
export function createMatchSystem(
  flight: FlightSystem,
  config: MatchConfig,
  deps: MatchDeps = {},
): MatchSystem {
  if (!(config.durationSeconds > 0)) throw new Error('durationSeconds must be positive');
  if (!(config.countdownSeconds >= 0)) throw new Error('countdownSeconds must not be negative');
  const difficulty = config.difficulty ?? DEFAULT_DIFFICULTY;
  const state: MatchState = {
    phase: config.countdownSeconds > 0 ? 'countdown' : 'playing',
    countdownTicks: Math.round(config.countdownSeconds * SIM_HZ),
    ticksLeft: Math.round(config.durationSeconds * SIM_HZ),
    result: null,
    rage: {
      phase: 'none',
      pendingTicks: 0,
      ticksLeft: RAGE_TICKS,
      enteredTick: -1,
      startedTick: -1,
      endedTick: -1,
      outcome: 'none',
    },
  };
  const stats = BLANK_STATS();
  let summary: MatchSummary | null = null;
  let announced = state.phase === 'playing';
  let cinematicOver = false;
  let humanId = 0;
  let tricks: TrickTracker = createTrickTracker(0);

  function end(world: WorldState, winner: 'human' | 'fly', reason: MatchEndReason): void {
    state.phase = 'ended';
    state.result = { winner, reason, tick: world.tick };
    world.events.push({ type: 'MatchEnded', tick: world.tick, winner, reason });
  }

  function endRage(world: WorldState, outcome: 'exhausted' | 'killed' | 'timeout'): void {
    const r = state.rage;
    if (r.phase !== 'active') return;
    r.phase = 'done';
    r.outcome = outcome;
    r.endedTick = world.tick;
    deps.onRage?.(false);
    if (outcome !== 'timeout')
      world.events.push({ type: 'RageEnded', tick: world.tick, human: humanId, outcome });
  }

  /** Rage counts by itself: nobody rages asleep. */
  const humanWoken = (): boolean =>
    stats.maxAnnoyance >= WAKE_ANNOYANCE || state.rage.phase !== 'none';

  function startRage(world: WorldState): void {
    const r = state.rage;
    r.phase = 'active';
    r.ticksLeft = RAGE_TICKS;
    r.startedTick = world.tick;
    cinematicOver = false;
    deps.onRage?.(true);
    world.events.push({ type: 'RageStarted', tick: world.tick, human: humanId });
  }

  const observer: SimSystem = {
    id: 'match-observer',
    phase: 'replay',
    tickDivisor: 1,
    step: (world) => observe(world),
  };

  const system: MatchSystem = {
    id: 'match',
    phase: 'commands',
    tickDivisor: 1,
    state,
    stats,
    config,
    frozen: () => state.phase === 'countdown' || state.rage.phase === 'pending',
    cinematicDone() {
      if (state.rage.phase === 'pending') cinematicOver = true;
    },
    summary: () => summary,
    init(world) {
      humanId = world.agents.find((a) => a.role === 'human')?.id ?? 0;
      tricks = createTrickTracker(world.seed);
    },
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
      const r = state.rage;
      if (r.phase === 'pending') {
        // Match clock and rage clock both wait for the cinematic.
        r.pendingTicks++;
        if (cinematicOver || r.pendingTicks >= RAGE_CINEMATIC_MAX_TICKS) startRage(world);
        return;
      }
      if (flight.all().some((f) => f.mode === 'dead')) {
        endRage(world, 'killed');
        end(world, 'human', 'kill');
        return;
      }
      state.ticksLeft--;
      stats.playTicks++;
      if (state.ticksLeft <= 0) {
        state.ticksLeft = 0;
        endRage(world, 'timeout');
        if (humanWoken()) end(world, 'fly', 'timeout');
        else end(world, 'human', 'slept');
        return;
      }
      if (r.phase === 'active') {
        r.ticksLeft--;
        if (r.ticksLeft <= 0) {
          r.ticksLeft = 0;
          endRage(world, 'exhausted');
          end(world, 'fly', 'forfeit');
        }
      }
    },
    hashState(h: StateHasher) {
      h.string(state.phase).u32(state.countdownTicks).u32(state.ticksLeft);
      h.string(state.result ? `${state.result.winner}:${state.result.reason}` : '');
      h.u32(state.result?.tick ?? 0);
      // Rage state joins the hash once rage has been entered; a match without it hashes as before.
      if (state.rage.phase !== 'none')
        h.string(state.rage.phase).u32(state.rage.ticksLeft).u32(state.rage.pendingTicks);
    },
    observer,
    hud: (world) => buildHud(world),
  };

  // --- Observer: score, statistics, rage trigger, Epic Fail -------------------------------------

  const swingSeen = new Map<string, number>();
  let pendingClapTick = -1;
  let clapKilledTick = -1;
  /** Latest unmatched miss and cause (tick), for the Epic Fail pairing. */
  let missTick = -1;
  let cause: { tick: number; reason: 'self-slap' | 'hand-pain' | 'breakage' } | null = null;

  function countSwings(): void {
    const hands = deps.hands?.all();
    if (!hands) return;
    for (const h of hands) {
      const key = `${h.human}:${h.side}`;
      const seen = swingSeen.get(key) ?? 0;
      if (h.strikeId > seen) {
        swingSeen.set(key, h.strikeId);
        // A clap raises both hands' counters but is one swing.
        if (!h.clapping || h.side === 'left') stats.swings += h.strikeId - seen;
      }
    }
  }

  function pairEpicFail(world: WorldState, out: SimEvent[]): void {
    if (missTick < 0 || cause === null) return;
    if (Math.abs(missTick - cause.tick) > EPIC_FAIL_WINDOW_TICKS) return;
    out.push({ type: 'EpicFail', tick: world.tick, human: humanId, reason: cause.reason });
    stats.epicFails++;
    missTick = -1;
    cause = null;
  }

  function observe(world: WorldState): void {
    if (state.phase === 'ended' && summary) return;
    countSwings();
    const out: SimEvent[] = [];
    let ended = false;
    let humanAttackedClap = false;
    for (const e of world.events.peek()) {
      switch (e.type) {
        case 'HitConfirmed':
          stats.hits++;
          if (e.rule === 'clap') humanAttackedClap = true;
          break;
        case 'Clap':
          pendingClapTick = world.tick;
          break;
        case 'StrikeMissed':
          stats.misses++;
          missTick = world.tick;
          break;
        case 'NearMiss':
          stats.nearMisses++;
          break;
        case 'FlyAte':
          stats.meals++;
          break;
        case 'SelfSlap':
          stats.selfSlaps++;
          cause = { tick: world.tick, reason: 'self-slap' };
          break;
        case 'HandPain':
          stats.handPains++;
          cause = { tick: world.tick, reason: 'hand-pain' };
          break;
        case 'PropBroken':
          stats.propsBroken++;
          stats.damage += e.damage;
          cause = { tick: world.tick, reason: 'breakage' };
          break;
        case 'AnnoyanceChanged':
          stats.annoyance = e.total;
          if (e.total > stats.maxAnnoyance) stats.maxAnnoyance = e.total;
          if (e.delta > 0) stats.annoyanceCaused += e.delta;
          break;
        case 'RageEntered':
          if (state.phase === 'playing' && state.rage.phase === 'none') {
            state.rage.phase = 'pending';
            state.rage.enteredTick = world.tick;
          }
          break;
        case 'MatchEnded':
          ended = true;
          break;
        default:
          break;
      }
    }
    if (humanAttackedClap) clapKilledTick = world.tick;
    // A clap is over after a tick; if no clap kill came with it, it missed.
    if (pendingClapTick >= 0 && world.tick > pendingClapTick) {
      if (clapKilledTick < pendingClapTick) {
        stats.misses++;
        missTick = world.tick;
      }
      pendingClapTick = -1;
    }
    pairEpicFail(world, out);
    // Stale unpaired entries expire so they cannot pair with something much later.
    if (missTick >= 0 && world.tick - missTick > EPIC_FAIL_WINDOW_TICKS) missTick = -1;
    if (cause && world.tick - cause.tick > EPIC_FAIL_WINDOW_TICKS) cause = null;
    if (state.phase !== 'countdown') {
      const won = ended ? state.result?.reason === 'kill' : null;
      out.push(...tricks.observe(world.tick, world.events.peek(), stats, won));
    }
    for (const e of out) world.events.push(e);
    if (ended) finish(world);
  }

  function scoreInputs(winner: 'human' | 'fly'): ScoreInputs {
    return {
      secondsLeft: wholeSeconds(state.ticksLeft),
      misses: stats.misses,
      damage: stats.damage,
      selfSlaps: stats.selfSlaps,
      secondsAlive: wholeSeconds(stats.playTicks),
      annoyanceCaused: stats.annoyanceCaused,
      meals: stats.meals,
      nearMisses: stats.nearMisses,
      humanWon: winner === 'human',
    };
  }

  function finish(world: WorldState): void {
    const result = state.result;
    if (!result || summary) return;
    const input = scoreInputs(result.winner);
    summary = {
      seed: world.seed,
      durationSeconds: config.durationSeconds,
      difficulty,
      result,
      scores: {
        human: humanScore(input, trickPoints(tricks.view('human'))),
        fly: flyScore(input, trickPoints(tricks.view('fly'))),
      },
      stats: { ...stats },
      tricks: { human: tricks.view('human'), fly: tricks.view('fly') },
      rage: {
        entered: state.rage.phase !== 'none',
        outcome: state.rage.outcome,
        startedTick: state.rage.startedTick,
        endedTick: state.rage.endedTick,
      },
    };
  }

  function buildHud(world: WorldState): MatchHud {
    const hands = deps.hands?.all() ?? [];
    const pain = (side: 'left' | 'right'): boolean =>
      hands.some((h) => h.human === humanId && h.side === side && h.painTimer > 0);
    let danger = false;
    const fly = flight.all()[0];
    const flyAt = fly ? world.agents[fly.agent]?.position : undefined;
    if (flyAt) {
      for (const h of hands) {
        if (h.phase !== 'strike' && h.phase !== 'grab' && h.phase !== 'clap') continue;
        const dx = (flyAt[0] ?? 0) - h.palm.x;
        const dy = (flyAt[1] ?? 0) - h.palm.y;
        const dz = (flyAt[2] ?? 0) - h.palm.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > DANGER_RANGE_M || dist < 1e-6) continue;
        const toward = (dx * h.vel.x + dy * h.vel.y + dz * h.vel.z) / dist;
        if (toward > 0.5) danger = true;
      }
    }
    // What each side would have if the match ended on time now: a sleeping human beats the fly.
    const live = { ...scoreInputs(state.result?.winner ?? 'fly'), humanWon: false };
    const human = tricks.view('human');
    const flyTricks = tricks.view('fly');
    return {
      phase: state.phase,
      countdownTicks: state.countdownTicks,
      ticksLeft: state.ticksLeft,
      ragePhase: state.rage.phase,
      rageTicksLeft: state.rage.ticksLeft,
      annoyance: stats.annoyance,
      annoyanceLevel: annoyanceLevelIndex(stats.annoyance),
      humanWoken: humanWoken(),
      handPain: { left: pain('left'), right: pain('right') },
      danger,
      score: {
        human: summary?.scores.human.total ?? humanScore(live, trickPoints(human)).total,
        fly:
          summary?.scores.fly.total ??
          flyScore({ ...live, humanWon: !humanWoken() }, trickPoints(flyTricks)).total,
      },
      tricks: { human, fly: flyTricks },
    };
  }

  return system;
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
  difficulty: Difficulty = DEFAULT_DIFFICULTY,
  species: FlySpecies = 'housefly',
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
      {
        role: 'fly',
        controller: playerRole === 'fly' ? 'local-player' : 'ai',
        spawn: flySpawn,
        species,
      },
    ],
    config: { durationSeconds, countdownSeconds: COUNTDOWN_SECONDS, difficulty },
  };
}
