import { SIM_HZ, type SimEventType } from '@hvf/core';

/**
 * Camera director (GDD 2.6, TDD 3.8). Every cinematic is rebuilt from the match replay buffer;
 * nothing pre-recorded replaces a result. Shot templates and playback arrive in M4.
 */
export type CinematicKind = 'kill-cam' | 'near-miss' | 'epic-fail' | 'rage';

export const CINEMATIC_TRIGGER: Readonly<Record<CinematicKind, SimEventType>> = {
  'kill-cam': 'HitConfirmed',
  'near-miss': 'NearMiss',
  'epic-fail': 'EpicFail',
  rage: 'RageEntered',
};

/** At most one of each kind per 60 s, except Kill Cam (GDD 2.6). */
export const CINEMATIC_COOLDOWN_TICKS = 60 * SIM_HZ;

export class CinematicRateLimiter {
  private readonly lastTick = new Map<CinematicKind, number>();

  /** Returns true and records the play if this cinematic may play at this tick. */
  tryPlay(kind: CinematicKind, tick: number): boolean {
    if (kind !== 'kill-cam') {
      const last = this.lastTick.get(kind);
      if (last !== undefined && tick - last < CINEMATIC_COOLDOWN_TICKS) return false;
    }
    this.lastTick.set(kind, tick);
    return true;
  }
}
