import { CommandKind, FlyFlag, type FlyCommand, type HumanCommand, type Vec3 } from '@hvf/core';
import {
  flyCommandFrom,
  humanCommandFrom,
  lookVector,
  type StrikeButton,
  type HumanInput,
} from './commands.ts';
import { stick } from './gamepad.ts';
import { DEFAULT_FLY_KEYS } from './bindings.ts';

/**
 * MVP-CTRL-03 touch. Pure like the other adapters: the app feeds pointer numbers (id, x, y in
 * CSS pixels, time in ms) and reads state back, so Node tests drive it with fake fingers. A
 * touch frame ends in the same humanCommandFrom / flyCommand* functions as mouse and pad, so the
 * quantized Command is the same for the same state.
 *
 * Human: left half of the screen is the left hand, right half the right hand. A fast swipe is a
 * strike (swipe speed is the power), two fingers moving toward each other clap, a finger held
 * still grabs while it stays down. Slow drags turn the camera. Buttons: wave, stand up, light,
 * crouch, pause. Fly: virtual stick (left), drag to look (right), buttons up, down, boost, land,
 * buzz, skill.
 */

/** Swipe speed in screen heights (shorter side) per second. */
export const SWIPE_MIN_SPEED = 1.4;
export const SWIPE_FULL_SPEED = 5;
/** Speed is measured over this many ms before the finger lifts. */
export const SWIPE_WINDOW_MS = 90;
/** Slower than this fraction of SWIPE_MIN_SPEED, a move turns the camera; faster is a swipe. */
export const LOOK_SPEED_LIMIT = 0.6;
/** Camera turn, radians per screen height dragged. */
export const TOUCH_LOOK_GAIN = 3.2;
/** A finger that stays within this many screen heights for GRAB_HOLD_MS grabs. */
export const GRAB_SLOP = 0.025;
export const GRAB_HOLD_MS = 350;
/** Two fingers (one per half) that close by this many screen heights within CLAP_TRAVEL_MS clap. */
export const CLAP_CLOSE = 0.12;
export const CLAP_TRAVEL_MS = 350;
/** Smallest virtual button, CSS px (spec: not smaller than 44 x 44 pt). */
export const MIN_TOUCH_TARGET = 44;
/** Virtual stick radius in screen heights; the stick reads full tilt at this distance. */
export const STICK_RADIUS = 0.16;

export type HumanTouchButton = 'wave' | 'sitUp' | 'interact' | 'crouch';
export type FlyTouchButton = 'up' | 'down' | 'boost' | 'land' | 'buzz' | 'skill';

interface Finger {
  readonly id: number;
  readonly hand: 0 | 1;
  readonly startX: number;
  readonly startY: number;
  readonly startT: number;
  x: number;
  y: number;
  /** Recent samples [t, x, y] for the swipe speed. */
  samples: [number, number, number][];
  grab: boolean;
  /** Part of a clap, or moved too far to count as a still hold. */
  clap: boolean;
  moved: boolean;
}

/** Touch hands for the human: swipes, claps, grabs, camera drag and virtual buttons. */
export class TouchHands {
  yaw = 0;
  pitch = 0;
  clapSeq = 0;
  private width = 1;
  private height = 1;
  private readonly fingers = new Map<number, Finger>();
  private readonly seq: [number, number] = [0, 0];
  private readonly lastPower: [number, number] = [0, 0];
  private readonly buttons = new Set<HumanTouchButton>();
  private clapGap0 = -1;
  private clapSince = 0;

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  private get unit(): number {
    return Math.min(this.width, this.height);
  }

  down(id: number, x: number, y: number, now: number): void {
    if (this.fingers.has(id)) return;
    const hand: 0 | 1 = x < this.width / 2 ? 0 : 1;
    // One finger per hand; a second finger on the same half is ignored.
    for (const f of this.fingers.values()) if (f.hand === hand) return;
    this.fingers.set(id, {
      id,
      hand,
      startX: x,
      startY: y,
      startT: now,
      x,
      y,
      samples: [[now, x, y]],
      grab: false,
      clap: false,
      moved: false,
    });
    const other = this.fingers.get([...this.fingers.keys()].find((k) => k !== id) ?? -1);
    if (other) {
      const f = this.fingers.get(id) as Finger;
      this.clapGap0 = Math.abs(f.x - other.x);
      this.clapSince = now;
    }
  }

  move(id: number, x: number, y: number, now: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    const px = f.x;
    const py = f.y;
    const pt = f.samples[f.samples.length - 1]?.[0] ?? now;
    f.x = x;
    f.y = y;
    f.samples.push([now, x, y]);
    while (f.samples.length > 2 && now - (f.samples[0]?.[0] as number) > SWIPE_WINDOW_MS * 2)
      f.samples.shift();
    if (Math.hypot(x - f.startX, y - f.startY) > GRAB_SLOP * this.unit) f.moved = true;
    const dt = Math.max(1, now - pt);
    const speed = (Math.hypot(x - px, y - py) / this.unit / dt) * 1000;
    if (f.grab || f.clap) return;
    if (speed < SWIPE_MIN_SPEED * LOOK_SPEED_LIMIT) {
      this.yaw += ((x - px) / this.unit) * TOUCH_LOOK_GAIN;
      this.pitch -= ((y - py) / this.unit) * TOUCH_LOOK_GAIN;
      const lim = 1.55;
      this.pitch = this.pitch > lim ? lim : this.pitch < -lim ? -lim : this.pitch;
    }
    this.detectClap(now);
  }

  private detectClap(now: number): void {
    if (this.fingers.size !== 2 || this.clapGap0 < 0) return;
    const [a, b] = [...this.fingers.values()] as [Finger, Finger];
    if (a.clap || b.clap || a.grab || b.grab) return;
    if (now - this.clapSince > CLAP_TRAVEL_MS) return;
    const gap = Math.abs(a.x - b.x);
    if (this.clapGap0 - gap >= CLAP_CLOSE * this.unit) {
      a.clap = true;
      b.clap = true;
      this.clapSeq = (this.clapSeq + 1) & 0x7fff;
    }
  }

  up(id: number, now: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    this.clapGap0 = -1;
    if (f.clap || f.grab) return;
    const speed = this.releaseSpeed(f, now);
    if (speed >= SWIPE_MIN_SPEED) {
      this.lastPower[f.hand] = Math.min(1, speed / SWIPE_FULL_SPEED);
      this.seq[f.hand] = ((this.seq[f.hand] as number) + 1) & 0x7fff;
    }
  }

  /** Swipe speed, screen heights per second, over the last SWIPE_WINDOW_MS. */
  private releaseSpeed(f: Finger, now: number): number {
    const last = f.samples[f.samples.length - 1];
    if (!last || now - last[0] > SWIPE_WINDOW_MS) return 0;
    let first = last;
    for (const s of f.samples) {
      if (last[0] - s[0] <= SWIPE_WINDOW_MS) {
        first = s;
        break;
      }
    }
    const dt = last[0] - first[0];
    if (dt <= 0) return 0;
    return (Math.hypot(last[1] - first[1], last[2] - first[2]) / this.unit / dt) * 1000;
  }

  /** Call once per frame: a finger that has stayed still long enough starts a grab. */
  update(now: number): void {
    for (const f of this.fingers.values()) {
      if (!f.grab && !f.clap && !f.moved && now - f.startT >= GRAB_HOLD_MS) f.grab = true;
    }
  }

  /** All fingers up, nothing fires (window lost focus, touch cancelled). */
  clear(): void {
    this.fingers.clear();
    this.buttons.clear();
    this.clapGap0 = -1;
  }

  setButton(name: HumanTouchButton, on: boolean): void {
    if (on) this.buttons.add(name);
    else this.buttons.delete(name);
  }

  /** Hand 0 (left half) or 1 (right half) as a strike button; a swipe has no wind-up. */
  strike(i: 0 | 1): StrikeButton {
    return { heldMs: 0, seq: this.seq[i] as number, lastPower: this.lastPower[i] as number };
  }

  grabbing(i: 0 | 1): boolean {
    for (const f of this.fingers.values()) if (f.hand === i && f.grab) return true;
    return false;
  }

  /** Number of fingers down (for the app to know touch is in use). */
  get active(): number {
    return this.fingers.size;
  }

  look(): Vec3 {
    return lookVector(this.yaw, this.pitch);
  }

  /** The state as HumanInput; `aim` comes from the camera ray like for the other devices. */
  input(aim: Vec3, yaw: number = this.yaw): HumanInput {
    return {
      aim,
      left: this.strike(0),
      right: this.strike(1),
      sitUp: this.buttons.has('sitUp'),
      clapSeq: this.clapSeq,
      grabLeft: this.grabbing(0),
      grabRight: this.grabbing(1),
      wave: this.buttons.has('wave'),
      crouch: this.buttons.has('crouch'),
      interact: this.buttons.has('interact'),
      yaw,
    };
  }
}

/** MVP-CTRL-03, human role: the same Command a mouse would give for the same state. */
export function humanCommandFromTouch(touch: TouchHands, aim: Vec3, yaw?: number): HumanCommand {
  return humanCommandFrom(touch.input(aim, yaw));
}

/** Virtual stick: the finger offset from where it first touched, as -1..1 with a dead zone. */
export class VirtualStick {
  x = 0;
  y = 0;
  private id = -1;
  private ox = 0;
  private oy = 0;
  private unit = 1;

  setViewport(width: number, height: number): void {
    this.unit = Math.max(1, Math.min(width, height));
  }

  down(id: number, x: number, y: number): void {
    if (this.id !== -1) return;
    this.id = id;
    this.ox = x;
    this.oy = y;
    this.x = 0;
    this.y = 0;
  }

  move(id: number, x: number, y: number): void {
    if (id !== this.id) return;
    const r = STICK_RADIUS * this.unit;
    const [sx, sy] = stick((x - this.ox) / r, (y - this.oy) / r);
    this.x = sx;
    this.y = sy;
  }

  up(id: number): void {
    if (id !== this.id) return;
    this.id = -1;
    this.x = 0;
    this.y = 0;
  }

  /** Drops the finger without waiting for its pointerup (touch cancelled). */
  reset(): void {
    this.id = -1;
    this.x = 0;
    this.y = 0;
  }

  get held(): boolean {
    return this.id !== -1;
  }
}

/** Fly touch state: stick, look drag and buttons. Same Command as WASD plus mouse. */
export class TouchFly {
  yaw = 0;
  pitch = 0;
  /** Forward the press immediately, including taps shorter than a frame. */
  onSkill?: () => void;
  readonly stick = new VirtualStick();
  private readonly buttons = new Set<FlyTouchButton>();
  private lookId = -1;
  private lookX = 0;
  private lookY = 0;
  private unit = 1;

  setViewport(width: number, height: number): void {
    this.unit = Math.max(1, Math.min(width, height));
    this.stick.setViewport(width, height);
  }

  setButton(name: FlyTouchButton, on: boolean): void {
    if (name === 'skill' && on && !this.buttons.has(name)) this.onSkill?.();
    if (on) this.buttons.add(name);
    else this.buttons.delete(name);
  }

  lookDown(id: number, x: number, y: number): void {
    if (this.lookId !== -1) return;
    this.lookId = id;
    this.lookX = x;
    this.lookY = y;
  }

  lookMove(id: number, x: number, y: number): void {
    if (id !== this.lookId) return;
    this.yaw += ((x - this.lookX) / this.unit) * TOUCH_LOOK_GAIN;
    this.pitch -= ((y - this.lookY) / this.unit) * TOUCH_LOOK_GAIN;
    const lim = 1.55;
    this.pitch = this.pitch > lim ? lim : this.pitch < -lim ? -lim : this.pitch;
    this.lookX = x;
    this.lookY = y;
  }

  lookUp(id: number): void {
    if (id === this.lookId) this.lookId = -1;
  }

  clear(): void {
    this.buttons.clear();
    this.lookId = -1;
    this.stick.reset();
  }

  look(): Vec3 {
    return lookVector(this.yaw, this.pitch);
  }

  /** The held buttons as the key codes the keyboard path already understands. */
  private keys(): Set<string> {
    const k = new Set<string>();
    const add = (action: keyof typeof DEFAULT_FLY_KEYS): void => {
      const code = DEFAULT_FLY_KEYS[action][0];
      if (code) k.add(code);
    };
    if (this.buttons.has('up')) add('up');
    if (this.buttons.has('down')) add('down');
    if (this.buttons.has('boost')) add('boost');
    if (this.buttons.has('land')) add('land');
    if (this.buttons.has('buzz')) add('buzz');
    return k;
  }

  /**
   * Fly Command (MVP-CTRL-03). Buttons go through flyCommandFrom, so take-off, landing, boost
   * and buzz behave exactly as on the keyboard; only the stick adds analog thrust on x and z.
   */
  command(landed: boolean, assistOff: boolean, look: Vec3 = this.look()): FlyCommand {
    const base = flyCommandFrom({ keys: this.keys(), look, landed, assistOff });
    // Stick up is a negative screen y.
    const tx = this.stick.x;
    const tz = 0 - this.stick.y;
    return {
      kind: CommandKind.Fly,
      flags: base.flags,
      thrust: [tx, base.thrust[1], tz],
      look: base.look,
      boost: base.flags & FlyFlag.Boost ? 1 : 0,
    };
  }
}

/** Candidate for aim assist: a moving thing, in the same frame as the aim point. */
export interface AimTarget {
  readonly pos: Vec3;
  /** Speed, m/s. */
  readonly speed: number;
}

/** Aim assist never moves the aim more than this far toward a target, radians. */
export const ASSIST_MAX_TURN = 0.17;
/** The aim keeps at least this fraction of its angular miss; it never lands on the target. */
export const ASSIST_MIN_RESIDUAL = 0.4;
/** Only things moving faster than this (m/s) and within this cone (radians) pull the aim. */
export const ASSIST_MIN_SPEED = 0.05;
export const ASSIST_CONE = 0.5;

/**
 * MVP-CTRL-03 aim assist: turns the aim direction (seen from `origin`) toward the nearest moving
 * target inside a cone, by at most ASSIST_MAX_TURN and never by more than
 * (1 - ASSIST_MIN_RESIDUAL) of the miss, so the assist alone can never make a hit. The length of
 * the aim vector is kept.
 */
export function assistAim(origin: Vec3, aim: Vec3, targets: readonly AimTarget[]): Vec3 {
  const d: Vec3 = [aim[0] - origin[0], aim[1] - origin[1], aim[2] - origin[2]];
  const dl = Math.hypot(d[0], d[1], d[2]);
  if (dl < 1e-6) return aim;
  const u: Vec3 = [d[0] / dl, d[1] / dl, d[2] / dl];
  let best: { dir: Vec3; angle: number } | null = null;
  for (const t of targets) {
    if (!(t.speed > ASSIST_MIN_SPEED)) continue;
    const v: Vec3 = [t.pos[0] - origin[0], t.pos[1] - origin[1], t.pos[2] - origin[2]];
    const vl = Math.hypot(v[0], v[1], v[2]);
    if (vl < 1e-6) continue;
    const dir: Vec3 = [v[0] / vl, v[1] / vl, v[2] / vl];
    const cos = Math.min(1, Math.max(-1, u[0] * dir[0] + u[1] * dir[1] + u[2] * dir[2]));
    const angle = Math.acos(cos);
    if (angle > ASSIST_CONE || angle < 1e-6) continue;
    if (!best || angle < best.angle) best = { dir, angle };
  }
  if (!best) return aim;
  const turn = Math.min(ASSIST_MAX_TURN, best.angle * (1 - ASSIST_MIN_RESIDUAL));
  const k = turn / best.angle;
  // Slerp-like: rotate u toward dir by `turn` radians, in the plane of both.
  const s = Math.sin(best.angle);
  const a = Math.sin((1 - k) * best.angle) / s;
  const b = Math.sin(k * best.angle) / s;
  const r: Vec3 = [
    a * u[0] + b * best.dir[0],
    a * u[1] + b * best.dir[1],
    a * u[2] + b * best.dir[2],
  ];
  const rl = Math.hypot(r[0], r[1], r[2]) || 1;
  return [origin[0] + (r[0] / rl) * dl, origin[1] + (r[1] / rl) * dl, origin[2] + (r[2] / rl) * dl];
}
