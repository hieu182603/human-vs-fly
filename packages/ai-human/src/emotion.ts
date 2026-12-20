import type { AgentId, SimSystem, StateHasher, WorldState } from '@hvf/core';
import { SIM_HZ, TICK_SECONDS, vLen, vSub } from '@hvf/core';
import { onSkin, type MapKnowledge, type PerceptionSources } from '@hvf/perception';

/**
 * Emotion Model (MVP-AIH-03, MVP-AIH-05). Annoyance is 0..100 and belongs to the human character
 * whoever controls it, a person or the AI: the fly's pests and the human's own clumsiness raise
 * it, quiet lowers it. Five levels, each with measurable parameters.
 */
export const EMOTION_LEVELS = ['calm', 'irritated', 'annoyed', 'angry', 'rage'] as const;
export type EmotionLevel = (typeof EMOTION_LEVELS)[number];

/** Lower bound of each level, from the GDD 2.4 table. */
export const EMOTION_THRESHOLDS: Record<EmotionLevel, number> = {
  calm: 0,
  irritated: 20,
  annoyed: 40,
  angry: 60,
  rage: 80,
};

export function annoyanceToLevel(annoyance: number): EmotionLevel {
  const a = annoyance < 0 ? 0 : annoyance > 100 ? 100 : annoyance;
  let level: EmotionLevel = 'calm';
  for (const l of EMOTION_LEVELS) if (a >= EMOTION_THRESHOLDS[l]) level = l;
  return level;
}

export function levelIndex(level: EmotionLevel): number {
  return EMOTION_LEVELS.indexOf(level);
}

/**
 * What a level changes in the human's behaviour (MVP-AIH-03). Every field differs between any two
 * levels, so a log of them shows the level. Starting values, tuned in M7.
 */
export interface EmotionParams {
  /** Multiplies the median reaction time of the difficulty. */
  readonly reactionFactor: number;
  /** Multiplies the aim noise of the difficulty: the angry hit faster but wilder. */
  readonly accuracyFactor: number;
  /** Strike power 0..1: the harder swing is also faster (MVP-HAND-02). */
  readonly power: number;
  /** Seconds the human waits in ambush before it moves on to look elsewhere. */
  readonly patienceSeconds: number;
}

export const EMOTION_PARAMS: Readonly<Record<EmotionLevel, EmotionParams>> = {
  calm: { reactionFactor: 1.15, accuracyFactor: 1.5, power: 0.3, patienceSeconds: 6 },
  irritated: { reactionFactor: 1.0, accuracyFactor: 1.2, power: 0.4, patienceSeconds: 4 },
  annoyed: { reactionFactor: 0.95, accuracyFactor: 1.0, power: 0.55, patienceSeconds: 3 },
  angry: { reactionFactor: 0.9, accuracyFactor: 1.3, power: 0.75, patienceSeconds: 1.5 },
  rage: { reactionFactor: 0.85, accuracyFactor: 1.6, power: 0.95, patienceSeconds: 0.6 },
};

/** Finger spread (radians between neighbouring fingers) a strike of this power opens the hand to: same law as @hvf/hands. */
export function spreadForPower(power: number): number {
  return 0.05 + (0.22 - 0.05) * power;
}

/** MVP-AIH-05 table, Annoyance (proposal). Gains are scaled by the difficulty, losses never. */
export const ANNOYANCE_EVENTS = {
  buzzNearEarPerSecond: 2,
  /** Distance from an ear within which a buzz bothers, metres. */
  earRadius: 0.15,
  flyOnFace: 8,
  flyOnGlass: 3,
  missedStrike: 11,
  selfSlap: 16,
  handPain: 6,
  propBroken: 8,
  decayPerSecond: 0.5,
  /** Seconds without any event before the human calms down. */
  quietSeconds: 10,
} as const;

export interface EmotionLogEntry {
  readonly tick: number;
  readonly human: AgentId;
  readonly from: EmotionLevel;
  readonly to: EmotionLevel;
  readonly params: EmotionParams;
}

export interface EmotionSystem extends SimSystem {
  annoyance(human: AgentId): number;
  level(human: AgentId): EmotionLevel;
  /** Every level change, with the parameters of the new level (the Gate 1 log). */
  readonly log: readonly EmotionLogEntry[];
}

export interface EmotionOptions {
  readonly sources: PerceptionSources;
  readonly knowledge: MapKnowledge;
  /** Difficulty factor on gains (0.8, 1.0, 1.2); 1 when left out. */
  readonly gain?: number;
}

interface PerHuman {
  value: number;
  quietTicks: number;
  level: EmotionLevel;
  rageSent: boolean;
  /** Slow changes (the buzz, the calming down) wait here until the next batch is sent. */
  slow: number;
  reported: number;
}

const QUIET_TICKS = ANNOYANCE_EVENTS.quietSeconds * SIM_HZ;
/** Slow changes are announced at the AI rate, not every tick. */
const BATCH_TICKS = 6;

/**
 * Emotion system (phase `emotion`, last before replay): turns this tick's events into Annoyance,
 * announces every change as an AnnoyanceChanged event, and raises RageEntered the first time the
 * human reaches Rage (MVP-MATCH-05 starts from it).
 */
export function createEmotionSystem(opts: EmotionOptions): EmotionSystem {
  const gain = opts.gain ?? 1;
  const state = new Map<AgentId, PerHuman>();
  const log: EmotionLogEntry[] = [];

  function of(id: AgentId): PerHuman {
    let s = state.get(id);
    if (!s) {
      s = { value: 0, quietTicks: 0, level: 'calm', rageSent: false, slow: 0, reported: 0 };
      state.set(id, s);
    }
    return s;
  }

  /** Adds a rise (scaled by difficulty) or a fall; returns the change actually made. */
  function add(s: PerHuman, amount: number): number {
    const want = s.value + (amount > 0 ? amount * gain : amount);
    const next = want < 0 ? 0 : want > 100 ? 100 : want;
    const delta = next - s.value;
    s.value = next;
    return delta;
  }

  function announce(world: WorldState, human: AgentId, s: PerHuman, delta: number): void {
    world.events.push({
      type: 'AnnoyanceChanged',
      tick: world.tick,
      human,
      delta,
      total: s.value,
    });
    s.reported = s.value;
    const level = annoyanceToLevel(s.value);
    if (level !== s.level) {
      log.push({
        tick: world.tick,
        human,
        from: s.level,
        to: level,
        params: EMOTION_PARAMS[level],
      });
      s.level = level;
    }
    if (!s.rageSent && s.value >= EMOTION_THRESHOLDS.rage) {
      s.rageSent = true;
      world.events.push({ type: 'RageEntered', tick: world.tick, human });
    }
  }

  return {
    id: 'emotion',
    phase: 'emotion',
    tickDivisor: 1,
    log,
    annoyance: (human) => state.get(human)?.value ?? 0,
    level: (human) => state.get(human)?.level ?? 'calm',
    init(world) {
      for (const a of world.agents) if (a.role === 'human') of(a.id);
    },
    step(world) {
      const humans = opts.sources.humans();
      for (const h of humans) {
        const s = of(h.agent);
        let instant = 0;
        let provoked = false;
        for (const e of world.events.peek()) {
          let rise = 0;
          switch (e.type) {
            case 'FlyLanded':
              if (onSkin(h, e.surfaceId)) rise = ANNOYANCE_EVENTS.flyOnFace;
              else if (opts.knowledge.glassSurfaces.has(e.surfaceId))
                rise = ANNOYANCE_EVENTS.flyOnGlass;
              break;
            case 'StrikeMissed':
              if (e.human === h.agent) rise = ANNOYANCE_EVENTS.missedStrike;
              break;
            case 'SelfSlap':
              if (e.human === h.agent) rise = ANNOYANCE_EVENTS.selfSlap;
              break;
            case 'HandPain':
              if (e.human === h.agent) rise = ANNOYANCE_EVENTS.handPain;
              break;
            case 'PropBroken':
              rise = ANNOYANCE_EVENTS.propBroken;
              break;
            default:
              break;
          }
          if (rise > 0) {
            instant += add(s, rise);
            provoked = true;
          }
        }
        // A buzz within 15 cm of an ear: +2 a second.
        for (const f of opts.sources.flies()) {
          if (f.loudness <= 0) continue;
          const dl = vLen(vSub(f.position, h.ears[0]));
          const dr = vLen(vSub(f.position, h.ears[1]));
          if ((dl < dr ? dl : dr) <= ANNOYANCE_EVENTS.earRadius) {
            s.slow += add(s, ANNOYANCE_EVENTS.buzzNearEarPerSecond * TICK_SECONDS);
            provoked = true;
          }
        }
        if (provoked) s.quietTicks = 0;
        else {
          s.quietTicks++;
          if (s.quietTicks > QUIET_TICKS && s.value > 0)
            s.slow += add(s, -ANNOYANCE_EVENTS.decayPerSecond * TICK_SECONDS);
        }
        if (instant !== 0) {
          announce(world, h.agent, s, instant + s.slow);
          s.slow = 0;
        } else if (world.tick % BATCH_TICKS === 0 && Math.abs(s.slow) > 1e-9) {
          announce(world, h.agent, s, s.slow);
          s.slow = 0;
        }
      }
    },
    hashState(h: StateHasher) {
      for (const [id, s] of [...state.entries()].sort((a, b) => a[0] - b[0]))
        h.u32(id)
          .f64(s.value)
          .u32(s.quietTicks)
          .f64(s.slow)
          .u32(s.rageSent ? 1 : 0);
    },
  };
}
