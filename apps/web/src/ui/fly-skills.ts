import {
  CLONE_COUNT,
  FLY_SKILLS,
  FLY_SPECIES,
  SIM_HZ,
  type FlySpecies,
  type PoseFly,
} from '@hvf/core';
import { t } from '../l10n/index.ts';
import type { Device } from './controls-help.ts';
import { h } from './dom.ts';

/** Match the shapes and colours of the four in-world effects. */
const ICONS: Record<FlySpecies, string> = {
  housefly: 'M2 8h7M1 12h5M2 16h7M10 5l6 7-6 7M16 5l6 7-6 7',
  bluebottle: 'M12 2l8 4v6c0 5-5 8-8 10-3-2-8-5-8-10V6zM12 7l4 2v4l-4 3-4-3V9z',
  sandfly: 'M3 3l18 18M9 6c6-2 10 2 13 6l-3 4M15 18c-5 2-10-1-13-6l3-4M9 11a3 3 0 0 0 4 4',
  fruitfly: 'M12 2l5 3v6l-5 3-5-3V5zM5 10l-3 2v6l5 3 3-2M19 10l3 2v6l-5 3-3-2',
};

export function skillIcon(species: FlySpecies): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('skill-icon');
  path.setAttribute('d', ICONS[species]);
  svg.append(path);
  return svg;
}

export function skillControl(device: Device, code: string | undefined): string {
  if (device === 'touch') return t('action.fly.skill');
  if (device === 'pad') return t('help.fly.skill.pad');
  return code?.replace(/^(Key|Digit)/, '') ?? t('help.fly.skill.kbm');
}

export function skillPicker(initial: FlySpecies, pick: (v: FlySpecies) => void): HTMLElement {
  const choices = h('div', {
    className: 'species-list',
    attrs: { role: 'group', 'aria-labelledby': 'species-label' },
  });
  const skill = h('strong');
  const cooldown = h('span');
  const detail = h('p');
  const description = h(
    'div',
    { id: 'skill-description', attrs: { 'aria-live': 'polite' } },
    skill,
    cooldown,
    detail,
  );
  function select(species: FlySpecies): void {
    for (const button of choices.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset['v'] === species));
    }
    const spec = FLY_SKILLS[species];
    description.dataset['species'] = species;
    skill.textContent = t(`skill.${species}`);
    cooldown.textContent = t('skill.cooldown', { seconds: spec.cooldownSeconds });
    detail.textContent = t(`skill.detail.${species}`, {
      duration: spec.durationSeconds,
      count: CLONE_COUNT,
    });
  }
  for (const species of FLY_SPECIES) {
    choices.append(
      h(
        'button',
        {
          attrs: {
            type: 'button',
            'aria-label': t(`species.${species}`),
            'data-v': species,
            'data-species': species,
            title: t(`skill.${species}`),
          },
          on: {
            click: () => {
              pick(species);
              select(species);
            },
          },
        },
        skillIcon(species),
        t(`species.${species}`),
      ),
    );
  }
  select(initial);
  return h('div', { className: 'species' }, choices, description);
}

export function skillStatus(
  fly: Pick<PoseFly, 'species' | 'skillTicks' | 'cooldownTicks' | 'mode'>,
) {
  const { species, skillTicks, cooldownTicks } = fly;
  const spec = FLY_SKILLS[species];
  if (skillTicks > 0) {
    return {
      state: 'active',
      text: t('skill.active', {
        seconds: (Math.ceil((skillTicks * 10) / SIM_HZ) / 10).toFixed(1).replace('.', ','),
      }),
      fraction: Math.min(1, skillTicks / Math.round(spec.durationSeconds * SIM_HZ)),
    };
  }
  if (cooldownTicks > 0) {
    return {
      state: 'cooldown',
      text: t('skill.wait', { seconds: Math.ceil(cooldownTicks / SIM_HZ) }),
      fraction: 1 - cooldownTicks / (spec.cooldownSeconds * SIM_HZ),
    };
  }
  // FLY_MODES: stunned, dead and caught cannot start a new ability.
  if (fly.mode >= 3) return { state: 'blocked', text: t('skill.blocked'), fraction: 0 };
  return { state: 'ready', text: t('skill.ready'), fraction: 1 };
}

export function createSkillHud(root: HTMLElement) {
  const glyph = h('span');
  const name = h('strong');
  const state = h('span');
  const control = h('kbd');
  const fill = h('i');
  const box = h(
    'div',
    { id: 'fly-skill', className: 'hud-box' },
    glyph,
    h('div', { className: 'skill-status' }, name, state),
    control,
    fill,
  );
  box.hidden = true;
  root.append(box);
  return (fly: PoseFly | null, binding: string): void => {
    box.hidden = !fly;
    if (!fly) return;
    if (box.dataset['species'] !== fly.species) {
      box.dataset['species'] = fly.species;
      glyph.replaceChildren(skillIcon(fly.species));
      name.textContent = t(`skill.${fly.species}`);
    }
    const status = skillStatus(fly);
    if (control.textContent !== binding) control.textContent = binding;
    if (state.textContent !== status.text) state.textContent = status.text;
    box.dataset['state'] = status.state;
    fill.style.transform = `scaleX(${status.fraction})`;
  };
}
