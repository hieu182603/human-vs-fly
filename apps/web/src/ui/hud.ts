import { ringSlot } from '@hvf/audio/direction';
import type { MatchHud } from '@hvf/sim';
import { t, type StringKey } from '../l10n/index.ts';
import { h } from './dom.ts';
import { hudView } from './hud-view.ts';

/**
 * HUD pieces added in M6 (the clock, countdown, hint, stamina and crosshair stay in index.html).
 * Everything shown comes from MatchHud, which the sim computes (MVP-UI-01, MVP-UI-02). Level is
 * written in words and in lit segments, never colour alone (MVP-A11Y-01).
 */
export interface HudInput {
  readonly hud: MatchHud | null;
  readonly role: 'human' | 'fly';
  /** Meals eaten, from the pose buffer (fly HUD). */
  readonly meals: number;
  /** Fly hunger 0..1 from the pose buffer. */
  readonly hunger: number;
}

export interface Hud {
  update(i: HudInput | null): void;
  setSubtitle(key: StringKey | null, ms?: number): void;
  /** Buzz direction ring (MVP-A11Y-02): angle in radians from straight ahead, or null to hide. */
  setBuzz(angle: number | null): void;
  setRingEnabled(on: boolean): void;
}

const SEGMENTS = 5;
export const RING_SLOTS = 16;

export function createHud(root: HTMLElement): Hud {
  const levelText = h('span', { className: 'hud-level' });
  const segments = Array.from({ length: SEGMENTS }, () => h('i'));
  const anger = h(
    'div',
    { id: 'anger', className: 'hud-box', attrs: { role: 'status' } },
    h('span', { className: 'hud-label' }),
    h('span', { className: 'hud-segments' }, ...segments),
    levelText,
  );
  const pain = h('div', { id: 'pain', className: 'hud-box hud-pain' });
  const rage = h('div', { id: 'rage', className: 'hud-box hud-rage', attrs: { role: 'timer' } });
  const vignette = h('div', { id: 'rage-vignette' });
  const danger = h('div', { id: 'danger', className: 'hud-box hud-danger' });
  const score = h('div', { id: 'score', className: 'hud-box' });
  const meals = h('div', { id: 'meals', className: 'hud-box' });
  const subtitle = h('div', { id: 'subtitle', attrs: { role: 'status', 'aria-live': 'polite' } });
  const dots = Array.from({ length: RING_SLOTS }, (_, k) =>
    h('i', { attrs: { style: `--k:${k}` } }),
  );
  const ring = h('div', { id: 'buzz-ring', attrs: { 'aria-hidden': 'true' } }, ...dots);
  root.append(vignette, anger, pain, rage, danger, score, meals, subtitle, ring);
  const label = anger.firstElementChild as HTMLElement;
  for (const e of [anger, pain, rage, danger, score, meals, subtitle, ring, vignette])
    e.style.display = 'none';
  let subtitleUntil = 0;
  let ringOn = false;

  const show = (e: HTMLElement, on: boolean): void => {
    e.style.display = on ? '' : 'none';
  };

  return {
    update(i) {
      const live = i?.hud && i.hud.phase !== 'countdown' ? i : null;
      show(anger, live !== null);
      show(score, live !== null);
      show(meals, live !== null && live.role === 'fly');
      if (!live || !live.hud) {
        show(pain, false);
        show(rage, false);
        show(danger, false);
        show(vignette, false);
        return;
      }
      const v = hudView(live.hud, live.role);
      label.textContent = t(live.role === 'human' ? 'hud.anger.human' : 'hud.anger.fly');
      segments.forEach((s, k) => s.classList.toggle('lit', k < v.levelsLit));
      levelText.textContent = `${t(`level.${v.level}` as StringKey)} (${v.annoyance})`;
      score.textContent = t('hud.score', { score: v.score });
      meals.textContent = t('hud.hunger', {
        percent: Math.round(live.hunger * 100),
        count: live.meals,
      });
      meals.style.setProperty('--hunger', String(live.hunger));
      const parts: string[] = [];
      if (v.painLeft) parts.push(t('hud.pain.left'));
      if (v.painRight) parts.push(t('hud.pain.right'));
      pain.textContent = parts.join(' · ');
      show(pain, live.role === 'human' && parts.length > 0);
      const clock =
        v.rageSeconds !== null
          ? `${Math.floor(v.rageSeconds / 60)}:${String(v.rageSeconds % 60).padStart(2, '0')}`
          : '';
      rage.textContent = v.ragePending ? t('hud.rage.pending') : t('hud.rage.clock', { clock });
      show(rage, v.rageSeconds !== null || v.ragePending);
      show(vignette, live.role === 'human' && (v.rageSeconds !== null || v.ragePending));
      danger.textContent = t('hud.danger');
      show(danger, v.danger);
    },
    setSubtitle(key, ms = 2500) {
      if (key === null) {
        subtitle.textContent = '';
        show(subtitle, false);
        return;
      }
      subtitle.textContent = t(key);
      show(subtitle, true);
      subtitleUntil = performance.now() + ms;
      setTimeout(() => {
        if (performance.now() >= subtitleUntil - 1) show(subtitle, false);
      }, ms + 20);
    },
    setBuzz(angle) {
      show(ring, ringOn && angle !== null);
      if (angle === null) return;
      const slot = ringSlot(angle, RING_SLOTS);
      dots.forEach((d, k) => d.classList.toggle('lit', k === slot));
    },
    setRingEnabled(on) {
      ringOn = on;
      if (!on) show(ring, false);
    },
  };
}
