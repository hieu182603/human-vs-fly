import type { HintId } from '@hvf/sim/rules';
import type { StringKey } from '../l10n/index.ts';

/**
 * Context hints for the first match of each role (MVP-FLOW-08): shown when needed, once each,
 * switched off in settings. Pure: what is going on in, the hint to show (or null) out. The caller
 * checks shouldShowHint() and marks the hint seen once it was shown.
 */
export interface HintContext {
  readonly role: 'human' | 'fly';
  readonly device: 'kbm' | 'pad' | 'touch';
  /** Seconds since the match clock started. */
  readonly matchSeconds: number;
  readonly human?: {
    readonly posture: 'lying' | 'sitting' | 'standing' | 'crouching' | 'moving';
    readonly canReachSwitch: boolean;
    /** Aimed at a soft surface (blanket, pillow) with the fly near. */
    readonly aimAtSoft: boolean;
    readonly flyNearHand: boolean;
    readonly struckTimes: number;
  };
  readonly fly?: {
    readonly landed: boolean;
    readonly exhausted: boolean;
    readonly nearHumanHead: boolean;
    readonly humanAngry: boolean;
    readonly flyingSeconds: number;
  };
}

export interface Hint {
  readonly id: HintId;
  readonly key: StringKey;
}

/** First hint that applies, in the order a new player needs them. */
export function pickHint(c: HintContext, seen: ReadonlySet<string>): Hint | null {
  const want = (id: HintId, key: StringKey, cond: boolean): Hint | null =>
    cond && !seen.has(id) ? { id, key } : null;
  if (c.role === 'human' && c.human) {
    const h = c.human;
    return (
      want(
        'human.standUp',
        `hint.human.standUp.${c.device}`,
        h.posture === 'lying' || h.posture === 'sitting',
      ) ??
      want('human.light', `hint.human.light.${c.device}`, h.canReachSwitch) ??
      want(
        'human.aim',
        `hint.human.aim.${c.device}`,
        h.posture !== 'lying' && h.struckTimes === 0 && c.matchSeconds > 8,
      ) ??
      want('human.softSurface', 'hint.human.softSurface', h.aimAtSoft && h.flyNearHand) ??
      want('human.clap', `hint.human.clap.${c.device}`, h.struckTimes >= 2) ??
      want('human.grab', `hint.human.grab.${c.device}`, h.struckTimes >= 4)
    );
  }
  if (c.role === 'fly' && c.fly) {
    const f = c.fly;
    return (
      want('fly.fly', `hint.fly.fly.${c.device}`, !f.landed && c.matchSeconds > 1) ??
      want('fly.altitude', `hint.fly.altitude.${c.device}`, f.flyingSeconds > 6) ??
      want('fly.land', `hint.fly.land.${c.device}`, f.flyingSeconds > 12) ??
      want('fly.boost', `hint.fly.boost.${c.device}`, f.flyingSeconds > 20 && !f.exhausted) ??
      want('fly.buzz', `hint.fly.buzz.${c.device}`, f.nearHumanHead) ??
      want('fly.hide', 'hint.fly.hide', f.humanAngry)
    );
  }
  return null;
}
