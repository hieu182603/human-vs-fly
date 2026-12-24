import { SIM_HZ } from '@hvf/core';

/**
 * The 45 s rage (MVP-MATCH-05). Pure data and pure functions: the numbers the match rules apply
 * to the human's hands and body while the rage clock runs. Proposed values, tuned in M7.
 */
export const RAGE_SECONDS = 45;
export const RAGE_TICKS = RAGE_SECONDS * SIM_HZ;
/** Annoyance at which the human first enters Rage (MVP-AIH-03). */
export const RAGE_ANNOYANCE = 80;
/**
 * Highest Annoyance the fly must have reached for a timeout to be its win (MVP-MATCH-02): the
 * level at which the AI human wakes up and goes for the light.
 */
export const WAKE_ANNOYANCE = 40;
/**
 * Longest the match waits for the host to report that the Rage cinematic is over, in ticks. The
 * host normally reports it; this only keeps a match from freezing if it never does (10 s).
 */
export const RAGE_CINEMATIC_MAX_TICKS = 10 * SIM_HZ;

export interface RageBoost {
  /** Peak strike speed multiplier, capped at maxStrikeSpeed. */
  readonly strikeSpeed: number;
  readonly maxStrikeSpeed: number;
  /** Longest wind-up (charge) in seconds: normal and in rage. Read by input and AI. */
  readonly windupSecondsNormal: number;
  readonly windupSecondsRage: number;
  /** Hand travel speed (aim, grab, wave) multiplier. */
  readonly handSpeed: number;
  readonly walkSpeed: number;
}

export interface RageCost {
  /** Finger spread multiplier. */
  readonly spread: number;
  /** Aim noise multiplier (strike deviation, AI aim noise). */
  readonly aimNoise: number;
  /** Hand Pain threshold, m/s: normal and in rage. */
  readonly handPainSpeedNormal: number;
  readonly handPainSpeedRage: number;
}

export const RAGE_BOOST: RageBoost = {
  strikeSpeed: 1.25,
  maxStrikeSpeed: 15,
  windupSecondsNormal: 0.6,
  windupSecondsRage: 0.3,
  handSpeed: 1.2,
  walkSpeed: 1.2,
};

export const RAGE_COST: RageCost = {
  spread: 1.3,
  aimNoise: 1.5,
  handPainSpeedNormal: 6,
  handPainSpeedRage: 5,
};

/** The hand and body fields rage changes. Structural, so this file needs no @hvf/hands import. */
export interface RageHandFields {
  strikeSpeedMin: number;
  strikeSpeedMax: number;
  maxHandSpeed: number;
  aimSpeed: number;
  grabSpeed: number;
  waveSpeed: number;
  spreadAtRest: number;
  spreadAtFullPower: number;
  deviationAtFullPower: number;
  handPainSpeed: number;
}
export interface RageBodyFields {
  walkSpeed: number;
  crouchWalkSpeed: number;
}

/**
 * Writes the rage values into `target`, computed from the unmodified `base`. active false writes
 * the base values back. Hand and body params are read live by the systems, so this takes effect
 * on the next substep with no change to @hvf/hands.
 */
export function applyRageToHands(
  target: RageHandFields,
  base: Readonly<RageHandFields>,
  active: boolean,
): void {
  const b = RAGE_BOOST;
  const c = RAGE_COST;
  const cap = base.maxHandSpeed < b.maxStrikeSpeed ? base.maxHandSpeed : b.maxStrikeSpeed;
  const up = (v: number): number => {
    const x = v * b.strikeSpeed;
    return x > cap ? cap : x;
  };
  target.strikeSpeedMin = active ? up(base.strikeSpeedMin) : base.strikeSpeedMin;
  target.strikeSpeedMax = active ? up(base.strikeSpeedMax) : base.strikeSpeedMax;
  target.maxHandSpeed = base.maxHandSpeed;
  target.aimSpeed = base.aimSpeed * (active ? b.handSpeed : 1);
  target.grabSpeed = base.grabSpeed * (active ? b.handSpeed : 1);
  target.waveSpeed = base.waveSpeed * (active ? b.handSpeed : 1);
  target.spreadAtRest = base.spreadAtRest * (active ? c.spread : 1);
  target.spreadAtFullPower = base.spreadAtFullPower * (active ? c.spread : 1);
  target.deviationAtFullPower = base.deviationAtFullPower * (active ? c.aimNoise : 1);
  target.handPainSpeed = active ? c.handPainSpeedRage : base.handPainSpeed;
}

export function applyRageToBody(
  target: RageBodyFields,
  base: Readonly<RageBodyFields>,
  active: boolean,
): void {
  const k = active ? RAGE_BOOST.walkSpeed : 1;
  target.walkSpeed = base.walkSpeed * k;
  target.crouchWalkSpeed = base.crouchWalkSpeed * k;
}

/** Longest wind-up the human may use, seconds (input and AI clamp their charge to it). */
export function windupSeconds(rageActive: boolean): number {
  return rageActive ? RAGE_BOOST.windupSecondsRage : RAGE_BOOST.windupSecondsNormal;
}

/** Aim noise of the human AI in metres: base noise, times 1.5 while enraged. */
export function aimNoiseWithRage(baseNoiseM: number, rageActive: boolean): number {
  return rageActive ? baseNoiseM * RAGE_COST.aimNoise : baseNoiseM;
}

/** Lower bound of each of the 5 Annoyance levels (MVP-AIH-03), same numbers as @hvf/ai-human. */
export const ANNOYANCE_LEVEL_STARTS = [0, 20, 40, 60, 80] as const;

/** 0..4: calm, irritated, annoyed, angry, rage. */
export function annoyanceLevelIndex(annoyance: number): number {
  let level = 0;
  for (let i = 0; i < ANNOYANCE_LEVEL_STARTS.length; i++)
    if (annoyance >= (ANNOYANCE_LEVEL_STARTS[i] as number)) level = i;
  return level;
}
