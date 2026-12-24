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
  keyLabel,
  mergeBindings,
  rebindable,
  rebind,
  resetBinding,
  duplicatesOf,
  type Role as BindRole,
} from './keybinds.ts';
import type { ResultView } from './result-view.ts';
import { prankText } from './tricks.ts';
import {
  SETTING_GROUPS,
  SETTING_ITEMS,
  languageChoiceVisible,
  type SettingGroup,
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

const MENU_ICONS = {
  play: 'M6 4a2 2 0 0 1 3-1l12 7.3a2 2 0 0 1 0 3.4L9 21a2 2 0 0 1-3-1.7z',
  tutorial: 'M2 5q4-3 9 0v15q-5-3-9 0zm20 0q-4-3-9 0v15q5-3 9 0z',
  settings:
    'M10 2h4l.6 2.4 2.1.9 2.2-1.2 2.9 3-1.3 2.1.9 2.1 2.2.7v3.4l-2.5.4-.9 2 1.1 2-2.9 2.6-2-1.4-2 .8-.6 2.2h-4l-.6-2.3-2-.8-2.1 1.2-2.7-2.9 1.2-2.1-.8-2-2.3-.6v-4l2.5-.6.9-2-1.1-2.2 3-2.7 2 1.2 2-.8z M12 8a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9',
  hosting:
    'M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M1 21v-2a8 6 0 0 1 16 0v2zm16-15h2v3h3v2h-3v3h-2v-3h-3V9h3z',
  about:
    'M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22M12 5a1.65 1.65 0 1 0 0 3.3A1.65 1.65 0 0 0 12 5m-1.5 5h3v8h-3z',
};

function menuIcon(name: keyof typeof MENU_ICONS): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.classList.add('menu-icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', MENU_ICONS[name]);
  path.setAttribute('fill-rule', 'evenodd');
  icon.append(path);
  return icon;
}

export function createScreens(host: ScreensHost, licensesMarkdown: string): Screens {
  const root = h('div', { id: 'screens' });
  const sections = new Map<ScreenName, HTMLElement>();
  let current: ScreenName | null = null;
  const licenses: LicenseRow[] = parseLicenses(licensesMarkdown);

  // A button keeps disclosures reachable with the same D-pad navigation as the rest of the menu.
  function disclosure(label: string, content: HTMLElement): HTMLElement {
    const toggle = h('button', {
      className: 'disclosure',
      text: label,
      attrs: {
        type: 'button',
        'aria-label': label,
        'aria-expanded': 'false',
        'aria-controls': content.id,
      },
      on: {
        click: () => {
          content.hidden = !content.hidden;
          toggle.setAttribute('aria-expanded', String(!content.hidden));
        },
      },
    });
    content.hidden = true;
    return h('div', { className: 'fold' }, toggle, content);
  }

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
  function titleButton(name: keyof typeof MENU_ICONS, className = ''): HTMLButtonElement {
    const button = btn(`title.${name}`, () => host.go(name), className, `btn-${name}`);
    button.prepend(menuIcon(name));
    if (name === 'hosting') button.append(h('span', { text: t('title.preview') }));
    return button;
  }
  section(
    'title',
    h(
      'div',
      { className: 'title-menu' },
      h('h1', { text: t('title.name') }),
      titleButton('play', 'primary'),
      titleButton('tutorial'),
      titleButton('settings'),
      titleButton('hosting', 'preview-link'),
    ),
    titleButton('about', 'credits'),
  );
  section(
    'hosting',
    h('h2', { text: t('screen.hosting') }),
    h('h3', { text: t('preview.title') }),
    h('p', { text: t('preview.notice') }),
    btn('hosting.preview', () => host.go('previewLobby'), 'primary'),
    btn('common.back', () => host.go('back')),
  );
  section(
    'lobby',
    h('h2', { text: t('screen.lobby') }),
    h('p', { text: t('preview.title') }),
    h('p', { text: t('preview.notice') }),
    h('h3', { text: t('hosting.code') }),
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
    const speciesLabel = h('span', { className: 'field-label', id: 'species-label' });
    const goal = h('p', { id: 'setup-goal', attrs: { 'aria-live': 'polite' } });
    function chooseRole(v: MatchChoice['role']): void {
      choice.role = v;
      goal.textContent = t(v === 'fly' ? 'setup.goal.fly' : 'setup.goal.human');
      speciesLabel.textContent = t(v === 'fly' ? 'setup.species' : 'setup.opponent');
    }
    chooseRole(choice.role);
    const start = btn(
      'setup.start',
      () => {
        host.choose({ ...choice });
        host.go('start');
      },
      'primary',
      'btn-start',
    );
    start.prepend(menuIcon('play'));
    setup.replaceChildren(
      h(
        'div',
        { className: 'setup-body' },
        h(
          'div',
          { className: 'role-choice' },
          h('h2', { text: t('setup.title') }),
          chips(
            'setup.role',
            ['human', 'fly'] as const,
            () => choice.role,
            chooseRole,
            (v) => t(`role.${v}` as StringKey),
          ),
          goal,
        ),
        h(
          'div',
          { className: 'setup-details' },
          h(
            'div',
            { className: 'setup-species' },
            speciesLabel,
            skillPicker(choice.species, (v) => (choice.species = v)),
          ),
          h(
            'div',
            { className: 'setup-options' },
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
        ),
      ),
      h(
        'div',
        { className: 'setup-actions' },
        start,
        btn('common.back', () => host.go('back'), '', 'setup-back'),
      ),
    );
  }

  // --- Tutorial ---------------------------------------------------------------------------------
  const tutorial = section('tutorial');
  function buildTutorial(device: Device, role: BindRole): void {
    const bindings = mergeBindings(host.save().settings.keyBindings);
    const page = (side: BindRole): HTMLElement => {
      const b = bindings[side];
      const move = [b.forward, b.left, b.back, b.right].map(keyLabel).join(' ');
      const human = bindings.human;
      const fly = bindings.fly;
      const mapped: Partial<Record<StringKey, string>> = {
        'help.common.kbm': t('guide.common', {
          camera: keyLabel(b.camera),
          pause: keyLabel(b.pause),
        }),
        'help.human.wave.kbm': keyLabel(human.wave),
        'help.human.move.kbm': t('guide.move', {
          move,
          rise: keyLabel(human.sitUp),
          crouch: keyLabel(human.crouch),
        }),
        'help.human.light.kbm': t('guide.light', { light: keyLabel(human.light) }),
        'help.fly.move.kbm': t('guide.fly', { move }),
        'help.fly.vertical.kbm': t('guide.altitude', {
          up: keyLabel(fly.up),
          down: keyLabel(fly.down),
        }),
        'help.fly.boost.kbm': t('guide.hold', { key: keyLabel(fly.boost) }),
        'help.fly.land.kbm': t('guide.land', { land: keyLabel(fly.land), up: keyLabel(fly.up) }),
        'help.fly.buzz.kbm': keyLabel(fly.buzz),
        'help.fly.skill.kbm': keyLabel(fly.skill),
      };
      const rows = side === 'human' ? HUMAN_HELP[device] : FLY_HELP[device];
      return h(
        'div',
        { className: 'page', attrs: { 'data-role': side } },
        h('h3', { text: t(`role.${side}`) }),
        h('p', { text: t(`setup.goal.${side}`) }),
        h(
          'table',
          { className: 'help' },
          h(
            'tbody',
            {},
            ...rows.map(([a, c]) =>
              h('tr', {}, h('th', { text: t(a) }), h('td', { text: mapped[c] ?? t(c) })),
            ),
          ),
        ),
        h('p', { className: 'guide-tip', text: t(side === 'human' ? 'guide.soft' : 'guide.buzz') }),
      );
    };
    tutorial.dataset['role'] = role;
    function change(next: Device, side: BindRole, index: number): void {
      buildTutorial(next, side);
      tutorial.querySelectorAll<HTMLButtonElement>('.chip')[index]?.focus({ preventScroll: true });
    }
    tutorial.replaceChildren(
      h('h2', { text: t('tutorial.title') }),
      h(
        'div',
        { className: 'guide-roles chips' },
        ...(['human', 'fly'] as const).map((side, index) =>
          h('button', {
            className: 'chip',
            text: t(`role.${side}`),
            attrs: {
              type: 'button',
              'aria-label': t(`role.${side}`),
              'aria-pressed': String(role === side),
            },
            on: { click: () => change(device, side, index) },
          }),
        ),
      ),
      h('div', { className: 'guide-pages', attrs: { tabindex: '0' } }, page('human'), page('fly')),
      h(
        'div',
        { className: 'guide-tools' },
        ...DEVICES.map((d, index) =>
          h('button', {
            className: 'chip',
            text: t(`device.${d}`),
            attrs: {
              type: 'button',
              'aria-label': t(`device.${d}`),
              'aria-pressed': String(d === device),
            },
            on: { click: () => change(d, role, index + 2) },
          }),
        ),
        btn('common.back', () => host.go('back')),
      ),
    );
  }

  // --- About ------------------------------------------------------------------------------------
  const credits = (['images', 'actors', 'other'] as const).flatMap((category) => {
    const rows = licenses.filter((l) => {
      const group = l.path.includes('/ui/')
        ? 'images'
        : /\.(glb|blend)/i.test(l.path)
          ? 'actors'
          : 'other';
      return category === group;
    });
    if (!rows.length) return [];
    return [
      disclosure(
        t(`about.${category}`),
        h(
          'ul',
          { id: `licenses-${category}`, className: 'licenses' },
          ...rows.map((l) =>
            h(
              'li',
              {},
              h('strong', { text: l.asset }),
              h('p', { text: l.path }),
              h('p', { text: `${l.source} · ${l.license}` }),
            ),
          ),
        ),
      ),
    ];
  });
  section(
    'about',
    h('h2', { text: t('about.title') }),
    h('strong', { text: t('title.name') }),
    h('p', { text: t('about.data') }),
    h(
      'div',
      { className: 'credit-groups' },
      ...(credits.length ? credits : [h('p', { text: t('about.noAssets') })]),
    ),
    btn('common.back', () => host.go('back')),
  );

  // --- Settings ---------------------------------------------------------------------------------
  const settingsEl = section('settings');
  let activeGroup: SettingGroup = 'controls';
  function buildSettings(): void {
    const apply = (next: Settings): void => host.setSettings(next);
    const groups = SETTING_GROUPS.filter((g) => g !== 'language' || languageChoiceVisible());
    const list = h('div', { className: 'settings-list' });
    const compact = h('select', { attrs: { 'aria-label': t('settings.section') } });
    const sheet = h('div', { className: 'settings-sheet' });
    function openGroup(group: SettingGroup): void {
      activeGroup = group;
      compact.value = group;
      for (const button of list.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.value === group));
      }
      const current = host.save().settings;
      const box = h(
        'fieldset',
        { className: 'group' },
        h('legend', { text: t(`settings.group.${group}`) }),
      );
      for (const item of SETTING_ITEMS) {
        if (item.group === group) box.append(settingControl(item, current, apply));
      }
      if (group === 'controls') box.append(...keyControls(apply));
      sheet.replaceChildren(box);
      sheet.scrollTop = 0;
    }
    for (const group of groups) {
      const button = btn(`settings.group.${group}`, () => openGroup(group), 'chip');
      button.setAttribute('aria-label', t(`settings.group.${group}`));
      button.value = group;
      list.append(button);
      compact.append(h('option', { text: t(`settings.group.${group}`), attrs: { value: group } }));
    }
    compact.addEventListener('change', () => openGroup(compact.value as SettingGroup));
    openGroup(activeGroup);
    settingsEl.replaceChildren(
      h('h2', { text: t('settings.title') }),
      list,
      compact,
      sheet,
      h(
        'div',
        { className: 'settings-tools' },
        btn('settings.reset', () => {
          if (!confirm(t('settings.resetAsk'))) return;
          host.setSettings(defaultSettings());
          buildSettings();
          focusables(settingsEl)[0]?.focus();
        }),
        btn('common.back', () => host.go('back'), 'primary'),
      ),
    );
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
  function keyControls(apply: (n: Settings) => void): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const role of ['human', 'fly'] as BindRole[]) {
      const box = h('div', { id: `keys-${role}`, className: 'keys' });
      const updateRows: Array<() => void> = [];
      const refreshKeys = (): void => {
        for (const update of updateRows) update();
      };
      for (const action of rebindable(role)) {
        const warn = h('p', { className: 'warn', attrs: { role: 'alert' } });
        const actionLabel = t(`action.${role}.${action}` as StringKey);
        const shown = h('button', {
          attrs: { type: 'button' },
        });
        updateRows.push(() => {
          const keys = host.save().settings.keyBindings;
          const binding = (
            mergeBindings(keys)[role] as Readonly<Record<string, readonly string[]>>
          )[action];
          const label = binding ? keyLabel(binding) : t('settings.key.default');
          shown.textContent = label;
          shown.setAttribute('aria-label', `${actionLabel} · ${label}`);
          const duplicates = duplicatesOf(keys, role).filter((key) => binding?.includes(key));
          warn.textContent = duplicates.length
            ? t('settings.key.duplicate', { keys: duplicates.join(', ') })
            : '';
        });
        shown.addEventListener('click', () => {
          if (shown.dataset['listening']) return;
          shown.focus();
          shown.dataset['listening'] = 'true';
          shown.textContent = t('settings.key.press');
          const stop = (): void => {
            removeEventListener('keydown', onKey, true);
            shown.removeEventListener('blur', stop);
            delete shown.dataset['listening'];
            refreshKeys();
          };
          const onKey = (e: KeyboardEvent): void => {
            e.preventDefault();
            e.stopPropagation();
            stop();
            const cur = host.save().settings;
            if (e.code === 'Escape') return;
            const r = rebind(cur.keyBindings, role, action, e.code);
            if (r.refused) {
              warn.textContent = t('settings.key.refused');
              return;
            }
            apply({ ...cur, keyBindings: r.bindings });
            refreshKeys();
          };
          shown.addEventListener('blur', stop);
          addEventListener('keydown', onKey, true);
        });
        const reset = h('button', {
          text: t('settings.key.reset'),
          attrs: { type: 'button' },
          on: {
            click: () => {
              const cur = host.save().settings;
              apply({ ...cur, keyBindings: resetBinding(cur.keyBindings, role, action) });
              refreshKeys();
            },
          },
        });
        box.append(
          h('div', { className: 'field' }, h('span', { text: actionLabel }), shown, reset, warn),
        );
      }
      refreshKeys();
      out.push(disclosure(t('settings.keys', { role: t(`role.${role}`) }), box));
    }
    return out;
  }

  // --- Pause --------------------------------------------------------------------------------------
  const pause = section('paused');
  function buildPause(): void {
    const confirmLoss = (event: 'restart' | 'toTitle'): void => {
      const cancel = btn(
        'common.cancel',
        () => {
          buildPause();
          pause
            .querySelector<HTMLButtonElement>(event === 'restart' ? '#restart' : '#pause-menu')
            ?.focus();
        },
        'primary',
      );
      pause.replaceChildren(
        h('h2', { text: t(event === 'restart' ? 'pause.restart' : 'pause.toTitle') }),
        h('p', { text: t('pause.discard') }),
        cancel,
        btn(event === 'restart' ? 'pause.restart' : 'pause.toTitle', () => host.go(event)),
      );
      cancel.focus();
    };
    pause.replaceChildren(
      h('h2', { text: t('pause.title') }),
      btn('pause.resume', () => host.go('resume'), 'primary', 'resume'),
      h(
        'div',
        { className: 'pause-tools' },
        btn('pause.settings', () => host.go('settings')),
        btn('pause.restart', () => confirmLoss('restart'), '', 'restart'),
      ),
      btn('pause.toTitle', () => confirmLoss('toTitle'), '', 'pause-menu'),
    );
  }

  // --- Result -------------------------------------------------------------------------------------
  const resultEl = section('result');
  function showResult(v: ResultView): void {
    root.dataset['winner'] = v.won === (v.role === 'human') ? 'human' : 'fly';
    const swap = btn('result.swap', () => host.go('swapRole'), '', 'swap');
    swap.append(' · ', t(v.role === 'human' ? 'role.fly' : 'role.human'));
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
    const stars = v.pranks.filter((p) => p.status === 'done').length;
    const found = v.album.filter((a) => a.times > 0).length;
    resultEl.replaceChildren(
      h('h2', { id: 'result-title', text: t(v.won ? 'result.won' : 'result.lost') }),
      h('p', { id: 'result-info', text: t(`result.${v.role}.${v.reason}`) }),
      h(
        'div',
        {
          id: 'result-stars',
          attrs: { role: 'img', 'aria-label': t('result.stars', { count: stars }) },
        },
        ...v.pranks.map((_, i) =>
          h('i', { className: i < stars ? 'lit' : '', attrs: { style: `--k:${i}` } }),
        ),
      ),
      h('strong', {
        id: 'result-score',
        text: String(v.score.total),
        attrs: { 'aria-label': t('result.total') },
      }),
      h('p', {
        id: 'result-best',
        text: v.newRecord ? t('result.newRecord') : t('result.best', { best: v.best }),
      }),
      h(
        'ul',
        { id: 'result-pranks' },
        ...v.pranks.map((p) =>
          h(
            'li',
            { attrs: { 'data-status': p.status === 'done' ? 'done' : 'missed' } },
            h('b', {
              text: p.status === 'done' ? '\u2605' : '\u2606',
              attrs: { 'aria-hidden': 'true' },
            }),
            h('span', { text: prankText(p.id, p.target) }),
            h('small', {
              text: p.isNew
                ? t('result.prank.new')
                : p.status === 'done'
                  ? t('hud.prank.done')
                  : p.target > 1
                    ? `${p.progress}/${p.target}`
                    : t('result.prank.missed'),
            }),
          ),
        ),
      ),
      h(
        'div',
        { className: 'result-actions' },
        btn('result.again', () => host.go('replay'), 'primary', 'again'),
        swap,
      ),
      h(
        'div',
        { className: 'result-tools' },
        btn('result.setup', () => host.go('toSetup')),
        btn('result.toTitle', () => host.go('toTitle'), '', 'to-menu'),
      ),
      disclosure(
        t('result.album', { count: found, total: v.album.length }),
        h(
          'div',
          { id: 'result-album' },
          ...(['fly', 'human'] as const).flatMap((owner) => [
            h('h3', { text: t(`role.${owner}`) }),
            h(
              'ul',
              {},
              ...v.album
                .filter((a) => a.role === owner)
                .map((a) =>
                  h(
                    'li',
                    { attrs: { 'data-status': a.times > 0 ? 'done' : 'missed' } },
                    h('b', { text: a.times > 0 ? '\u2605' : '\u2606' }),
                    h('span', { text: prankText(a.id, a.target) }),
                    h('small', {
                      text:
                        a.times > 0
                          ? t('result.album.times', { count: a.times })
                          : t('result.album.never'),
                    }),
                  ),
                ),
            ),
          ]),
        ),
      ),
      disclosure(
        t('result.details'),
        h(
          'div',
          { id: 'result-details' },
          h(
            'table',
            { className: 'score' },
            ...lines,
            h(
              'tr',
              { className: 'total' },
              h('th', { text: t('result.total') }),
              h('td', { text: String(v.score.total) }),
            ),
          ),
          h(
            'ul',
            { className: 'stats' },
            ...v.stats.map((s) => h('li', { text: `${tDynamic('stat.', s.id)}: ${s.value}` })),
          ),
          h('p', { id: 'result-seed', text: t('result.seed', { seed: v.seed }) }),
          btn('result.exportLog', () => host.exportLog()),
        ),
      ),
    );
    show('result');
  }

  // --- Error ----------------------------------------------------------------------------------------
  const errorEl = section('error');
  function showError(message: string, onRetry: () => void): void {
    errorEl.replaceChildren(
      h('h2', { text: t('error.title') }),
      h('p', { text: t('error.recovery') }),
      btn('error.retry', onRetry, 'primary', 'error-retry'),
      disclosure(
        t('error.details'),
        h(
          'div',
          { id: 'error-details' },
          h('p', { id: 'error-message', text: message }),
          btn('result.exportLog', () => host.exportLog()),
        ),
      ),
    );
    show('error');
  }

  function show(name: ScreenName | null): void {
    current = name;
    if (name === 'paused') buildPause();
    if (name === 'setup') buildSetup();
    if (name === 'settings') buildSettings();
    if (name === 'tutorial') buildTutorial(host.device(), host.save().lastMatch.role);
    for (const [n, el] of sections) el.style.display = n === name ? '' : 'none';
    root.style.display = name === null ? 'none' : '';
    document.body.dataset['screen'] = name ?? 'match';
    if (name) {
      const active = sections.get(name) as HTMLElement;
      active.scrollTop = 0;
      queueMicrotask(() => {
        // Two presses of Enter or A start a match with the saved choices.
        const start =
          name === 'setup' ? active.querySelector<HTMLButtonElement>('#btn-start') : null;
        const items = focusables(active);
        const selected = items.find((item) => item.getAttribute('aria-pressed') === 'true');
        (start ?? selected ?? items[0])?.focus({ preventScroll: true });
      });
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
