import { SIM_HZ, SeededRng, type ComboAction, type Role, type SimEvent } from '@hvf/core';

/**
 * Pranks and combos (MVP-MATCH-06). Each match gives each role three small goals drawn from the
 * seed, and every daring act links a chain that multiplies its bonus. Both only add points: they
 * never change who wins, and they are read from events in the last phase of the tick, after the AI
 * has run, so no AI can see them. Not part of the state hash.
 */

/** Points for a finished prank; it is also worth one star. */
export const PRANK_POINTS = 150;
export const COMBO_RULES = {
  /** Seconds without an act until the chain is lost. */
  seconds: 8,
  /** Acts per level. */
  actsPerLevel: 2,
  maxLevel: 5,
  /** The same act again within this many seconds does not count, so it cannot be farmed. */
  repeatSeconds: 2,
} as const;

/** Base points of the acts that link a chain. */
export const COMBO_POINTS: Readonly<Record<Role, Partial<Record<ComboAction, number>>>> = {
  fly: {
    face: 20,
    hand: 40,
    near: 40,
    bait: 15,
    meal: 15,
    skill: 10,
    slap: 100,
    pain: 60,
    crash: 80,
  },
  human: { near: 30, stun: 60, catch: 100, throw: 40 },
};

/** What puts an end to a role's chain at once. */
const COMBO_BREAKERS: Readonly<Record<Role, readonly SimEvent['type'][]>> = {
  fly: ['FlyCaught', 'FlyStunned'],
  human: ['SelfSlap', 'HandPain', 'PropBroken'],
};

/** Counters of the match rules that pranks read. */
export interface PrankStats {
  readonly misses: number;
  readonly nearMisses: number;
  readonly selfSlaps: number;
  readonly propsBroken: number;
  readonly meals: number;
}

/** Counters only the pranks need. */
interface Tally {
  /** Furniture the fly sat on, and furniture the human hit. */
  readonly perches: Set<string>;
  readonly drummed: Set<string>;
  faces: number;
  skills: number;
  rages: number;
  lights: number;
  claps: number;
  stuns: number;
  catches: number;
}

interface Prank {
  readonly id: string;
  readonly role: Role;
  /** 0 easy, 1 medium, 2 hard: a match has one of each. */
  readonly tier: 0 | 1 | 2;
  readonly target: number;
  /** Counts up to the target. Left out for goals that only the end of the match decides. */
  readonly count?: (t: Tally, s: PrankStats, bestCombo: number) => number;
  /** Goals of a win by kill: false once they are out of reach. */
  readonly holds?: (t: Tally, s: PrankStats) => boolean;
}

/** Most misses the `sharp` prank allows; the UI names the number. */
export const SHARP_MISSES = 3;

/**
 * Targets and tiers come from 250 five-minute Normal bot matches: an easy prank happens by itself
 * in most matches, a medium one in about half, a hard one in about a quarter or less. Two are easier
 * for a player than for a bot: `drum` (bots do not hit furniture on purpose) and `snack` (bots eat
 * only when hungry).
 */
export const PRANKS = [
  { id: 'tour', role: 'fly', tier: 0, target: 3, count: (t) => t.perches.size },
  { id: 'show', role: 'fly', tier: 0, target: 3, count: (t) => t.skills },
  { id: 'bait', role: 'fly', tier: 0, target: 5, count: (_t, s) => s.misses },
  { id: 'snack', role: 'fly', tier: 1, target: 2, count: (_t, s) => s.meals },
  { id: 'kiss', role: 'fly', tier: 1, target: 2, count: (t) => t.faces },
  { id: 'rage', role: 'fly', tier: 1, target: 1, count: (t) => t.rages },
  { id: 'slap', role: 'fly', tier: 2, target: 3, count: (_t, s) => s.selfSlaps },
  { id: 'dodge', role: 'fly', tier: 2, target: 1, count: (_t, s) => s.nearMisses },
  { id: 'streak', role: 'fly', tier: 2, target: 4, count: (_t, _s, best) => best },
  { id: 'lights', role: 'human', tier: 0, target: 1, count: (t) => t.lights },
  { id: 'applause', role: 'human', tier: 0, target: 3, count: (t) => t.claps },
  { id: 'drum', role: 'human', tier: 0, target: 2, count: (t) => t.drummed.size },
  { id: 'stun', role: 'human', tier: 1, target: 2, count: (t) => t.stuns },
  { id: 'tidy', role: 'human', tier: 1, target: 1, holds: (_t, s) => s.propsBroken === 0 },
  { id: 'calm', role: 'human', tier: 1, target: 1, holds: (t) => t.rages === 0 },
  { id: 'catch', role: 'human', tier: 2, target: 1, count: (t) => t.catches },
  { id: 'graze', role: 'human', tier: 2, target: 1, count: (_t, s) => s.nearMisses },
  { id: 'sharp', role: 'human', tier: 2, target: 1, holds: (_t, s) => s.misses <= SHARP_MISSES },
] as const satisfies readonly Prank[];

export type PrankId = (typeof PRANKS)[number]['id'];
export const PRANK_IDS: readonly PrankId[] = PRANKS.map((p) => p.id);

export type PrankStatus = 'open' | 'done' | 'failed';

export interface PrankView {
  readonly id: PrankId;
  readonly progress: number;
  readonly target: number;
  readonly status: PrankStatus;
}

export interface ComboView {
  /** Multiplier of the running chain, 0 when there is none. */
  readonly level: number;
  /** What is left of the chain's time, 0..1. */
  readonly left: number;
  /** Bonus points of the whole match. */
  readonly points: number;
  /** Highest multiplier of the match. */
  readonly best: number;
}

/** One role's side of the game, as the HUD and the result screen show it. */
export interface TrickView {
  readonly pranks: readonly PrankView[];
  readonly combo: ComboView;
}

/** What the tricks add to the score. */
export interface TrickPoints {
  readonly combo: number;
  readonly best: number;
  readonly pranks: number;
}

export function trickPoints(view: TrickView): TrickPoints {
  return {
    combo: view.combo.points,
    best: view.combo.best,
    pranks: view.pranks.filter((p) => p.status === 'done').length,
  };
}

/** The three pranks of a role in this match: one easy, one medium, one hard. */
export function drawPranks(seed: number, role: Role): readonly PrankId[] {
  const rng = new SeededRng((seed ^ (role === 'fly' ? 0x3c6ef372 : 0x1f83d9ab)) >>> 0);
  return [0, 1, 2].map((tier) => {
    const pool = PRANKS.filter((p) => p.role === role && p.tier === tier);
    return (pool[rng.nextInt(0, pool.length - 1)] as (typeof PRANKS)[number]).id;
  });
}

/** Surface ids of the human's body: `face:<agent>` (headBoxId) and `hand:<agent>:<side>`. */
const isFace = (surfaceId: string): boolean => surfaceId.startsWith('face:');
const isSkin = (surfaceId: string): boolean => isFace(surfaceId) || surfaceId.startsWith('hand:');

/** The act an event stands for, if it is one that can link a chain. */
function actOf(e: SimEvent): ComboAction | null {
  switch (e.type) {
    case 'FlyLanded':
      if (isFace(e.surfaceId)) return 'face';
      return isSkin(e.surfaceId) ? 'hand' : null;
    case 'NearMiss':
      return 'near';
    case 'StrikeMissed':
      return 'bait';
    case 'FlyAte':
      return 'meal';
    case 'FlySkillUsed':
      return 'skill';
    case 'SelfSlap':
      return 'slap';
    case 'HandPain':
      return 'pain';
    case 'PropBroken':
      return 'crash';
    case 'FlyStunned':
      return e.cause === 'thrown' ? 'throw' : 'stun';
    case 'FlyCaught':
      return 'catch';
    default:
      return null;
  }
}

interface Side {
  readonly role: Role;
  readonly pranks: {
    readonly rule: Prank & { readonly id: PrankId };
    progress: number;
    status: PrankStatus;
  }[];
  acts: number;
  level: number;
  ticksLeft: number;
  points: number;
  best: number;
  /** Clock tick at which each act last counted. */
  readonly lastAct: Map<ComboAction, number>;
}

export interface TrickTracker {
  /**
   * Reads one tick of play. `won` is set on the last tick: true when the human won by a kill.
   * Returns the events to announce.
   */
  observe(
    tick: number,
    events: readonly SimEvent[],
    stats: PrankStats,
    won: boolean | null,
  ): SimEvent[];
  view(role: Role): TrickView;
}

const CHAIN_TICKS = COMBO_RULES.seconds * SIM_HZ;
const REPEAT_TICKS = COMBO_RULES.repeatSeconds * SIM_HZ;

export function createTrickTracker(seed: number): TrickTracker {
  /** Counts only ticks of play: countdown, pause and cinematics do not eat the chain. */
  let clock = 0;
  const tally: Tally = {
    perches: new Set(),
    drummed: new Set(),
    faces: 0,
    skills: 0,
    rages: 0,
    lights: 0,
    claps: 0,
    stuns: 0,
    catches: 0,
  };
  const side = (role: Role): Side => ({
    role,
    pranks: drawPranks(seed, role).map((id) => ({
      rule: PRANKS.find((p) => p.id === id) as Side['pranks'][number]['rule'],
      progress: 0,
      status: 'open',
    })),
    acts: 0,
    level: 0,
    ticksLeft: 0,
    points: 0,
    best: 0,
    lastAct: new Map(),
  });
  const sides = { human: side('human'), fly: side('fly') };

  function count(e: SimEvent): void {
    switch (e.type) {
      case 'FlyLanded':
        if (isFace(e.surfaceId)) tally.faces++;
        else if (!isSkin(e.surfaceId)) tally.perches.add(e.surfaceId);
        break;
      case 'FlySkillUsed':
        tally.skills++;
        break;
      case 'RageEntered':
        tally.rages++;
        break;
      case 'LightChanged':
        if (e.on && e.human >= 0) tally.lights++;
        break;
      case 'Clap':
        tally.claps++;
        break;
      case 'FlyStunned':
        if (e.cause !== 'thrown') tally.stuns++;
        break;
      case 'FlyCaught':
        tally.catches++;
        break;
      case 'HandImpact':
        if (!isSkin(e.surfaceId)) tally.drummed.add(e.surfaceId);
        break;
      default:
        break;
    }
  }

  function endChain(s: Side): void {
    s.acts = s.level = s.ticksLeft = 0;
  }

  function link(s: Side, action: ComboAction, tick: number): SimEvent | null {
    const base = COMBO_POINTS[s.role][action];
    if (base === undefined) return null;
    if (clock - (s.lastAct.get(action) ?? -Infinity) < REPEAT_TICKS) return null;
    s.lastAct.set(action, clock);
    s.acts++;
    s.ticksLeft = CHAIN_TICKS;
    s.level = Math.min(COMBO_RULES.maxLevel, 1 + Math.floor(s.acts / COMBO_RULES.actsPerLevel));
    s.best = Math.max(s.best, s.level);
    const points = base * s.level;
    s.points += points;
    return { type: 'ComboAct', tick, role: s.role, action, level: s.level, points };
  }

  function judge(s: Side, stats: PrankStats, won: boolean | null, tick: number): SimEvent[] {
    const out: SimEvent[] = [];
    for (const p of s.pranks) {
      if (p.status !== 'open') continue;
      const { count: counted, holds, target } = p.rule;
      if (counted) p.progress = Math.min(target, counted(tally, stats, s.best));
      else if (holds && !holds(tally, stats)) p.status = 'failed';
      else if (won === true) p.progress = target;
      if (p.status === 'open' && p.progress >= target) {
        p.status = 'done';
        out.push({ type: 'PrankDone', tick, role: s.role, prank: p.rule.id });
      } else if (won !== null && holds) p.status = 'failed';
    }
    return out;
  }

  return {
    observe(tick, events, stats, won) {
      clock++;
      const out: SimEvent[] = [];
      for (const s of [sides.human, sides.fly])
        if (s.ticksLeft > 0 && --s.ticksLeft === 0) endChain(s);
      for (const e of events) {
        count(e);
        const action = actOf(e);
        for (const s of [sides.human, sides.fly]) {
          if (COMBO_BREAKERS[s.role].includes(e.type)) endChain(s);
          const linked = action && link(s, action, tick);
          if (linked) out.push(linked);
        }
      }
      if (events.length > 0 || won !== null)
        for (const s of [sides.human, sides.fly]) out.push(...judge(s, stats, won, tick));
      return out;
    },
    view(role) {
      const s = sides[role];
      return {
        pranks: s.pranks.map(({ rule, progress, status }) => ({
          id: rule.id,
          progress,
          target: rule.target,
          status,
        })),
        combo: { level: s.level, left: s.ticksLeft / CHAIN_TICKS, points: s.points, best: s.best },
      };
    },
  };
}
