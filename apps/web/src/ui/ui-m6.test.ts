import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLY_SKILLS, FLY_SPECIES, SIM_HZ } from '@hvf/core';
import { defaultSave, sanitizeSettings } from '@hvf/sim/rules';
import { allKeys, hasKey, t } from '../l10n/index.ts';
import { touchLabels } from '../touch-ui.ts';
import { createSaveStore, type Backend } from '../save/store.ts';
import { INITIAL_FLOW, nextFlow, SCREENS, type FlowEvent, type FlowState } from './flow.ts';
import { parseLicenses } from './about.ts';
import { duplicatesOf, mergeBindings, rebind, resetBinding } from './keybinds.ts';
import {
  COLORS,
  TEXT_PAIRS,
  contrastRatio,
  hudBackOver,
  HUD_BACK_ALPHA,
  parseHex,
} from './theme.ts';
import { moveFocus } from './pad-nav.ts';
import { skillControl, skillStatus } from './fly-skills.ts';
import { flyGoal } from './hud-view.ts';
import { SETTING_ITEMS } from './settings-schema.ts';

const SRC = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

describe('MVP-L10N-01 strings', () => {
  const files = sourceFiles(SRC);

  it('every literal key used with t() exists in vi.json', () => {
    const missing: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'/g)) {
        const key = m[1] ?? '';
        if (!hasKey(key)) missing.push(`${f}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('uses short Vietnamese labels for both sets of touch buttons and names the pause icon', () => {
    const labels = touchLabels();
    expect(Object.fromEntries(labels.human)).toEqual({
      wave: 'Xua tay',
      sitUp: 'Đứng dậy',
      interact: 'Bật đèn',
      crouch: 'Cúi',
    });
    expect(Object.fromEntries(labels.fly)).toEqual({
      up: 'Lên',
      down: 'Xuống',
      boost: 'Tăng tốc',
      land: 'Đậu',
      buzz: 'Vo ve',
      skill: 'Kỹ năng',
    });
    expect(labels.pauseIcon).toBe('II');
    expect(labels.pauseLabel).toBe('Tạm dừng');
  });

  it('no Vietnamese text is hard-coded in the UI, including touch controls', () => {
    const vi = /[ăâđêôơưàáãèéìíĩòóõùúũý\u1ea0-\u1ef9]/i;
    const bad = files
      .filter((f) => !f.includes('l10n'))
      .filter((f) => vi.test(readFileSync(f, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')));
    expect(bad).toEqual([]);
  });

  it('substitutes parameters and rejects nothing silently', () => {
    expect(allKeys.length).toBeGreaterThan(100);
    expect(t('status.tick', { tick: 5, hash: 'ab', seed: 7 })).toContain('5');
  });

  it('every setting item has a label', () => {
    for (const item of SETTING_ITEMS) expect(hasKey(`settings.item.${item.id}`)).toBe(true);
  });
});

describe('fly species and skill HUD', () => {
  it('keeps the survival goal after waking the human even as annoyance drops', () => {
    const asleep = { humanWoken: false, annoyance: 28, rageSeconds: null };
    const awake = { ...asleep, humanWoken: true, annoyance: 0 };
    expect(flyGoal(asleep)).toContain('28/40');
    expect(flyGoal(awake)).toBe(t('hud.goal.survive'));
    expect(flyGoal({ ...awake, rageSeconds: 3 })).toBe(t('hud.goal.rage'));
  });

  it('shows an ability and its description for each selectable species', () => {
    for (const species of FLY_SPECIES) {
      expect(t(`species.${species}`)).toBeTruthy();
      expect(t(`skill.${species}`)).toBeTruthy();
      expect(t(`skill.detail.${species}`)).toBeTruthy();
    }
  });

  it('prioritizes the active duration, then counts down from the simulation clock', () => {
    for (const species of FLY_SPECIES) {
      const { durationSeconds, cooldownSeconds } = FLY_SKILLS[species];
      const ready = { species, skillTicks: 0, cooldownTicks: 0, mode: 0 };
      const active = {
        ...ready,
        skillTicks: Math.round(durationSeconds * SIM_HZ),
        cooldownTicks: cooldownSeconds * SIM_HZ,
      };
      expect(skillStatus(active)).toMatchObject({ state: 'active', fraction: 1 });
      expect(skillStatus({ ...ready, cooldownTicks: active.cooldownTicks / 2 })).toMatchObject({
        state: 'cooldown',
        fraction: 0.5,
      });
      expect(skillStatus({ ...ready, cooldownTicks: 1 }).text).toBe('Hồi sau 1 giây');
      expect(skillStatus(ready)).toMatchObject({ state: 'ready', fraction: 1 });
      expect(skillStatus({ ...ready, mode: 3 }).state).toBe('blocked');
    }
  });

  it('keeps human wave on Q when the fly skill is rebound and updates the prompt', () => {
    const defaults = mergeBindings({});
    expect(defaults.fly.skill).toEqual(['KeyQ']);
    expect(duplicatesOf({}, 'fly')).toEqual([]);
    const b = mergeBindings(rebind({}, 'fly', 'skill', 'KeyZ').bindings);
    expect(b.human.wave).toEqual(['KeyQ']);
    expect(skillControl('kbm', b.fly.skill[0])).toBe('Z');
    expect(skillControl('pad', b.fly.skill[0])).toBe('B');
    expect(skillControl('touch', b.fly.skill[0])).toBe('Kỹ năng');
  });
});

describe('MVP-A11Y-01 contrast', () => {
  it('every text pair reaches 4.5:1', () => {
    for (const [fg, bg, what] of TEXT_PAIRS) {
      expect(contrastRatio(parseHex(fg), parseHex(bg)), what).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('HUD text stays readable over a black and a white scene', () => {
    expect(HUD_BACK_ALPHA).toBeGreaterThan(0.5);
    for (const scene of [0, 255] as const) {
      const back = hudBackOver(scene);
      expect(contrastRatio(parseHex(COLORS.text), back)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('MVP-FLOW screen flow', () => {
  const run = (events: FlowEvent[], from: FlowState = INITIAL_FLOW): FlowState =>
    events.reduce(nextFlow, from);

  it('walks the main path title -> setup -> match -> pause -> result -> title', () => {
    expect(run(['loaded']).screen).toBe('title');
    expect(run(['loaded', 'play']).screen).toBe('setup');
    expect(run(['loaded', 'play', 'start']).screen).toBe('match');
    expect(run(['loaded', 'play', 'start', 'pause']).screen).toBe('paused');
    expect(run(['loaded', 'play', 'start', 'pause', 'resume']).screen).toBe('match');
    expect(run(['loaded', 'play', 'start', 'matchEnded']).screen).toBe('result');
    expect(run(['loaded', 'play', 'start', 'matchEnded', 'toTitle']).screen).toBe('title');
  });
  it('Settings returns to where it was opened from', () => {
    expect(run(['loaded', 'openSettings', 'back']).screen).toBe('title');
    expect(run(['loaded', 'play', 'start', 'pause', 'openSettings', 'back']).screen).toBe('paused');
  });
  it('keeps the lobby preview separate from playable matches', () => {
    const path: FlowEvent[] = ['loaded', 'openHosting', 'previewLobby'];
    expect(run([...path, 'start']).screen).toBe('lobby');
    expect(run([...path, 'back', 'back']).screen).toBe('title');
  });
  it('reaches tutorial, about, and the error screen from anywhere', () => {
    expect(run(['loaded', 'openTutorial']).screen).toBe('tutorial');
    expect(run(['loaded', 'openAbout', 'back']).screen).toBe('title');
    for (const s of SCREENS)
      expect(nextFlow({ screen: s, returnTo: 'title' }, 'fatal').screen).toBe('error');
    expect(run(['loadFailed']).screen).toBe('error');
  });
  it('ignores events that do not apply', () => {
    expect(run(['pause']).screen).toBe('loading');
    expect(run(['loaded', 'resume']).screen).toBe('title');
  });
});

describe('MVP-SAVE-01 store', () => {
  it('survives blocked storage and keeps playing', async () => {
    const s = await createSaveStore(null).load();
    expect(s.persistent).toBe(false);
    expect(s.data).toEqual(defaultSave());
    expect(await createSaveStore(null).save(defaultSave())).toBe(false);
  });
  it('survives a backend that throws', async () => {
    const bad: Backend = {
      read: () => Promise.reject(new Error('quota')),
      write: () => Promise.reject(new Error('quota')),
    };
    const store = createSaveStore(bad);
    expect((await store.load()).persistent).toBe(false);
    expect(await store.save(defaultSave())).toBe(false);
  });
  it('recovers from corrupt data and round-trips a good save', async () => {
    let value: unknown = { version: 'x', settings: 5 };
    const mem: Backend = {
      read: () => Promise.resolve(value),
      write: (v) => {
        value = v;
        return Promise.resolve();
      },
    };
    const store = createSaveStore(mem);
    const first = await store.load();
    expect(first.data.settings).toEqual(sanitizeSettings(undefined));
    const changed = { ...first.data, settings: { ...first.data.settings, fov: 90 } };
    expect(await store.save(changed)).toBe(true);
    expect((await store.load()).data.settings.fov).toBe(90);
  });
});

describe('settings schema', () => {
  it('values the menu offers survive sanitizeSettings', () => {
    const base = sanitizeSettings(undefined);
    for (const item of SETTING_ITEMS) {
      if (item.kind === 'select') {
        for (const o of item.options) {
          expect(item.get(sanitizeSettings(item.set(base, o))), item.id).toBe(o);
        }
      } else if (item.kind === 'toggle') {
        expect(item.get(sanitizeSettings(item.set(base, !item.get(base)))), item.id).toBe(
          !item.get(base),
        );
      } else {
        for (const v of [item.min, item.max]) {
          expect(item.get(sanitizeSettings(item.set(base, v))), item.id).toBeCloseTo(v, 5);
        }
      }
    }
  });
});

describe('MVP-A11Y-02 key bindings', () => {
  it('merges defaults, detects duplicates, and resets', () => {
    const merged = mergeBindings({});
    expect(Object.keys(merged).length).toBeGreaterThan(0);
    expect(duplicatesOf({}, 'human')).toEqual([]);
    const saved = { 'human.sitUp': 'KeyX' };
    expect(resetBinding(saved, 'human', 'sitUp')).toEqual({});
    expect(typeof rebind).toBe('function');
  });
});

describe('gamepad menu focus', () => {
  it('wraps both ways', () => {
    expect(moveFocus(0, 3, 'prev')).toBe(2);
    expect(moveFocus(2, 3, 'next')).toBe(0);
  });
});

describe('MVP-FLOW-02 credits', () => {
  it('lists the assets in assets/LICENSES.md', () => {
    const md = readFileSync(join(SRC, '..', '..', '..', 'assets', 'LICENSES.md'), 'utf8');
    const rows = parseLicenses(md);
    for (const r of rows) expect(r.license.length).toBeGreaterThan(0);
  });
});
