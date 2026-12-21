import type { PoseFly, V3, Vec3 } from '@hvf/core';
import { MIN_TOUCH_TARGET, TouchFly, TouchHands } from '@hvf/input';
import type { FlyTouchButton, HumanTouchButton } from '@hvf/input';
import { t } from './l10n/index.ts';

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

/**
 * Lays `count` square buttons in a grid inside the viewport. `anchor` is the bottom centre or
 * the bottom right corner; a button is never smaller than MIN_TOUCH_TARGET.
 */
export function layoutButtons(
  count: number,
  width: number,
  height: number,
  anchor: 'center' | 'right',
  cols = count,
): ButtonRect[] {
  const gap = 10;
  const margin = 14;
  const rows = Math.ceil(count / cols);
  // Shrink to fit a small screen, but never below the minimum target.
  const fitW = (width - 2 * margin - (cols - 1) * gap) / cols;
  const fitH = (height * 0.55 - (rows - 1) * gap) / rows;
  const size = Math.max(MIN_TOUCH_TARGET, Math.min(64, Math.floor(Math.min(fitW, fitH))));
  const gridW = cols * size + (cols - 1) * gap;
  const left = anchor === 'center' ? (width - gridW) / 2 : width - margin - gridW;
  const out: ButtonRect[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    // Bottom row first, so the first buttons are nearest the thumb.
    out.push({
      x: Math.round(left + c * (size + gap)),
      y: Math.round(height - margin - size - r * (size + gap)),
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
      ['wave', t('action.human.wave')],
      ['sitUp', t('touch.human.sitUp')],
      ['interact', t('touch.human.interact')],
      ['crouch', t('action.human.crouch')],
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

const CSS = `
#touch{position:fixed;inset:0;touch-action:none;user-select:none;-webkit-user-select:none;display:none;z-index:5}
#touch button{position:absolute;margin:0;padding:0;border:2px solid #ffffffaa;border-radius:12px;background:#1b1e25cc;color:#fff;font:600 12px/1.1 system-ui,sans-serif;touch-action:none}
#touch button[data-on="true"]{background:#e9b949;color:#111}
#touch .stick{position:absolute;width:120px;height:120px;margin:-60px 0 0 -60px;border:2px solid #ffffff66;border-radius:50%;pointer-events:none}
#touch .stick i{position:absolute;left:50%;top:50%;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;background:#ffffff66}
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
      human.clear();
      fly.clear();
      build();
    },
    onPause: () => undefined,
    dispose() {
      root.remove();
      style.remove();
    },
  };

  const viewport = (): void => {
    human.setViewport(innerWidth, innerHeight);
    fly.setViewport(innerWidth, innerHeight);
  };
  viewport();
  addEventListener('resize', () => {
    viewport();
    build();
  });

  const stickBase = document.createElement('div');
  stickBase.className = 'stick';
  stickBase.innerHTML = '<i></i>';
  stickBase.style.display = 'none';
  const knob = stickBase.firstElementChild as HTMLElement;

  function makeButton(label: string, r: ButtonRect, on: (down: boolean) => void): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.left = `${r.x}px`;
    b.style.top = `${r.y}px`;
    b.style.width = b.style.height = `${r.size}px`;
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
    root.replaceChildren();
    root.style.display = role ? 'block' : 'none';
    if (!role) return;
    const w = innerWidth;
    const h = innerHeight;
    const labels = touchLabels();
    if (role === 'human') {
      layoutButtons(labels.human.length, w, h, 'center').forEach((r, i) => {
        const [name, label] = labels.human[i] as [HumanTouchButton, string];
        root.append(makeButton(label, r, (d) => human.setButton(name, d)));
      });
    } else {
      layoutButtons(labels.fly.length, w, h, 'right', 3).forEach((r, i) => {
        const [name, label] = labels.fly[i] as [FlyTouchButton, string];
        const button = makeButton(label, r, (d) => fly.setButton(name, d));
        button.dataset['action'] = name;
        root.append(button);
      });
      root.append(stickBase);
    }
    const pause = makeButton(labels.pauseIcon, { x: w - 14 - 48, y: 14, size: 48 }, (d) => {
      if (d) ui.onPause();
    });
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
