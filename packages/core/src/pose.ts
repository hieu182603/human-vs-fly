import { HUMAN_POSTURES, type HumanPosture } from './world.ts';
import type { Vec3 } from './command.ts';
import { CLONE_COUNT, FLY_SPECIES, type FlySpecies } from './skills.ts';

/**
 * Pose buffer: everything the main thread needs besides agent positions (hand capsules, fly
 * state for the HUD and audio, human posture, match clock). Sent next to the agent snapshot as
 * a transferable Float32Array. The layout lives in core so the sim writes it and the renderer,
 * HUD and audio read it without importing the sim.
 *
 * Header: [handCount, flyCount, bodyCount, matchPhase, countdownTicks, ticksLeft, winner,
 * reason, lights, propCount, switchHint]. Then hands, flies, bodies and props in that order.
 * switchHint is 1 + the index of the light switch the first human can reach now, or 0.
 */
export const POSE_HEADER = 11;
/** Capsules per hand (4 palm + 15 finger); @hvf/hands checks it matches its skeleton. */
export const POSE_HAND_CAPSULES = 19;
/** Per hand: [human, side (0 left, 1 right), phase, charge, spread] + capsules (A xyz, B xyz). */
export const POSE_HAND_HEADER = 5;
export const POSE_HAND_STRIDE = POSE_HAND_HEADER + POSE_HAND_CAPSULES * 6;
/** Per fly: agent/mode/resources, species, active/cooldown/break ticks, origin xyz, hunger, clone xyz. */
const CLONE_OFFSET = 15;
export const POSE_FLY_STRIDE = CLONE_OFFSET + 3 * CLONE_COUNT;
/**
 * Per human body: [human, from, to (HUMAN_POSTURES indices), progress 0..1 of the move, yaw, roll, covered].
 * When still, from equals to and progress is 1.
 */
export const POSE_BODY_STRIDE = 7;
/**
 * Per prop (MVP-MAP-06): [index in the map's props, broken, x, y, z, qx, qy, qz, qw]: where the
 * prop's body sits now (its rest pose is the middle of its boxes with no rotation).
 */
export const POSE_PROP_STRIDE = 9;

export const MATCH_PHASE_CODES = ['none', 'countdown', 'playing', 'ended'] as const;
export type MatchPhaseCode = (typeof MATCH_PHASE_CODES)[number];
export const WINNER_CODES = ['none', 'human', 'fly'] as const;
export const END_REASON_CODES = ['none', 'kill', 'timeout', 'forfeit', 'slept'] as const;
export const LIGHT_STATES = ['off', 'nightlight', 'ceiling'] as const;
export type LightState = (typeof LIGHT_STATES)[number];

export function poseLength(hands: number, flies: number, bodies: number, props = 0): number {
  return (
    POSE_HEADER +
    hands * POSE_HAND_STRIDE +
    flies * POSE_FLY_STRIDE +
    bodies * POSE_BODY_STRIDE +
    props * POSE_PROP_STRIDE
  );
}

const at = (buf: Float32Array, i: number): number => buf[i] ?? 0;

export function poseCounts(buf: Float32Array): {
  hands: number;
  flies: number;
  bodies: number;
  props: number;
} {
  return { hands: at(buf, 0), flies: at(buf, 1), bodies: at(buf, 2), props: at(buf, 9) };
}

export function poseHandOffset(index: number): number {
  return POSE_HEADER + index * POSE_HAND_STRIDE;
}

export function poseFlyOffset(buf: Float32Array, index: number): number {
  return POSE_HEADER + at(buf, 0) * POSE_HAND_STRIDE + index * POSE_FLY_STRIDE;
}

export function poseBodyOffset(buf: Float32Array, index: number): number {
  return (
    POSE_HEADER +
    at(buf, 0) * POSE_HAND_STRIDE +
    at(buf, 1) * POSE_FLY_STRIDE +
    index * POSE_BODY_STRIDE
  );
}

export function posePropOffset(buf: Float32Array, index: number): number {
  return poseBodyOffset(buf, at(buf, 2)) + index * POSE_PROP_STRIDE;
}

export interface PoseProp {
  readonly index: number;
  readonly broken: boolean;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
}

export function readPoseProp(buf: Float32Array, index: number): PoseProp {
  const o = posePropOffset(buf, index);
  return {
    index: at(buf, o),
    broken: at(buf, o + 1) !== 0,
    position: [at(buf, o + 2), at(buf, o + 3), at(buf, o + 4)],
    rotation: [at(buf, o + 5), at(buf, o + 6), at(buf, o + 7), at(buf, o + 8)],
  };
}

export interface PoseFly {
  readonly agent: number;
  readonly mode: number;
  readonly stamina: number;
  readonly exhausted: boolean;
  readonly loudness: number;
  readonly taunting: boolean;
  readonly meals: number;
  /** 0 fed .. 1 starving (MVP-UI-01 fly HUD). */
  readonly hunger: number;
  readonly species: FlySpecies;
  readonly skillTicks: number;
  readonly cooldownTicks: number;
  readonly armorBreakTicks: number;
  readonly skillOrigin: Vec3;
  readonly clones: readonly Vec3[];
}

export interface PoseBody {
  readonly human: number;
  readonly from: HumanPosture;
  readonly to: HumanPosture;
  readonly progress: number;
  readonly yaw: number;
  readonly roll: number;
  readonly covered: boolean;
}

export interface PoseMatch {
  readonly phase: MatchPhaseCode;
  readonly countdownTicks: number;
  readonly ticksLeft: number;
  readonly winner: (typeof WINNER_CODES)[number];
  readonly reason: (typeof END_REASON_CODES)[number];
  readonly lights: LightState;
  /** Index of the light switch the first human can reach now, or -1. */
  readonly switchHint: number;
}

export function readPoseFly(buf: Float32Array, index: number): PoseFly {
  const o = poseFlyOffset(buf, index);
  const species = FLY_SPECIES[at(buf, o + 7)] ?? FLY_SPECIES[0];
  const skillTicks = at(buf, o + 8);
  const point = (i: number): Vec3 => [at(buf, i), at(buf, i + 1), at(buf, i + 2)];
  return {
    agent: at(buf, o),
    mode: at(buf, o + 1),
    stamina: at(buf, o + 2),
    exhausted: at(buf, o + 3) !== 0,
    loudness: at(buf, o + 4),
    taunting: at(buf, o + 5) !== 0,
    meals: at(buf, o + 6),
    species,
    skillTicks,
    cooldownTicks: at(buf, o + 9),
    armorBreakTicks: at(buf, o + 10),
    skillOrigin: point(o + 11),
    hunger: at(buf, o + 14),
    clones:
      species === 'fruitfly' && skillTicks > 0
        ? Array.from({ length: CLONE_COUNT }, (_, j) => point(o + CLONE_OFFSET + j * 3))
        : [],
  };
}

export function readPoseBody(buf: Float32Array, index: number): PoseBody {
  const o = poseBodyOffset(buf, index);
  return {
    human: at(buf, o),
    from: HUMAN_POSTURES[at(buf, o + 1)] ?? 'sitting',
    to: HUMAN_POSTURES[at(buf, o + 2)] ?? 'sitting',
    progress: at(buf, o + 3),
    yaw: at(buf, o + 4),
    roll: at(buf, o + 5),
    covered: at(buf, o + 6) !== 0,
  };
}

export function readPoseMatch(buf: Float32Array): PoseMatch {
  return {
    phase: MATCH_PHASE_CODES[at(buf, 3)] ?? 'none',
    countdownTicks: at(buf, 4),
    ticksLeft: at(buf, 5),
    winner: WINNER_CODES[at(buf, 6)] ?? 'none',
    reason: END_REASON_CODES[at(buf, 7)] ?? 'none',
    lights: LIGHT_STATES[at(buf, 8)] ?? 'off',
    switchHint: at(buf, 10) - 1,
  };
}

/**
 * Smooths the parts that move continuously (hand capsules, posture blend) between two pose
 * buffers; everything else (modes, counters, clock) is taken from the newer buffer, so a code
 * is never blended into a value that means nothing.
 */
export function interpolatePose(
  prev: Float32Array,
  next: Float32Array,
  alpha: number,
  out: Float32Array,
): Float32Array {
  out.set(next.subarray(0, out.length));
  if (prev.length !== next.length || out.length !== next.length) return out;
  const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  const { hands, flies, bodies, props } = poseCounts(next);
  if (
    at(prev, 0) !== hands ||
    at(prev, 1) !== flies ||
    at(prev, 2) !== bodies ||
    at(prev, 9) !== props
  )
    return out;
  for (let h = 0; h < hands; h++) {
    const o = poseHandOffset(h) + POSE_HAND_HEADER;
    for (let i = o; i < o + POSE_HAND_CAPSULES * 6; i++) {
      const p = prev[i] as number;
      out[i] = p + ((next[i] as number) - p) * t;
    }
  }
  for (let f = 0; f < flies; f++) {
    const o = poseFlyOffset(next, f);
    if (
      FLY_SPECIES[at(next, o + 7)] !== 'fruitfly' ||
      prev[o] !== next[o] ||
      prev[o + 7] !== next[o + 7] ||
      at(next, o + 8) <= 0 ||
      at(prev, o + 8) < at(next, o + 8)
    )
      continue;
    for (let i = o + CLONE_OFFSET; i < o + POSE_FLY_STRIDE; i++) {
      const p = at(prev, i);
      out[i] = p + (at(next, i) - p) * t;
    }
  }
  for (let b = 0; b < bodies; b++) {
    const o = poseBodyOffset(next, b);
    // Smooth the progress of a move only while both buffers show the same move.
    if (prev[o + 1] !== next[o + 1] || prev[o + 2] !== next[o + 2]) continue;
    const i = o + 3;
    const p = prev[i] as number;
    out[i] = p + ((next[i] as number) - p) * t;
  }
  for (let k = 0; k < props; k++) {
    const o = posePropOffset(next, k);
    if (prev[o + 1] !== next[o + 1]) continue;
    for (let i = o + 2; i < o + 5; i++) {
      const p = prev[i] as number;
      out[i] = p + ((next[i] as number) - p) * t;
    }
    // Rotation: normalised lerp along the shorter arc.
    let dot = 0;
    for (let i = o + 5; i < o + 9; i++) dot += (prev[i] as number) * (next[i] as number);
    const s = dot < 0 ? -1 : 1;
    let len = 0;
    for (let i = o + 5; i < o + 9; i++) {
      const p = (prev[i] as number) * s;
      out[i] = p + ((next[i] as number) - p) * t;
      len += (out[i] as number) * (out[i] as number);
    }
    len = Math.sqrt(len);
    if (len > 0) for (let i = o + 5; i < o + 9; i++) out[i] = (out[i] as number) / len;
  }
  return out;
}
