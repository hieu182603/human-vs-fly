import { SIM_HZ, type PoseBody, type SimEvent } from '@hvf/core';
import { shouldShowHint, type HintId, type SaveData } from '@hvf/sim/rules';
import { t, type StringKey } from '../l10n/index.ts';
import type { Device } from './controls-help.ts';
import { keyLabel, type mergeBindings } from './keybinds.ts';

/**
 * Context hints for the first match of each role (MVP-FLOW-08): shown when needed, once each,
 * switched off in settings. Pure: what is going on in, the hint to show (or null) out. The caller
 * checks shouldShowHint() and marks the hint seen once it was shown.
 */
export interface HintContext {
  readonly role: 'human' | 'fly';
  readonly device: Device;
  readonly countdown: boolean;
  /** Seconds since the match clock started. */
  readonly matchSeconds: number;
  readonly human?: {
    readonly posture: 'lying' | 'sitting' | 'standing' | 'crouching' | 'moving';
    readonly canReachSwitch: boolean;
    /** Show the lesson only after a confirmed stun, never based on an unseen target. */
    readonly softStun: boolean;
    readonly struckTimes: number;
  };
  readonly fly?: {
    readonly flying: boolean;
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
      want('human.softSurface', 'hint.human.softSurface', h.softStun) ??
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
      want('human.clap', `hint.human.clap.${c.device}`, h.struckTimes >= 2) ??
      want('human.grab', `hint.human.grab.${c.device}`, h.struckTimes >= 4)
    );
  }
  if (c.role === 'fly' && c.fly) {
    const f = c.fly;
    if (!f.flying && !c.countdown) return null;
    return (
      want('fly.fly', `hint.fly.fly.${c.device}`, c.countdown || c.matchSeconds > 1) ??
      want('fly.hide', 'hint.fly.hide', f.humanAngry) ??
      want('fly.buzz', `hint.fly.buzz.${c.device}`, f.nearHumanHead) ??
      want('fly.altitude', `hint.fly.altitude.${c.device}`, f.flyingSeconds > 6) ??
      want('fly.land', `hint.fly.land.${c.device}`, f.flyingSeconds > 12) ??
      want('fly.boost', `hint.fly.boost.${c.device}`, f.flyingSeconds > 20 && !f.exhausted)
    );
  }
  return null;
}

interface HintInput {
  role: 'human' | 'fly';
  device: Device;
  save: SaveData;
  bindings: ReturnType<typeof mergeBindings>;
  ticksLeft: number;
  countdown: boolean;
  posture: PoseBody['to'];
  postureReady: boolean;
  light: string | null;
  flyMode: number;
  exhausted: boolean;
  nearHead: boolean;
  angry: boolean;
  blocked: boolean;
}

/** Resolve again if the player switches device or changes bindings during a lesson. */
function hintText(id: HintId, i: HintInput): string {
  if (id === 'human.softSurface' || id === 'fly.hide') return t(`hint.${id}`);
  const { device, bindings } = i;
  const keys = bindings[i.role];
  const move = (): string =>
    [keys.forward, keys.left, keys.back, keys.right].map(keyLabel).join('');
  if (id === 'human.standUp') {
    const posture = i.posture === 'lying' ? 'lying' : 'sitting';
    return t(`hint.human.${posture}.${device}`, {
      sitUp: keyLabel(bindings.human.sitUp),
      move: move(),
    });
  }
  if (id === 'human.light') {
    return t(`hint.switch.${device}`, {
      key: keyLabel(bindings.human.light),
      light: i.light ?? '',
    });
  }
  const key = `hint.${id}.${device}` as const;
  if (device !== 'kbm' || i.role === 'human') return t(key);
  const { up, down, land, boost, buzz } = bindings.fly;
  return t(key, {
    move: move(),
    up: keyLabel(up),
    down: keyLabel(down),
    land: keyLabel(land),
    boost: keyLabel(boost),
    buzz: keyLabel(buzz),
  });
}

const READING_TICKS = 4 * SIM_HZ;

/** One instance per match. Gameplay ticks stop during replays and pauses. */
export class MatchHints {
  private strikes = 0;
  private softStun = false;
  private previousTicks: number | undefined;
  private elapsed = 0;
  private flight = 0;
  private active: HintId | null = null;
  private until = 0;
  private seen: Set<string> | undefined;

  observe(event: SimEvent): void {
    if (event.type === 'StrikeMissed') this.strikes++;
    if (event.type === 'FlyStunned' && event.cause === 'soft') {
      this.softStun = true;
      this.strikes++;
    }
  }

  show(i: HintInput): { text: string; seen?: HintId } {
    const delta = i.countdown ? 0 : Math.max(0, (this.previousTicks ?? i.ticksLeft) - i.ticksLeft);
    this.previousTicks = i.ticksLeft;
    this.elapsed += delta;
    const flying = i.flyMode === 0;
    if (flying) this.flight += delta;
    if (i.blocked) return { text: '' };
    if (i.role === 'fly' && i.exhausted) return { text: t('hint.fly.exhausted') };
    if (!i.save.settings.hints) {
      this.active = null;
      this.softStun = false;
      return { text: '' };
    }

    const seated = i.posture === 'lying' || i.posture === 'sitting';
    if (i.role === 'human' && !i.postureReady) return { text: '' };
    if (this.active === 'human.standUp' && i.posture === 'lying') {
      // The second half of the same lesson is shown after the sit-up finishes.
      this.until = this.elapsed + READING_TICKS;
    }
    if (
      this.elapsed >= this.until ||
      (this.active === 'human.standUp' && !seated) ||
      (this.active === 'human.light' && !i.light) ||
      (this.active === 'fly.buzz' && !i.nearHead) ||
      (i.role === 'fly' && !flying && !i.countdown)
    )
      this.active = null;
    if (this.active) return { text: hintText(this.active, i) };

    this.seen ??= new Set(i.save.seenHints);
    const context = {
      role: i.role,
      device: i.device,
      countdown: i.countdown,
      matchSeconds: this.elapsed / SIM_HZ,
    };
    const next = pickHint(
      i.role === 'human'
        ? {
            ...context,
            human: {
              posture: i.posture,
              canReachSwitch: i.light !== null,
              struckTimes: this.strikes,
              softStun: this.softStun,
            },
          }
        : {
            ...context,
            fly: {
              flying,
              exhausted: i.exhausted,
              nearHumanHead: i.nearHead,
              humanAngry: i.angry,
              flyingSeconds: this.flight / SIM_HZ,
            },
          },
      this.seen,
    );
    if (!next || !shouldShowHint(i.save, next.id)) return { text: '' };
    this.active = next.id;
    this.seen.add(next.id);
    this.until = this.elapsed + READING_TICKS;
    return { text: hintText(next.id, i), seen: next.id };
  }
}
