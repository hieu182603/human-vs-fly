import type { FlySpecies } from '@hvf/core';
import {
  DIFFICULTIES,
  MATCH_DURATIONS,
  defaultSettings,
  type Difficulty,
  type SaveData,
  type Settings,
} from '@hvf/sim/rules';
import { t, tDynamic, type StringKey } from '../l10n/index.ts';
import { parseLicenses, type LicenseRow } from './about.ts';
import { DEVICES, FLY_HELP, HUMAN_HELP, type Device } from './controls-help.ts';
import { focusables, h } from './dom.ts';
import { skillPicker } from './fly-skills.ts';
import {
  rebindable,
  rebind,
  resetBinding,
  duplicatesOf,
  type Role as BindRole,
} from './keybinds.ts';
import type { ResultView } from './result-view.ts';
import {
  SETTING_GROUPS,
  SETTING_ITEMS,
  languageChoiceVisible,
  type SettingItem,
} from './settings-schema.ts';

/**
 * The menu screens (MVP-FLOW-02/03/05/06, MVP-UI-03/04): title, match setup, tutorial, about,
 * settings, pause, result, error. They are plain DOM built from vi.json strings; the app shell
 * decides which one is visible (flow.ts) and supplies the callbacks.
 */
export interface MatchChoice {
  role: 'human' | 'fly';
  species?: FlySpecies;
  difficulty: Difficulty;
  durationSeconds: number;
  camera: 'first' | 'third' | null;
}

export interface ScreensHost {
  save(): SaveData;
  device(): Device;
  setSettings(next: Settings): void;
  choose(choice: MatchChoice): void;
  go(
    to:
      | 'play'
      | 'tutorial'
      | 'hosting'
      | 'previewLobby'
      | 'about'
      | 'settings'
      | 'back'
      | 'resume'
      | 'restart'
      | 'toTitle'
      | 'replay'
      | 'swapRole'
      | 'toSetup'
      | 'start',
  ): void;
  /** The player picked a change that needs a page reload; true if they agreed. */
  confirmReload(): boolean;
  /** Export the play log JSON (MVP-DATA-01). */
  exportLog(): void;
}

export interface Screens {
  /** Shows exactly one screen (or none: null while a match runs). */
  show(screen: ScreenName | null): void;
  showResult(view: ResultView): void;
  showError(message: string, onRetry: () => void): void;
  refresh(): void;
  readonly root: HTMLElement;
  /** Focusable items of the visible screen, for gamepad navigation. */
  items(): HTMLElement[];
}

export type ScreenName =
  | 'title'
  | 'setup'
  | 'tutorial'
  | 'hosting'
  | 'lobby'
  | 'about'
  | 'settings'
  | 'paused'
  | 'result'
  | 'error';

const btn = (key: StringKey, onClick: () => void, className = '', id?: string): HTMLButtonElement =>
  h('button', {
    ...(id ? { id } : {}),
    className,
    text: t(key),
    attrs: { type: 'button' },
    on: { click: onClick },
  });

export function createScreens(host: ScreensHost, licensesMarkdown: string): Screens {
  const root = h('div', { id: 'screens' });
  const sections = new Map<ScreenName, HTMLElement>();
  let current: ScreenName | null = null;
  const licenses: LicenseRow[] = parseLicenses(licensesMarkdown);

  const section = (name: ScreenName, ...children: Array<Node | string>): HTMLElement => {
    const s = h(
      'section',
      {
        id: `screen-${name}`,
        className: 'screen',
        attrs: { 'aria-label': t(`screen.${name}` as StringKey) },
      },
      ...children,
    );
    s.style.display = 'none';
    sections.set(name, s);
    root.append(s);
    return s;
  };

  // --- Title --------------------------------------------------------------------------------
  section(
    'title',
    h('h1', { text: t('title.name') }),
    h('p', { text: t('title.tagline') }),
    btn('title.play', () => host.go('play'), 'primary', 'btn-play'),
    btn('title.tutorial', () => host.go('tutorial')),
    btn('title.settings', () => host.go('settings')),
    btn('title.hosting', () => host.go('hosting')),
    btn('title.about', () => host.go('about'), 'credits'),
  );
  section(
    'hosting',
    h('h2', { text: t('screen.hosting') }),
    h('h3', { text: t('hosting.room') }),
    h('p', { text: t('hosting.notice') }),
    btn('hosting.preview', () => host.go('previewLobby'), 'primary'),
    btn('common.back', () => host.go('back')),
  );
  section(
    'lobby',
    h('h2', { text: t('screen.lobby') }),
    h('h3', { text: t('hosting.code') }),
    h('p', { text: t('hosting.notice') }),
    btn('common.back', () => host.go('back')),
  );

  // --- Setup (rebuilt on show so it reflects the saved last match) -----------------------------
  const setup = section('setup');
  const choice: MatchChoice = {
    role: 'fly',
    difficulty: 'normal',
    durationSeconds: 300,
    camera: null,
  };
  function chips<T extends string | number>(
    labelKey: StringKey,
    values: readonly T[],
    selected: () => T,
    pick: (v: T) => void,
    text: (v: T) => string,
  ): HTMLElement {
    const row = h('div', {
      className: 'chips',
      attrs: { role: 'group', 'aria-label': t(labelKey) },
    });
    const paint = (): void => {
      for (const b of row.querySelectorAll('button'))
        b.setAttribute('aria-pressed', String(b.dataset['v'] === String(selected())));
    };
    for (const v of values) {
      row.append(
        h('button', {
          className: 'chip',
          text: text(v),
          attrs: {
            type: 'button',
            'data-v': String(v),
            'aria-label': text(v),
            'aria-pressed': 'false',
          },
          on: {
            click: () => {
              pick(v);
              paint();
            },
          },
        }),
      );
    }
    paint();
    return h(
      'div',
      { className: 'field' },
      h('span', { className: 'field-label', text: t(labelKey) }),
      row,
    );
  }
  function buildSetup(): void {
    const last = host.save().lastMatch;
    choice.role = last.role;
    choice.species = last.species ?? 'housefly';
    choice.difficulty = last.difficulty;
    choice.durationSeconds = last.durationSeconds;
    choice.camera = last.camera;
    const speciesLabel = h('span', { className: 'field-label' });
    function chooseRole(v: MatchChoice['role']): void {
      choice.role = v;
      speciesLabel.textContent = t(v === 'fly' ? 'setup.species' : 'setup.opponent');
    }
    chooseRole(choice.role);
    setup.replaceChildren(
      h('h2', { text: t('setup.title') }),
      h(
        'div',
        { className: 'setup-side' },
        chips(
          'setup.role',
          ['human', 'fly'] as const,
          () => choice.role,
          chooseRole,
          (v) => t(`role.${v}` as StringKey),
        ),
        h(
          'div',
          { className: 'field' },
          speciesLabel,
          skillPicker(choice.species, (v) => (choice.species = v)),
        ),
      ),
      h(
        'div',
        { className: 'setup-side' },
        chips(
          'setup.difficulty',
          DIFFICULTIES,
          () => choice.difficulty,
          (v) => (choice.difficulty = v),
          (v) => t(`difficulty.${v}` as StringKey),
        ),
        chips(
          'setup.duration',
          MATCH_DURATIONS,
          () => choice.durationSeconds,
          (v) => (choice.durationSeconds = v),
          (v) => t('setup.minutes', { n: v / 60 }),
        ),
        chips(
          'setup.camera',
          ['default', 'first', 'third'] as const,
          () => choice.camera ?? 'default',
          (v) => (choice.camera = v === 'default' ? null : v),
          (v) => t(`camera.${v}` as StringKey),
        ),
      ),
      btn(
        'setup.start',
        () => {
          host.choose({ ...choice });
          host.go('start');
        },
        'primary',
        'btn-start',
      ),
      btn('common.back', () => host.go('back')),
    );
  }

  // --- Tutorial ---------------------------------------------------------------------------------
  const tutorial = section('tutorial');
  function buildTutorial(device: Device): void {
    const table = (rows: ReadonlyArray<readonly [StringKey, StringKey]>): HTMLElement =>
      h(
        'table',
        { className: 'help' },
        ...rows.map(([a, c]) => h('tr', {}, h('th', { text: t(a) }), h('td', { text: t(c) }))),
      );
    tutorial.replaceChildren(
      h('h2', { text: t('tutorial.title') }),
      h('p', { text: t('tutorial.device', { device: t(`device.${device}` as StringKey) }) }),
      h(
        'div',
        { className: 'page' },
        h('h3', { text: t('role.human') }),
        table(HUMAN_HELP[device]),
      ),
      h('div', { className: 'page' }, h('h3', { text: t('role.fly') }), table(FLY_HELP[device])),
      h(
        'div',
        { className: 'chips' },
        ...DEVICES.map((d) =>
          h('button', {
            className: 'chip',
            text: t(`device.${d}` as StringKey),
            attrs: { type: 'button', 'aria-pressed': String(d === device) },
            on: { click: () => buildTutorial(d) },
          }),
        ),
      ),
      btn('common.back', () => host.go('back')),
    );
  }

  // --- About ------------------------------------------------------------------------------------
  section(
    'about',
    h('h2', { text: t('about.title') }),
    h('p', { text: t('about.local') }),
    licenses.length === 0
      ? h('p', { text: t('about.noAssets') })
      : h(
          'ul',
          { className: 'licenses' },
          ...licenses.map((l) =>
            h('li', { text: `${l.asset} (${l.path}), ${l.source}, ${l.license}` }),
          ),
        ),
    btn('common.back', () => host.go('back')),
  );

  // --- Settings ---------------------------------------------------------------------------------
  const settingsEl = section('settings');
  function buildSettings(): void {
    const s = host.save().settings;
    const apply = (next: Settings): void => host.setSettings(next);
    const body: HTMLElement[] = [h('h2', { text: t('settings.title') })];
    for (const group of SETTING_GROUPS) {
      const items = SETTING_ITEMS.filter((i) => i.group === group);
      if (group === 'language' && !languageChoiceVisible()) continue;
      const box = h(
        'fieldset',
        { className: 'group' },
        h('legend', { text: t(`settings.group.${group}` as StringKey) }),
      );
      for (const item of items) box.append(settingControl(item, s, apply));
      if (group === 'controls') box.append(...keyControls(s, apply));
      body.push(box);
    }
    body.push(
      btn('settings.reset', () => {
        host.setSettings(defaultSettings());
        buildSettings();
      }),
      btn('common.back', () => host.go('back')),
    );
    settingsEl.replaceChildren(...body);
  }
  function settingControl(
    item: SettingItem,
    s: Settings,
    apply: (n: Settings) => void,
  ): HTMLElement {
    const label = t(`settings.item.${item.id}` as StringKey);
    const id = `set-${item.id.replace('.', '-')}`;
    let control: HTMLElement;
    if (item.kind === 'toggle') {
      control = h('input', {
        id,
        attrs: { type: 'checkbox' },
        on: {
          change: (e) =>
            apply(item.set(host.save().settings, (e.target as HTMLInputElement).checked)),
        },
      });
      (control as HTMLInputElement).checked = item.get(s);
    } else if (item.kind === 'range') {
      const out = h('output', { text: fmt(item.get(s), item.unit) });
      const input = h('input', {
        id,
        attrs: {
          type: 'range',
          min: String(item.min),
          max: String(item.max),
          step: String(item.step),
          value: String(item.get(s)),
        },
        on: {
          input: (e) => {
            const v = Number((e.target as HTMLInputElement).value);
            out.textContent = fmt(v, item.unit);
            apply(item.set(host.save().settings, v));
          },
        },
      });
      control = h('span', { className: 'range' }, input, out);
    } else {
      const sel = h(
        'select',
        {
          id,
          on: {
            change: (e) => {
              const raw = (e.target as HTMLSelectElement).value;
              const v = typeof item.options[0] === 'number' ? Number(raw) : raw;
              if (item.needsReload && !host.confirmReload()) {
                (e.target as HTMLSelectElement).value = String(item.get(host.save().settings));
                return;
              }
              apply(item.set(host.save().settings, v));
            },
          },
        },
        ...item.options.map((o) =>
          h('option', { text: optionText(item.id, o), attrs: { value: String(o) } }),
        ),
      );
      sel.value = String(item.get(s));
      control = sel;
    }
    return h(
      'div',
      { className: 'field' },
      h('label', { text: label, attrs: { for: id } }),
      control,
    );
  }
  const fmt = (v: number, unit: '' | '%' | 'deg'): string =>
    unit === '%' ? `${v}%` : unit === 'deg' ? `${v}°` : String(v);
  const optionText = (id: string, o: string | number): string => {
    if (id === 'textScale') return `${o}%`;
    if (id === 'fpsLimit') return o === 0 ? t('settings.opt.fpsLimit.0') : `${o} fps`;
    return tDynamic(`settings.opt.${id}.`, String(o));
  };
  function keyControls(s: Settings, apply: (n: Settings) => void): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const role of ['human', 'fly'] as BindRole[]) {
      const warn = h('p', { className: 'warn', attrs: { role: 'alert' } });
      const box = h(
        'div',
        { className: 'keys' },
        h('h4', { text: t(`role.${role}` as StringKey) }),
      );
      for (const action of rebindable(role)) {
        const code = s.keyBindings[`${role}.${action}`];
        const shown = h('button', {
          text: code ?? t('settings.key.default'),
          attrs: { type: 'button' },
        });
        shown.addEventListener('click', () => {
          shown.textContent = t('settings.key.press');
          const onKey = (e: KeyboardEvent): void => {
            e.preventDefault();
            e.stopPropagation();
            removeEventListener('keydown', onKey, true);
            const cur = host.save().settings;
            if (e.code === 'Escape') {
              buildSettings();
              return;
            }
            const r = rebind(cur.keyBindings, role, action, e.code);
            if (r.refused) {
              warn.textContent = t('settings.key.refused');
              buildSettings();
              return;
            }
            apply({ ...cur, keyBindings: r.bindings });
            buildSettings();
          };
          addEventListener('keydown', onKey, true);
        });
        const reset = h('button', {
          text: t('settings.key.reset'),
          attrs: { type: 'button' },
          on: {
            click: () => {
              const cur = host.save().settings;
              apply({ ...cur, keyBindings: resetBinding(cur.keyBindings, role, action) });
              buildSettings();
            },
          },
        });
        box.append(
          h(
            'div',
            { className: 'field' },
            h('span', { text: t(`action.${role}.${action}` as StringKey) }),
            shown,
            reset,
          ),
        );
      }
      const dups = duplicatesOf(s.keyBindings, role);
      if (dups.length > 0)
        warn.textContent = t('settings.key.duplicate', { keys: dups.join(', ') });
      box.append(warn);
      out.push(box);
    }
    return out;
  }

  // --- Pause --------------------------------------------------------------------------------------
  section(
    'paused',
    h('h2', { text: t('pause.title') }),
    btn('pause.resume', () => host.go('resume'), 'primary', 'resume'),
    btn('pause.settings', () => host.go('settings')),
    btn('pause.restart', () => host.go('restart')),
    btn('pause.toTitle', () => host.go('toTitle'), '', 'pause-menu'),
  );

  // --- Result -------------------------------------------------------------------------------------
  const resultEl = section('result');
  function showResult(v: ResultView): void {
    root.dataset['winner'] = v.won === (v.role === 'human') ? 'human' : 'fly';
    const lines = v.score.lines
      .filter((l) => l.points !== 0 || l.count !== 0)
      .map((l) =>
        h(
          'tr',
          {},
          h('th', { text: tDynamic('score.part.', l.id, { count: l.count }) }),
          h('td', { text: `${l.points > 0 ? '+' : ''}${l.points}` }),
        ),
      );
    resultEl.replaceChildren(
      h('h2', { id: 'result-title', text: t(v.won ? 'result.won' : 'result.lost') }),
      h('p', { id: 'result-info', text: t(`result.reason.${v.reason}` as StringKey) }),
      h(
        'table',
        { className: 'score' },
        ...lines,
        h(
          'tr',
          { className: 'total' },
          h('th', { text: t('result.total') }),
          h('td', { id: 'result-score', text: String(v.score.total) }),
        ),
      ),
      h('p', {
        id: 'result-best',
        text: v.newRecord ? t('result.newRecord') : t('result.best', { best: v.best }),
      }),
      h(
        'ul',
        { className: 'stats' },
        ...v.stats.map((s) => h('li', { text: `${tDynamic('stat.', s.id)}: ${s.value}` })),
      ),
      h('p', { id: 'result-seed', text: t('result.seed', { seed: v.seed }) }),
      btn('result.again', () => host.go('replay'), 'primary', 'again'),
      btn('result.swap', () => host.go('swapRole'), '', 'swap'),
      btn('result.setup', () => host.go('toSetup')),
      btn('result.toTitle', () => host.go('toTitle'), '', 'to-menu'),
      btn('result.exportLog', () => host.exportLog()),
    );
    show('result');
  }

  // --- Error ----------------------------------------------------------------------------------------
  const errorEl = section('error');
  function showError(message: string, onRetry: () => void): void {
    errorEl.replaceChildren(
      h('h2', { text: t('error.title') }),
      h('p', { id: 'error-message', text: message }),
      btn('error.retry', onRetry, 'primary', 'error-retry'),
      btn('result.exportLog', () => host.exportLog()),
    );
    show('error');
  }

  function show(name: ScreenName | null): void {
    current = name;
    if (name === 'setup') buildSetup();
    if (name === 'settings') buildSettings();
    if (name === 'tutorial') buildTutorial(host.device());
    for (const [n, el] of sections) el.style.display = n === name ? '' : 'none';
    root.style.display = name === null ? 'none' : '';
    document.body.dataset['screen'] = name ?? 'match';
    if (name) {
      const active = sections.get(name) as HTMLElement;
      active.scrollTop = 0;
      queueMicrotask(() => focusables(active)[0]?.focus({ preventScroll: true }));
    }
  }

  return {
    root,
    show,
    showResult,
    showError,
    refresh() {
      if (current === 'settings') buildSettings();
    },
    items: () => (current ? focusables(sections.get(current) as HTMLElement) : []),
  };
}
