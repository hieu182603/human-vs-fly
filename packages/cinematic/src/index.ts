import { SIM_HZ, type SimEvent, type SimEventType } from '@hvf/core';
import { CinematicPlanner, type PlannerOptions } from './rules.ts';
import type { ReplayFrame, ReplayRecorder } from './recorder.ts';

export * from './recorder.ts';
export * from './shot.ts';
export { CINEMATIC_SETTING_VALUES, type CinematicSettingValue } from './rules.ts';

/**
 * Camera director (GDD 2.6, TDD 3.8). Every cinematic is rebuilt from the match replay buffer;
 * nothing pre-recorded replaces a result. The director decides WHAT plays (from sim events, the
 * rate limit and the player's setting); the player turns a clip into frames over real time.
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

/** What each template cuts from the replay and how fast it plays. */
export interface ShotTemplate {
  /** Seconds of match time before the event that are replayed. */
  readonly beforeSeconds: number;
  /** Seconds after the event. */
  readonly afterSeconds: number;
  /** Playback speed against real time (0.25 is four times slower). */
  readonly speed: number;
}

/** Windows of the shots; Epic Fail and Rage are declared for the clip cutter but built in M6. */
export const SHOT_TEMPLATES: Readonly<Record<CinematicKind, ShotTemplate>> = {
  'kill-cam': { beforeSeconds: 2.5, afterSeconds: 0, speed: 0.4 },
  'near-miss': { beforeSeconds: 0.5, afterSeconds: 0.5, speed: 0.25 },
  'epic-fail': { beforeSeconds: 2.5, afterSeconds: 1, speed: 0.5 },
  rage: { beforeSeconds: 2, afterSeconds: 1, speed: 0.6 },
};

/** A decision to cut a clip: the clip can be cut once the match reaches readyTick. */
export interface ClipRequest {
  readonly kind: CinematicKind;
  readonly eventTick: number;
  readonly fromTick: number;
  /** The tick when the whole window exists (event tick plus the "after" part). */
  readonly readyTick: number;
  /** Agent id of the fly the shot follows. */
  readonly flyId: number;
  /** Near Miss: the distance shown on screen, millimetres. */
  readonly distanceMm?: number;
}

/**
 * Turns sim events into clip requests for the two shots this package builds: Kill Cam and Near
 * Miss. WHETHER one may play (setting, 60 s limit, 10% budget) is decided by CinematicPlanner
 * (rules.ts); this adds WHAT to cut. Epic Fail and Rage (MVP-CINE-03, 04) are M6's: the host
 * feeds them to its own planner, and this director never sees them.
 */
export class CinematicDirector {
  private readonly planner: CinematicPlanner;

  constructor(options: PlannerOptions) {
    this.planner = new CinematicPlanner(options);
  }

  onEvent(event: SimEvent): ClipRequest | null {
    let flyId: number;
    let distanceMm: number | undefined;
    if (event.type === 'HitConfirmed') flyId = event.victim;
    else if (event.type === 'NearMiss') {
      flyId = event.fly;
      distanceMm = Math.round(event.distanceM * 10000) / 10;
    } else return null;
    const play = this.planner.offer(event)?.play;
    if (!play) return null;
    const t = SHOT_TEMPLATES[play.kind];
    return {
      kind: play.kind,
      eventTick: event.tick,
      fromTick: Math.max(0, event.tick - Math.round(t.beforeSeconds * SIM_HZ)),
      // +1: the frame recorded after the tick that raised the event shows its result.
      readyTick: event.tick + 1 + Math.round(t.afterSeconds * SIM_HZ),
      flyId,
      ...(distanceMm === undefined ? {} : { distanceMm }),
    };
  }
}

/** A cut clip: independent copies of the replayed frames, safe to transfer to the main thread. */
export interface Clip {
  readonly kind: CinematicKind;
  readonly eventTick: number;
  readonly flyId: number;
  readonly frames: readonly ReplayFrame[];
  readonly distanceMm?: number;
}

/** Cuts the clip a request asks for; null when the ring no longer holds any of it. */
export function cutClip(recorder: ReplayRecorder, req: ClipRequest): Clip | null {
  const frames = recorder.copyRange(req.fromTick, req.readyTick);
  if (frames.length < 2) return null;
  return {
    kind: req.kind,
    eventTick: req.eventTick,
    flyId: req.flyId,
    frames,
    ...(req.distanceMm === undefined ? {} : { distanceMm: req.distanceMm }),
  };
}

/** "3,2 mm": the Near Miss label (MVP-CINE-02), one decimal, Vietnamese comma. */
export function formatMillimetres(mm: number): string {
  return `${mm.toFixed(1).replace('.', ',')} mm`;
}

export interface PlayerSample {
  readonly prev: ReplayFrame;
  readonly next: ReplayFrame;
  /** 0..1 between prev and next. */
  readonly alpha: number;
  /** 0..1 through the whole clip. */
  readonly progress: number;
}

/**
 * Plays a clip over real time at the template's slow-motion speed. Any key, button or tap calls
 * skip(). The player only reads its own copies, never the live match.
 */
export class ClipPlayer {
  readonly clip: Clip;
  private readonly speed: number;
  /** Position in frames, fractional. */
  private cursor = 0;
  private skipped = false;

  constructor(clip: Clip) {
    this.clip = clip;
    this.speed = SHOT_TEMPLATES[clip.kind].speed;
  }

  get done(): boolean {
    return this.skipped || this.cursor >= this.clip.frames.length - 1;
  }

  /** Seconds of real time the whole clip takes. */
  get realSeconds(): number {
    const n = this.clip.frames.length;
    return (n - 1) / SIM_HZ / this.speed;
  }

  skip(): void {
    this.skipped = true;
  }

  advance(realSeconds: number): void {
    if (this.done) return;
    this.cursor = Math.min(
      this.clip.frames.length - 1,
      this.cursor + realSeconds * SIM_HZ * this.speed,
    );
  }

  sample(): PlayerSample {
    const last = this.clip.frames.length - 1;
    const i = Math.min(last - 1, Math.floor(this.cursor));
    return {
      prev: this.clip.frames[i] as ReplayFrame,
      next: this.clip.frames[i + 1] as ReplayFrame,
      alpha: Math.min(1, this.cursor - i),
      progress: last > 0 ? this.cursor / last : 1,
    };
  }
}
