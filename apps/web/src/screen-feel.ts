/**
 * How fast and how threatened the player should feel this frame (MVP-MATCH-06): drives the speed
 * streaks and red edge of the picture, and widens the view while the fly boosts. Shown state only,
 * read from what the sim already published.
 */
export interface FeelInput {
  /** False in menus, pause and cinematics: everything fades out. */
  readonly active: boolean;
  /** Fly speed in m/s; 0 for the human. */
  readonly flySpeed: number;
  /** A hand is coming at the fly. */
  readonly danger: boolean;
  readonly rage: boolean;
  /** Reduce motion: no streaks and no change of the view angle. */
  readonly still: boolean;
}

export interface Feel {
  readonly speed: number;
  readonly danger: number;
  /** Factor for the vertical view angle, 1 when calm. */
  readonly fov: number;
}

/** Cruising is 1.5 m/s and a full boost 2.5 m/s, so only a boost or a dash streaks. */
const STREAK_FROM = 1.7;
const STREAK_FULL = 2.5;
const FOV_GAIN = 0.12;
const RAGE_EDGE = 0.35;
/** Seconds to cover most of the way to a new value. */
const EASE_SECONDS = 0.12;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export class ScreenFeel {
  private speed = 0;
  private danger = 0;

  update(i: FeelInput, dtSeconds: number): Feel {
    const fast = clamp01((i.flySpeed - STREAK_FROM) / (STREAK_FULL - STREAK_FROM));
    const speed = i.active && !i.still ? fast : 0;
    const danger = !i.active ? 0 : i.danger ? 1 : i.rage ? RAGE_EDGE : 0;
    const k = 1 - Math.exp(-Math.max(0, dtSeconds) / EASE_SECONDS);
    this.speed += (speed - this.speed) * k;
    this.danger += (danger - this.danger) * k;
    return { speed: this.speed, danger: this.danger, fov: 1 + FOV_GAIN * this.speed };
  }
}
