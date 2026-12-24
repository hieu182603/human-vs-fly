import type { StrikeButton } from './commands.ts';
import { HandButtons } from './gestures.ts';

/**
 * Pointer Lock mouse and keyboard tracker for the browser. It only records device state; the
 * pure functions in commands.ts turn that state into Commands, so they can be tested in Node.
 * No Ctrl shortcuts are used (Ctrl+W closes the tab).
 */
export class KeyboardMouse {
  readonly keys = new Set<string>();
  /** Discrete actions can start and end between rendered frames. */
  onPress?: (code: string) => void;
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0025;
  /** Wheel movement since the last takeWheel() call, in pixels (positive = scroll down). */
  private wheel = 0;
  /** performance.now() of the last keyboard or mouse use; the app picks the device used last. */
  lastActivity = 0;
  /** Mouse buttons as strikes, claps and grabs (gestures.ts). */
  readonly hands = new HandButtons();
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
      // Let focused menu controls handle Tab, Space and arrow keys natively.
      if (e.target instanceof HTMLElement && e.target.closest('button, input, select, textarea'))
        return;
      if (!e.repeat && !this.keys.has(e.code)) this.onPress?.(e.code);
      this.keys.add(e.code);
      this.lastActivity = performance.now();
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    on<KeyboardEvent>(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => {
      this.keys.clear();
      this.hands.clear();
    });
    on<MouseEvent>(target, 'mousedown', (e) => {
      if (!this.locked) return;
      const i = e.button === 0 ? 0 : e.button === 2 ? 1 : -1;
      if (i < 0) return;
      const grab = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      this.hands.press(i as 0 | 1, performance.now(), grab);
    });
    on<MouseEvent>(window, 'mouseup', (e) => {
      const i = e.button === 0 ? 0 : e.button === 2 ? 1 : -1;
      if (i >= 0) this.hands.release(i as 0 | 1, performance.now());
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
    return this.hands.button(i, performance.now());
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
