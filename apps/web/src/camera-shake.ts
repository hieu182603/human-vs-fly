import type { Role, SimEvent } from '@hvf/core';

/**
 * Camera shake: a short jolt of the player's view when something hits hard (MVP-HAND-07 for the
 * self-slap, MVP-MATCH-06 for the rest). The cameraShake setting and reduce motion turn it off.
 * Main thread only; it never touches the sim.
 */
export const SHAKE_SECONDS = 0.35;
/** Largest offset in metres, at the moment of a self-slap. Every other jolt is smaller. */
export const SHAKE_AMPLITUDE_M = 0.015;

/** Hand speed, m/s, below which touching something is not an impact worth feeling. */
const IMPACT_FLOOR = 2;
const IMPACT_FULL = 10;

/** How hard an event jolts this player's view, in metres; 0 for events that do not. */
export function shakeOf(e: SimEvent, role: Role): number {
  const human = role === 'human';
  const force = (speed: number): number =>
    Math.min(1, Math.max(0, (speed - IMPACT_FLOOR) / (IMPACT_FULL - IMPACT_FLOOR)));
  switch (e.type) {
    case 'SelfSlap':
      return human ? SHAKE_AMPLITUDE_M : 0;
    case 'HitConfirmed':
      return human ? 0.01 : 0;
    case 'PropBroken':
      return human ? 0.008 : 0.004;
    case 'HandImpact':
      return human ? 0.007 * force(e.speed) : 0;
    case 'Clap':
      return human ? 0.005 * force(e.speed) : 0;
    case 'NearMiss':
      return human ? 0 : 0.006;
    case 'FlyStunned':
      return human ? 0 : 0.008;
    default:
      return 0;
  }
}

export class CameraShake {
  private startMs = -Infinity;
  private amplitude = 0;
  enabled = true;

  kick(nowMs: number, amplitude = SHAKE_AMPLITUDE_M): void {
    // A light touch right after a slap must not cut the slap short.
    if (this.enabled && amplitude > this.strength(nowMs)) {
      this.startMs = nowMs;
      this.amplitude = amplitude;
    }
  }

  /** Offset to add to the camera position now; zero when idle or disabled. */
  offset(nowMs: number): [number, number, number] {
    const a = this.enabled ? this.strength(nowMs) : 0;
    if (a === 0) return [0, 0, 0];
    const t = (nowMs - this.startMs) / 1000;
    return [a * Math.sin(t * 90), a * Math.sin(t * 70 + 1.3), a * 0.5 * Math.sin(t * 110 + 2.1)];
  }

  private strength(nowMs: number): number {
    const t = (nowMs - this.startMs) / 1000;
    return t < 0 || t >= SHAKE_SECONDS ? 0 : this.amplitude * (1 - t / SHAKE_SECONDS);
  }
}
