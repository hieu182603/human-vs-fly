import { SIM_HZ, type SimEvent, type SimEventType } from '@hvf/core';
import {
  CinematicPlanner,
  MAX_RAGE_SECONDS,
  SHOT_TEMPLATES,
  clipReadyTick,
  type CinematicSettingValue,
  type PlannerOptions,
  type RuleKind,
} from './rules.ts';
import type { ReplayFrame, ReplayRecorder } from './recorder.ts';

export * from './recorder.ts';
export * from './shot.ts';
export {
  CINEMATIC_SETTING_VALUES,
  SHOT_TEMPLATES,
  clipReadyTick,
  kindOf,
  type CinematicSettingValue,
  type ShotTemplate,
} from './rules.ts';

/**
 * Camera director (GDD 2.6, TDD 3.8). Every cinematic is rebuilt from the match replay buffer;
 * nothing pre-recorded replaces a result. The director decides WHAT plays (from sim events, the
 * rate limit and the player's setting); the player turns a clip into frames over real time.
 */
export type CinematicKind = RuleKind;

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

/** A decision to cut a clip: the clip can be cut once the match reaches readyTick. */
export interface ClipRequest {
  readonly kind: CinematicKind;
  readonly eventTick: number;
  readonly fromTick: number;
  /** The tick when the whole window exists (event tick plus the "after" part). */
  readonly readyTick: number;
  /** Fly for Kill Cam and Near Miss, human for Rage and Epic Fail. */
  readonly subjectId: number;
  /** Near Miss: the distance shown on screen, millimetres. */
  readonly distanceMm?: number;
}

/** All four shots are selected by the same per-match planner in the sim worker. */
export class CinematicDirector {
  private readonly planner: CinematicPlanner;

  constructor(options: PlannerOptions) {
    this.planner = new CinematicPlanner(options);
  }

  get usedBudgetTicks(): number {
    return this.planner.usedBudgetTicks;
  }

  get budgetTicks(): number {
    return this.planner.budgetTicks;
  }

  setSetting(setting: CinematicSettingValue): void {
    this.planner.setSetting(setting);
  }

  onEvent(event: SimEvent): ClipRequest | null {
    let subjectId: number;
    let distanceMm: number | undefined;
    if (event.type === 'HitConfirmed') subjectId = event.victim;
    else if (event.type === 'NearMiss') {
      subjectId = event.fly;
      distanceMm = Math.round(event.distanceM * 10000) / 10;
    } else if (event.type === 'RageEntered' || event.type === 'EpicFail') {
      // Only the match observer decides whether a miss and harm form an Epic Fail.
      subjectId = event.human;
    } else return null;
    const play = this.planner.offer(event)?.play;
    if (!play) return null;
    const t = SHOT_TEMPLATES[play.kind];
    return {
      kind: play.kind,
      eventTick: event.tick,
      fromTick: Math.max(0, event.tick - Math.round(t.beforeSeconds * SIM_HZ)),
      readyTick: clipReadyTick(play.kind, event.tick),
      subjectId,
      ...(distanceMm === undefined ? {} : { distanceMm }),
    };
  }
}

/** A cut clip: independent copies of the replayed frames, safe to transfer to the main thread. */
export interface Clip {
  readonly kind: CinematicKind;
  readonly eventTick: number;
  readonly subjectId: number;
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
    subjectId: req.subjectId,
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
    const speed = SHOT_TEMPLATES[clip.kind].speed;
    // Even a longer externally supplied Rage clip must finish within the host timeout.
    this.speed =
      clip.kind === 'rage'
        ? Math.max(speed, (clip.frames.length - 1) / (MAX_RAGE_SECONDS * SIM_HZ))
        : speed;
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
