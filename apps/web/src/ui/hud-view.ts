import type { MatchHud } from '@hvf/sim';
import { SIM_HZ } from '@hvf/core';

/**
 * What the HUD shows, computed from the sim's MatchHud only (MVP-UI-01, MVP-UI-02): no HUD number
 * is calculated by the UI itself.
 */
export interface HudView {
  readonly annoyance: number;
  /** 0..4, the number of segments lit minus one. */
  readonly level: number;
  readonly levelsLit: number;
  readonly painLeft: boolean;
  readonly painRight: boolean;
  /** Seconds left of the rage clock, or null when rage is not running. */
  readonly rageSeconds: number | null;
  /** Rage cinematic running (the match is frozen). */
  readonly ragePending: boolean;
  readonly danger: boolean;
  readonly score: number;
}

export function hudView(hud: MatchHud, role: 'human' | 'fly'): HudView {
  return {
    annoyance: Math.round(hud.annoyance),
    level: hud.annoyanceLevel,
    levelsLit: hud.annoyanceLevel + 1,
    painLeft: hud.handPain.left,
    painRight: hud.handPain.right,
    rageSeconds: hud.ragePhase === 'active' ? Math.ceil(hud.rageTicksLeft / SIM_HZ) : null,
    ragePending: hud.ragePhase === 'pending',
    danger: role === 'fly' && hud.danger,
    score: Math.round(role === 'human' ? hud.score.human : hud.score.fly),
  };
}
