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
/** How long each plays, seconds of match time it holds back (proposed; tuned with the shots). */
export const RULE_SECONDS: Readonly<Record<RuleKind, number>> = {
  'kill-cam': 3,
  'near-miss': 2,
  'epic-fail': 3,
  rage: 4,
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

  private readonly opts: PlannerOptions;

  constructor(opts: PlannerOptions) {
    this.opts = opts;
    this.budgetTicks = Math.floor(opts.matchSeconds * SIM_HZ * CINEMATIC_BUDGET_SHARE);
  }

  get usedBudgetTicks(): number {
    return this.usedTicks;
  }

  /** Feeds one sim event; returns what to do with it, or null for events that are no trigger. */
  offer(e: SimEvent): CinematicDecision | null {
    const kind = kindOf(e);
    if (!kind) return null;
    if (kind === 'rage') {
      // Once per match: later RageEntered events (there should be none) change nothing.
      if (this.rageDone) return null;
      this.rageDone = true;
      if (this.opts.setting === 'all') this.usedTicks += Math.round(RULE_SECONDS.rage * SIM_HZ);
      const allowed = this.opts.setting === 'all';
      return {
        play: allowed ? this.plan(kind, e.tick) : null,
        resumeRageNow: !allowed,
      };
    }
    if (this.opts.setting === 'off') return { play: null, resumeRageNow: false };
    if (kind === 'kill-cam') return { play: this.plan(kind, e.tick), resumeRageNow: false };
    if (this.opts.setting !== 'all') return { play: null, resumeRageNow: false };
    const last = this.last.get(kind);
    if (last !== undefined && e.tick - last < RULE_COOLDOWN_TICKS)
      return { play: null, resumeRageNow: false };
    const ticks = Math.round(RULE_SECONDS[kind] * SIM_HZ);
    if (this.usedTicks + ticks > this.budgetTicks) return { play: null, resumeRageNow: false };
    this.last.set(kind, e.tick);
    this.usedTicks += ticks;
    return { play: this.plan(kind, e.tick), resumeRageNow: false };
  }

  private plan(kind: RuleKind, tick: number): CinematicPlan {
    return { kind, tick, durationTicks: Math.round(RULE_SECONDS[kind] * SIM_HZ) };
  }
}
