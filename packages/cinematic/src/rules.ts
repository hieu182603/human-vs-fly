import { SIM_HZ, type SimEvent } from '@hvf/core';

/**
 * When a cinematic may play (MVP-CINE-03, MVP-CINE-04, MVP-CINE-05). Pure rules: they take sim
 * events and the player's setting and say which cinematic plays, if any. How the shot looks is
 * the camera director's job (M4); nothing here touches rendering.
 */
export type RuleKind = 'kill-cam' | 'near-miss' | 'epic-fail' | 'rage';
export const CINEMATIC_SETTING_VALUES = ['all', 'kill-cam', 'off'] as const;
export type CinematicSettingValue = (typeof CINEMATIC_SETTING_VALUES)[number];

/** At most one Near Miss, one Epic Fail per 60 s (Kill Cam and Rage have their own rules). */
export const RULE_COOLDOWN_TICKS = 60 * SIM_HZ;
/** All cinematics together stay under this share of the match length (proposed). */
export const CINEMATIC_BUDGET_SHARE = 0.1;

/** Replay windows and playback speeds. Rage cannot wait for post-roll: the match is frozen. */
export interface ShotTemplate {
  readonly beforeSeconds: number;
  readonly afterSeconds: number;
  readonly speed: number;
}

export const SHOT_TEMPLATES: Readonly<Record<RuleKind, ShotTemplate>> = {
  'kill-cam': { beforeSeconds: 2.5, afterSeconds: 0, speed: 0.4 },
  'near-miss': { beforeSeconds: 0.5, afterSeconds: 0.5, speed: 0.25 },
  'epic-fail': { beforeSeconds: 2.5, afterSeconds: 1, speed: 0.5 },
  rage: { beforeSeconds: 2, afterSeconds: 0, speed: 0.5 },
};

export const MAX_RAGE_SECONDS = 10;

/** The first frame showing a tick's outcome is recorded immediately after that tick. */
export function clipReadyTick(kind: RuleKind, eventTick: number): number {
  return eventTick + 1 + Math.round(SHOT_TEMPLATES[kind].afterSeconds * SIM_HZ);
}

/** Charge a full playback, rounding up to a whole tick, even if the player skips. */
function playbackSeconds(kind: RuleKind): number {
  const template = SHOT_TEMPLATES[kind];
  const intervals = Math.round(template.beforeSeconds * SIM_HZ) + clipReadyTick(kind, 0);
  const seconds = Math.ceil(intervals / template.speed) / SIM_HZ;
  return kind === 'rage' ? Math.min(seconds, MAX_RAGE_SECONDS) : seconds;
}

export const RULE_SECONDS: Readonly<Record<RuleKind, number>> = {
  'kill-cam': playbackSeconds('kill-cam'),
  'near-miss': playbackSeconds('near-miss'),
  'epic-fail': playbackSeconds('epic-fail'),
  rage: playbackSeconds('rage'),
};

export interface CinematicPlan {
  readonly kind: RuleKind;
  readonly tick: number;
  readonly durationTicks: number;
}

/** What the host does with an event: play the plan, or skip (and for Rage, resume at once). */
export interface CinematicDecision {
  readonly play: CinematicPlan | null;
  /**
   * The event was RageEntered and the cinematic will not play: the host must call the sim's
   * endCinematic() straight away so the 45 s rage clock starts (MVP-MATCH-05).
   */
  readonly resumeRageNow: boolean;
}

export interface PlannerOptions {
  readonly matchSeconds: number;
  readonly setting: CinematicSettingValue;
}

export function kindOf(e: SimEvent): RuleKind | null {
  switch (e.type) {
    case 'HitConfirmed':
      return 'kill-cam';
    case 'NearMiss':
      return 'near-miss';
    case 'EpicFail':
      return 'epic-fail';
    case 'RageEntered':
      return 'rage';
    default:
      return null;
  }
}

/**
 * Decides cinematics for one match. Kill Cam always plays unless cinematics are off (it is the
 * result of the match). Near Miss and Epic Fail play at most once per 60 s each, and only while
 * the total of all cinematics stays inside 10% of the match. Rage plays once per match, the first
 * time Rage is entered, whatever the budget. The setting "Chỉ Kill Cam" allows only Kill Cam;
 * "Tắt" allows none.
 */
export class CinematicPlanner {
  private readonly last = new Map<RuleKind, number>();
  private usedTicks = 0;
  private rageDone = false;
  readonly budgetTicks: number;

  private setting: CinematicSettingValue;

  constructor(opts: PlannerOptions) {
    this.setting = opts.setting;
    this.budgetTicks = Math.floor(opts.matchSeconds * SIM_HZ * CINEMATIC_BUDGET_SHARE);
  }

  /** Changes in the pause menu keep the same cooldowns, Rage flag and budget. */
  setSetting(setting: CinematicSettingValue): void {
    this.setting = setting;
  }

  get usedBudgetTicks(): number {
    return this.usedTicks;
  }

  /** Feeds one sim event; returns what to do with it, or null for events that are no trigger. */
  offer(e: SimEvent): CinematicDecision | null {
    const kind = kindOf(e);
    if (!kind) return null;
    const play = this.plan(kind, e.tick);
    if (kind === 'rage') {
      if (this.rageDone) return null;
      this.rageDone = true;
      if (this.setting !== 'all') return { play: null, resumeRageNow: true };
    } else if (kind === 'kill-cam') {
      if (this.setting === 'off') return { play: null, resumeRageNow: false };
    } else {
      if (this.setting !== 'all') return { play: null, resumeRageNow: false };
      const last = this.last.get(kind);
      if (last !== undefined && e.tick - last < RULE_COOLDOWN_TICKS)
        return { play: null, resumeRageNow: false };
      // One terminal kill and one possible Rage must still fit after every optional shot.
      const reserved =
        this.plan('kill-cam', e.tick).durationTicks +
        (this.rageDone ? 0 : this.plan('rage', e.tick).durationTicks);
      if (this.usedTicks + play.durationTicks + reserved > this.budgetTicks)
        return { play: null, resumeRageNow: false };
      this.last.set(kind, e.tick);
    }
    this.usedTicks += play.durationTicks;
    return { play, resumeRageNow: false };
  }

  private plan(kind: RuleKind, tick: number): CinematicPlan {
    return { kind, tick, durationTicks: Math.round(RULE_SECONDS[kind] * SIM_HZ) };
  }
}
