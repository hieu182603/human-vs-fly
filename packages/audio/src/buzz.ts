import { v3, vDot, vLen, vNorm, vSub, type V3 } from '@hvf/core';

/**
 * Buzz maths (MVP-AUD-01), kept free of Web Audio so Node tests can check it. The source sits
 * exactly where the fly is; pitch follows how hard the wings push; Doppler follows velocity.
 */
export const SPEED_OF_SOUND = 343;
/**
 * The fly never moves faster than 2.5 m/s, which real Doppler turns into under 1% of pitch,
 * inaudible. The shift is multiplied so the flyby can be heard, still within a few percent.
 */
export const DOPPLER_EXAGGERATION = 8;
export const DOPPLER_MIN = 0.9;
export const DOPPLER_MAX = 1.1;

/** Wing-beat tone, Hz, at the quietest and the loudest thrust (loudness in the pose buffer). */
export const BUZZ_HZ_MIN = 170;
export const BUZZ_HZ_MAX = 290;
const LOUDNESS_QUIET = 0.25;
const LOUDNESS_FULL = 0.8;

/**
 * Pitch ratio the listener hears: above 1 when source and listener close in, below 1 when they
 * part. Positions in metres, velocities in m/s.
 */
export function dopplerRatio(
  listener: V3,
  listenerVel: V3,
  source: V3,
  sourceVel: V3,
  exaggeration = DOPPLER_EXAGGERATION,
): number {
  const to = vSub(source, listener);
  if (vLen(to) < 1e-6) return 1;
  const u = vNorm(to);
  // Source speed away from the listener, listener speed toward the source.
  const away = vDot(sourceVel, u);
  const toward = vDot(listenerVel, u);
  const real = (SPEED_OF_SOUND + toward) / (SPEED_OF_SOUND + away);
  const ratio = 1 + (real - 1) * exaggeration;
  return ratio < DOPPLER_MIN ? DOPPLER_MIN : ratio > DOPPLER_MAX ? DOPPLER_MAX : ratio;
}

/** Wing-beat frequency for the loudness the sim reports (more thrust, higher pitch). */
export function buzzBaseHz(loudness: number): number {
  const t = (loudness - LOUDNESS_QUIET) / (LOUDNESS_FULL - LOUDNESS_QUIET);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return BUZZ_HZ_MIN + (BUZZ_HZ_MAX - BUZZ_HZ_MIN) * c;
}

export interface BuzzInput {
  /** Fly position and velocity, metres and m/s. */
  readonly position: V3;
  readonly velocity: V3;
  /** Pose loudness, 0 when the fly sits still (MVP-FLY-04). */
  readonly loudness: number;
  readonly alive: boolean;
}

export interface BuzzParams {
  readonly audible: boolean;
  readonly hz: number;
  readonly gain: number;
  readonly position: V3;
}

/** What the buzz voice must do this frame. Silent when the fly sits still or is dead. */
export function buzzParams(input: BuzzInput, listener: V3, listenerVel: V3): BuzzParams {
  const audible = input.alive && input.loudness > 0.001;
  const ratio = dopplerRatio(listener, listenerVel, input.position, input.velocity);
  return {
    audible,
    hz: buzzBaseHz(input.loudness) * ratio,
    gain: audible ? Math.min(1, input.loudness) : 0,
    position: input.position,
  };
}

/** Velocity from two successive positions dt seconds apart. */
export function velocityFrom(prev: V3, next: V3, dt: number): V3 {
  if (dt <= 0) return v3(0, 0, 0);
  return v3((next.x - prev.x) / dt, (next.y - prev.y) / dt, (next.z - prev.z) / dt);
}
