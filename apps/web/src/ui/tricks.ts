import type { Role, SimEvent } from '@hvf/core';
import { PRANK_POINTS, SHARP_MISSES, type PrankId, type TrickView } from '@hvf/sim/rules';
import { t, tDynamic } from '../l10n/index.ts';
import { h } from './dom.ts';

/**
 * The player's pranks, combo meter and floating words (MVP-MATCH-06). Everything comes from the
 * sim's TrickView and events; the UI counts nothing itself. Done and failed are a mark and a word,
 * never colour alone (MVP-A11Y-01).
 */

/** What a prank asks for, in words. */
export function prankText(id: PrankId, target: number): string {
  return tDynamic('prank.', id, { target, misses: SHARP_MISSES });
}

export interface PrankRow {
  readonly text: string;
  readonly mark: '\u2605' | '\u2606' | '\u2715';
  /** `1/3` while counting; the outcome once it is decided. */
  readonly note: string;
  readonly status: 'open' | 'done' | 'failed';
  /** The one goal that small screens keep. */
  readonly current: boolean;
}

export function prankRows(view: TrickView): readonly PrankRow[] {
  const current = view.pranks.findIndex((p) => p.status === 'open');
  return view.pranks.map((p, i) => ({
    text: prankText(p.id, p.target),
    mark: p.status === 'done' ? '\u2605' : p.status === 'failed' ? '\u2715' : '\u2606',
    note:
      p.status !== 'open'
        ? t(p.status === 'done' ? 'hud.prank.done' : 'hud.prank.failed')
        : p.target > 1
          ? `${p.progress}/${p.target}`
          : '',
    status: p.status,
    current: i === current,
  }));
}

export interface Pop {
  readonly word: string;
  readonly points: string;
  readonly level: number;
}

/** The word that jumps up for an event, or null: only this player's own combo acts have one. */
export function popOf(e: SimEvent, role: Role): Pop | null {
  if (e.type !== 'ComboAct' || e.role !== role) return null;
  return {
    word: tDynamic(`pop.${role}.`, e.action),
    points: `+${e.points}`,
    level: e.level,
  };
}

/** The banner of a finished prank, or null. */
export function bannerOf(e: SimEvent, view: TrickView | undefined, role: Role): string | null {
  if (e.type !== 'PrankDone' || e.role !== role) return null;
  const target = view?.pranks.find((p) => p.id === e.prank)?.target ?? 1;
  return t('hud.prank.banner', {
    prank: prankText(e.prank as PrankId, target),
    points: PRANK_POINTS,
  });
}

const MAX_POPS = 3;
const POP_MS = 1100;
const BANNER_MS = 2800;

export interface TrickHud {
  readonly list: HTMLElement;
  readonly combo: HTMLElement;
  readonly banner: HTMLElement;
  readonly pops: HTMLElement;
  /** `intro` shows the goals large while the countdown runs. */
  update(view: TrickView | null, intro: boolean): void;
  onEvent(e: SimEvent, role: Role): void;
  clear(): void;
}

export function createTrickHud(): TrickHud {
  const stars = h('span', { className: 'prank-stars' });
  const rows = Array.from({ length: 3 }, () => ({
    li: h('li'),
    mark: h('b', { attrs: { 'aria-hidden': 'true' } }),
    text: h('span'),
    note: h('small'),
  }));
  for (const r of rows) r.li.append(r.mark, r.text, r.note);
  const list = h(
    'div',
    { id: 'pranks', className: 'hud-box' },
    h('div', { className: 'hud-label' }, t('hud.pranks'), stars),
    h('ul', {}, ...rows.map((r) => r.li)),
  );
  const comboText = h('strong');
  const comboPoints = h('span');
  const comboBar = h('i');
  const combo = h('div', { id: 'combo', className: 'hud-box' }, comboText, comboPoints, comboBar);
  const banner = h('div', {
    id: 'prank-banner',
    className: 'hud-box',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const pops = h('div', { id: 'pops', attrs: { 'aria-hidden': 'true' } });
  let last: TrickView | undefined;
  let bannerTimer: ReturnType<typeof setTimeout> | undefined;

  const show = (e: HTMLElement, on: boolean): void => {
    e.style.display = on ? '' : 'none';
  };
  const setText = (e: Element, text: string): void => {
    if (e.textContent !== text) e.textContent = text;
  };
  for (const e of [list, combo, banner]) show(e, false);

  return {
    list,
    combo,
    banner,
    pops,
    update(view, intro) {
      last = view ?? last;
      show(list, view !== null);
      show(combo, view !== null && !intro && view.combo.level > 0);
      if (!view) return;
      list.toggleAttribute('data-intro', intro);
      const shown = prankRows(view);
      setText(stars, `\u2605 ${shown.filter((r) => r.status === 'done').length}/${shown.length}`);
      rows.forEach((r, i) => {
        const row = shown[i];
        if (!row) return;
        r.li.dataset['status'] = row.status;
        r.li.toggleAttribute('data-current', row.current);
        setText(r.mark, row.mark);
        setText(r.text, row.text);
        setText(r.note, row.note);
      });
      combo.dataset['level'] = String(view.combo.level);
      setText(comboText, t('hud.combo', { level: view.combo.level }));
      setText(comboPoints, t('hud.combo.points', { points: view.combo.points }));
      comboBar.style.transform = `scaleX(${view.combo.left.toFixed(3)})`;
    },
    onEvent(e, role) {
      const done = bannerOf(e, last, role);
      if (done) {
        banner.textContent = done;
        show(banner, true);
        clearTimeout(bannerTimer);
        bannerTimer = setTimeout(() => show(banner, false), BANNER_MS);
      }
      const pop = popOf(e, role);
      if (!pop) return;
      while (pops.childElementCount >= MAX_POPS) pops.firstElementChild?.remove();
      const el = h(
        'div',
        { className: 'pop', attrs: { 'data-level': String(pop.level) } },
        pop.word,
        h('span', { text: pop.points }),
      );
      pops.append(el);
      setTimeout(() => el.remove(), POP_MS);
    },
    clear() {
      last = undefined;
      clearTimeout(bannerTimer);
      show(banner, false);
      pops.replaceChildren();
    },
  };
}
