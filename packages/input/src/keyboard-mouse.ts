import type { StrikeButton } from './commands.ts';
import { chargePower } from './commands.ts';

/**
 * Pointer Lock mouse and keyboard tracker for the browser. It only records device state; the
 * pure functions in commands.ts turn that state into Commands, so they can be tested in Node.
 * No Ctrl shortcuts are used (Ctrl+W closes the tab).
 */
export class KeyboardMouse {
  readonly keys = new Set<string>();
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0025;
  /** Wheel movement since the last takeWheel() call, in pixels (positive = scroll down). */
  private wheel = 0;
  /** performance.now() of the last keyboard or mouse use; the app picks the device used last. */
  lastActivity = 0;
  private readonly down = [0, 0];
  private readonly seq = [0, 0];
  private readonly lastPower = [0, 0];
  private readonly listeners: [EventTarget, string, EventListener][] = [];
  private readonly target: HTMLElement;

  constructor(target: HTMLElement) {
    this.target = target;
    const on = <E extends Event>(t: EventTarget, type: string, fn: (e: E) => void): void => {
      const l = fn as EventListener;
      t.addEventListener(type, l);
      this.listeners.push([t, type, l]);
    };
    on<KeyboardEvent>(window, 'keydown', (e) => {
      this.keys.add(e.code);
      this.lastActivity = performance.now();
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    on<KeyboardEvent>(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => {
      this.keys.clear();
      this.down[0] = 0;
      this.down[1] = 0;
    });
    on<MouseEvent>(target, 'mousedown', (e) => {
      if (!this.locked) return;
      const i = e.button === 0 ? 0 : e.button === 2 ? 1 : -1;
      if (i >= 0 && this.down[i] === 0) this.down[i] = performance.now();
    });
    on<MouseEvent>(window, 'mouseup', (e) => {
      const i = e.button === 0 ? 0 : e.button === 2 ? 1 : -1;
      if (i < 0 || this.down[i] === 0) return;
      this.lastPower[i] = chargePower(performance.now() - (this.down[i] as number));
      this.seq[i] = (this.seq[i] as number) + 1;
      this.down[i] = 0;
    });
    on<MouseEvent>(document, 'mousemove', (e) => {
      if (!this.locked) return;
      this.lastActivity = performance.now();
      this.yaw += e.movementX * this.sensitivity;
      this.pitch -= e.movementY * this.sensitivity;
      const lim = 1.55;
      this.pitch = this.pitch > lim ? lim : this.pitch < -lim ? -lim : this.pitch;
    });
    on(target, 'contextmenu', (e) => e.preventDefault());
    on<WheelEvent>(target, 'wheel', (e) => {
      this.wheel += e.deltaY;
      this.lastActivity = performance.now();
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.target;
  }

  lock(): void {
    // Headless browsers and some embeds refuse Pointer Lock; the game still runs without it.
    if (!this.locked) this.target.requestPointerLock().catch(() => undefined);
  }

  /** Strike button state: 0 = left mouse (left hand), 1 = right mouse (right hand). */
  button(i: 0 | 1): StrikeButton {
    const d = this.down[i] as number;
    return {
      heldMs: d === 0 ? 0 : Math.max(1, performance.now() - d),
      seq: this.seq[i] as number,
      lastPower: this.lastPower[i] as number,
    };
  }

  /** Wheel movement since the last call, pixels. */
  takeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  /** True once per key press (consumes it). */
  pressed(code: string): boolean {
    if (!this.keys.has(code)) return false;
    this.keys.delete(code);
    return true;
  }

  dispose(): void {
    for (const [t, type, l] of this.listeners) t.removeEventListener(type, l);
  }
}
