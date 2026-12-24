import { SIM_HZ, type PoseFly, type V3, type Vec3 } from '@hvf/core';
import { MIN_TOUCH_TARGET, TouchFly, TouchHands } from '@hvf/input';
import type { FlyTouchButton, HumanTouchButton } from '@hvf/input';
import { t } from './l10n/index.ts';
import { skillIcon, skillStatus } from './ui/fly-skills.ts';

/** Touch assistance should follow moving decoys and never reveal a cloaked fly. */
export function visibleFlyTargets(
  fly: Pick<PoseFly, 'species' | 'skillTicks' | 'clones'> | null,
  position: V3,
): readonly Vec3[] {
  if (!fly || (fly.species === 'sandfly' && fly.skillTicks > 0)) return [];
  return [[position.x, position.y, position.z], ...fly.clones];
}

/** MVP-CTRL-03 virtual buttons: placement is pure so a test can check the 44 pt rule. */
export interface ButtonRect {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

const MARGIN = 12;
const GAP = 8;

/** Split the human controls between both thumbs. Leave the fly's left half free for the stick. */
export function layoutButtons(
  count: number,
  width: number,
  height: number,
  anchor: 'split' | 'right',
  cols = count,
): ButtonRect[] {
  const fitW = Math.floor((width - 2 * MARGIN - (cols - 1) * GAP) / cols);
  const size = Math.max(MIN_TOUCH_TARGET, Math.min(62, fitW, 16 + Math.floor(height / 10)));
  const step = size + GAP;
  const out: ButtonRect[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    // Bottom row first, so the first buttons are nearest the thumb.
    out.push({
      x:
        anchor === 'split' && c < cols / 2
          ? MARGIN + c * step
          : width - MARGIN - size - (cols - 1 - c) * step,
      y: height - MARGIN - size - r * step,
      size,
    });
  }
  return out;
}

/** Short touch labels fit the buttons. The pause symbol also has a spoken name. */
export function touchLabels(): {
  human: readonly [HumanTouchButton, string][];
  fly: readonly [FlyTouchButton, string][];
  pauseIcon: string;
  pauseLabel: string;
} {
  return {
    human: [
      ['sitUp', t('touch.human.sitUp')],
      ['crouch', t('action.human.crouch')],
      ['interact', t('touch.human.interact')],
      ['wave', t('action.human.wave')],
    ],
    fly: [
      ['up', t('action.fly.up')],
      ['down', t('action.fly.down')],
      ['boost', t('action.fly.boost')],
      ['land', t('touch.fly.land')],
      ['buzz', t('action.fly.buzz')],
      ['skill', t('action.fly.skill')],
    ],
    pauseIcon: t('touch.pauseIcon'),
    pauseLabel: t('pause.title'),
  };
}

/** The short label fits a single button. The full status remains available to screen readers. */
export function touchSkillStatus(
  pose: Pick<PoseFly, 'species' | 'mode' | 'skillTicks' | 'cooldownTicks'>,
) {
  const { state, text } = skillStatus(pose);
  let label = t(`touch.skill.${pose.species}`);
  if (state === 'active') {
    const seconds = (Math.ceil((pose.skillTicks * 10) / SIM_HZ) / 10).toFixed(1).replace('.', ',');
    label = t('touch.skill.seconds', { seconds });
  } else if (state === 'cooldown') {
    label = t('touch.skill.seconds', { seconds: Math.ceil(pose.cooldownTicks / SIM_HZ) });
  } else if (state === 'blocked') {
    label = t('touch.skill.blocked');
  }
  return { state, text, label };
}

const CSS = `
#touch{position:fixed;inset:0;touch-action:none;user-select:none;-webkit-user-select:none;display:none;z-index:5}
#touch button {
  --dx: calc(0px - env(safe-area-inset-right, 0px));
  --dy: calc(0px - env(safe-area-inset-bottom, 0px));
  position:absolute; translate:var(--dx) var(--dy);
  display:grid; place-items:center; align-content:center;
  width:var(--size); height:var(--size); margin:0; padding:0;
  border:1.5px solid #9fbde7; border-radius:26%;
  color:#fff6df; background:linear-gradient(#193b70eb,#071c41e6);
  box-shadow:inset 0 2px #a4cbff40,0 2px 5px #020a2099;
  font:700 clamp(12px,.8rem,calc(var(--size) / 3.65))/1.1 'Segoe UI',system-ui,sans-serif;
  font-variant-numeric:tabular-nums; touch-action:none;
}
#touch button.left {--dx:env(safe-area-inset-left,0px)}
#touch button.pause {
  --dy:env(safe-area-inset-top,0px);
  border-radius:50%; font-size:20px; font-weight:900;
}
#touch button .skill-icon {width:calc(var(--size) * .42);height:auto;pointer-events:none}
#touch button[data-state='ready'] {border-color:var(--skill);color:var(--skill)}
#touch button[data-state='active'] {background:#114263;border-color:#fff;box-shadow:0 0 8px var(--skill)}
#touch button[data-state='cooldown'] {border-style:dashed}
#touch button[data-state='cooldown'] .skill-icon, #touch button[data-state='blocked'] .skill-icon {opacity:.55}
#touch button[data-on='true'] {background:#ffcf4a;color:#071a40;border-color:#fff2b4;box-shadow:inset 0 2px 4px #a3541666}
#touch button[data-on='true'] .skill-icon {stroke:currentColor}
#touch .stick {position:absolute;width:104px;height:104px;margin:-54px 0 0 -54px;border:2px solid #adcfff99;background:#071a4055;border-radius:50%;pointer-events:none}
#touch .stick i {position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:#fff2cabb}
`;

export interface TouchUi {
  readonly human: TouchHands;
  readonly fly: TouchFly;
  /** The page has a touch-first pointer, or a finger touched it. */
  enabled(): boolean;
  /** performance.now() of the last touch. */
  lastActivity(): number;
  /** Shows the controls for a role while a match is on screen, or hides them with null. */
  setRole(role: 'human' | 'fly' | null): void;
  /** Show the skill and its current simulation timer on the actual tap target. */
  setSkill(fly: PoseFly | null): void;
  /** Called when the pause button is pressed. */
  onPause: () => void;
  dispose(): void;
}

/** Builds the touch overlay: hand and look surface, virtual stick and buttons, pause button. */
export function createTouchUi(): TouchUi {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.id = 'touch';
  document.body.append(root);

  const human = new TouchHands();
  const fly = new TouchFly();
  let skillButton: HTMLButtonElement | null = null;
  const skillLabel = document.createElement('span');
  let role: 'human' | 'fly' | null = null;
  let activity = 0;
  let touched = false;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const ui: TouchUi = {
    human,
    fly,
    enabled: () => coarse || touched,
    lastActivity: () => activity,
    setRole(r) {
      if (r === role) return;
      role = r;
      build();
    },
    setSkill(pose) {
      if (!skillButton) return;
      if (!pose) {
        if (skillButton.dataset['species']) {
          skillButton.textContent = t('action.fly.skill');
          delete skillButton.dataset['species'];
          delete skillButton.dataset['state'];
          skillButton.removeAttribute('aria-description');
        }
        return;
      }
      if (skillButton.dataset['species'] !== pose.species) {
        skillButton.dataset['species'] = pose.species;
        skillButton.replaceChildren(skillIcon(pose.species), skillLabel);
      }
      const status = touchSkillStatus(pose);
      if (skillButton.dataset['state'] !== status.state)
        skillButton.dataset['state'] = status.state;
      if (skillLabel.textContent !== status.label) skillLabel.textContent = status.label;
      if (skillButton.getAttribute('aria-description') !== status.text) {
        skillButton.setAttribute('aria-description', status.text);
      }
    },
    onPause: () => undefined,
    dispose() {
      removeEventListener('resize', resize);
      root.remove();
      style.remove();
    },
  };

  const viewport = (): void => {
    human.setViewport(innerWidth, innerHeight);
    fly.setViewport(innerWidth, innerHeight);
  };
  viewport();
  function resize(): void {
    viewport();
    build();
  }
  addEventListener('resize', resize);

  const stickBase = document.createElement('div');
  stickBase.className = 'stick';
  stickBase.innerHTML = '<i></i>';
  stickBase.style.display = 'none';
  const knob = stickBase.firstElementChild as HTMLElement;

  function makeButton(
    label: string,
    r: ButtonRect,
    on: (down: boolean) => void,
  ): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-label', label);
    if (r.x < innerWidth / 2) b.classList.add('left');
    b.style.left = `${r.x}px`;
    b.style.top = `${r.y}px`;
    b.style.setProperty('--size', `${r.size}px`);
    const set = (down: boolean): void => {
      b.dataset['on'] = String(down);
      on(down);
    };
    b.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      activity = performance.now();
      touched = true;
      set(true);
    });
    const up = (e: PointerEvent): void => {
      e.stopPropagation();
      set(false);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    return b;
  }

  function build(): void {
    // Replacing a held button on resize can otherwise leave its input latched.
    human.clear();
    fly.clear();
    stickOrigin = null;
    skillButton = null;
    stickBase.style.display = 'none';
    root.replaceChildren();
    root.style.display = role ? 'block' : 'none';
    if (!role) return;
    const w = innerWidth;
    const h = innerHeight;
    const labels = touchLabels();
    if (role === 'human') {
      layoutButtons(labels.human.length, w, h, 'split').forEach((r, i) => {
        const [name, label] = labels.human[i] as [HumanTouchButton, string];
        root.append(makeButton(label, r, (d) => human.setButton(name, d)));
      });
    } else {
      layoutButtons(labels.fly.length, w, h, 'right', 3).forEach((r, i) => {
        const [name, label] = labels.fly[i] as [FlyTouchButton, string];
        const button = makeButton(label, r, (d) => fly.setButton(name, d));
        button.dataset['action'] = name;
        if (name === 'skill') skillButton = button;
        root.append(button);
      });
      root.append(stickBase);
    }
    const pause = makeButton(labels.pauseIcon, { x: w - MARGIN - 48, y: MARGIN, size: 48 }, (d) => {
      if (d) ui.onPause();
    });
    pause.classList.add('pause');
    pause.setAttribute('aria-label', labels.pauseLabel);
    root.append(pause);
  }

  // One surface for the hands (human) or the stick and look drag (fly).
  const surface = (e: PointerEvent): boolean =>
    e.pointerType === 'touch' || e.pointerType === 'pen';
  let stickOrigin: [number, number] | null = null;
  root.addEventListener('pointerdown', (e) => {
    if (!role || !surface(e)) return;
    e.preventDefault();
    activity = performance.now();
    touched = true;
    if (role === 'human') human.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    else if (e.clientX < innerWidth / 2) {
      fly.stick.down(e.pointerId, e.clientX, e.clientY);
      stickOrigin = [e.clientX, e.clientY];
      stickBase.style.display = '';
      stickBase.style.left = `${e.clientX}px`;
      stickBase.style.top = `${e.clientY}px`;
      knob.style.transform = '';
    } else fly.lookDown(e.pointerId, e.clientX, e.clientY);
  });
  root.addEventListener('pointermove', (e) => {
    if (!role || !surface(e)) return;
    activity = performance.now();
    if (role === 'human') human.move(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    else {
      fly.stick.move(e.pointerId, e.clientX, e.clientY);
      fly.lookMove(e.pointerId, e.clientX, e.clientY);
      if (stickOrigin && fly.stick.held)
        knob.style.transform = `translate(${fly.stick.x * 36}px,${fly.stick.y * 36}px)`;
    }
  });
  const end = (e: PointerEvent): void => {
    if (!role || !surface(e)) return;
    if (role === 'human') {
      if (e.type === 'pointercancel') human.clear();
      else human.up(e.pointerId, e.timeStamp);
    } else {
      fly.stick.up(e.pointerId);
      fly.lookUp(e.pointerId);
      if (!fly.stick.held) {
        stickOrigin = null;
        stickBase.style.display = 'none';
      }
    }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  return ui;
}
