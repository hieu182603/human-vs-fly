import { CLAP_WINDOW_MS } from './gestures.ts';
import { CommandKind, FlyFlag, type FlyCommand, type HumanCommand, type Vec3 } from '@hvf/core';
import { humanCommandFrom, lookVector, type StrikeButton } from './commands.ts';

/**
 * MVP-CTRL-02 gamepad (W3C standard mapping, Xbox and PlayStation). The tracker only reads plain
 * numbers, so Node tests drive it with fake pads; the browser passes navigator.getGamepads().
 *
 * Layout from GDD 2.2. Human: right stick aims, LB/RB pull the aim near/far, LT/RT strike with
 * the trigger pressure as power, both triggers together clap, X grabs with the right hand and
 * D-pad left with the left one, Y waves, left stick walks, A sits up and stands up, B crouches,
 * D-pad up uses a light switch. Fly: left stick thrust, right stick look, RT up, LT down, A boost,
 * X land and take off, Y buzz, B skill (on press). Both: right stick click switches the camera,
 * Start pauses.
 */
export const PAD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  Back: 8,
  Start: 9,
  LS: 10,
  RS: 11,
  Up: 12,
  Down: 13,
  Left: 14,
  Right: 15,
} as const;

export interface PadButton {
  readonly pressed: boolean;
  readonly value: number;
}

/** What the tracker needs from a Gamepad (a browser Gamepad object fits). */
export interface PadState {
  readonly axes: readonly number[];
  readonly buttons: readonly PadButton[];
}

export const STICK_DEADZONE = 0.15;
/** A trigger counts as pressed above this value and released below TRIGGER_RELEASE. */
export const TRIGGER_PRESS = 0.12;
export const TRIGGER_RELEASE = 0.06;
/** Right stick turn speed at full tilt, rad/s. */
export const PAD_LOOK_SPEED = 2.6;
/** Aim distance range for LB/RB, metres, and how fast they move it, m/s. */
export const AIM_RANGE_MIN = 0.3;
export const AIM_RANGE_MAX = 1.5;
export const AIM_RANGE_SPEED = 1;

/** Radial dead zone: small stick drift gives 0; the rest is rescaled to 0..1. */
export function stick(x: number, y: number, deadzone = STICK_DEADZONE): [number, number] {
  const len = Math.hypot(x, y);
  if (len <= deadzone) return [0, 0];
  const scaled = Math.min(1, (len - deadzone) / (1 - deadzone));
  return [(x / len) * scaled, (y / len) * scaled];
}

const button = (pad: PadState, i: number): PadButton =>
  pad.buttons[i] ?? { pressed: false, value: 0 };
const axis = (pad: PadState, i: number): number => pad.axes[i] ?? 0;

interface TriggerState {
  held: boolean;
  peak: number;
  seq: number;
  lastPower: number;
  /** Seconds since this trigger went down. */
  heldFor: number;
  /** Part of a clap: its release is not a strike. */
  clap: boolean;
}

export class GamepadTracker {
  yaw = 0;
  pitch = 0;
  aimRange = AIM_RANGE_MAX;
  private prevPressed: boolean[] = [];
  private pressedNow: boolean[] = [];
  private readonly triggers: [TriggerState, TriggerState] = [
    { held: false, peak: 0, seq: 0, lastPower: 0, heldFor: 0, clap: false },
    { held: false, peak: 0, seq: 0, lastPower: 0, heldFor: 0, clap: false },
  ];
  /** Counts claps (both triggers pulled together, MVP-HAND-03). */
  clapSeq = 0;

  /** Reads one frame of the pad. Call once per animation frame before the command functions. */
  update(pad: PadState, dtSeconds: number): void {
    this.prevPressed = this.pressedNow;
    this.pressedNow = pad.buttons.map((b) => b.pressed);
    const [rx, ry] = stick(axis(pad, 2), axis(pad, 3));
    this.yaw += rx * PAD_LOOK_SPEED * dtSeconds;
    this.pitch -= ry * PAD_LOOK_SPEED * dtSeconds;
    const lim = 1.55;
    this.pitch = this.pitch > lim ? lim : this.pitch < -lim ? -lim : this.pitch;
    const near = button(pad, PAD.LB).pressed ? 1 : 0;
    const far = button(pad, PAD.RB).pressed ? 1 : 0;
    this.aimRange += (far - near) * AIM_RANGE_SPEED * dtSeconds;
    this.aimRange =
      this.aimRange < AIM_RANGE_MIN
        ? AIM_RANGE_MIN
        : this.aimRange > AIM_RANGE_MAX
          ? AIM_RANGE_MAX
          : this.aimRange;
    // Triggers: the strike fires on release with the deepest pressure reached as its power.
    // Both triggers pulled within the clap window make a clap instead of two strikes.
    [PAD.LT, PAD.RT].forEach((index, i) => {
      const t = this.triggers[i as 0 | 1];
      const o = this.triggers[(1 - i) as 0 | 1];
      const v = button(pad, index).value;
      if (!t.held && v > TRIGGER_PRESS) {
        t.held = true;
        t.peak = v;
        t.heldFor = 0;
        t.clap = false;
        if (o.held && !o.clap && o.heldFor * 1000 <= CLAP_WINDOW_MS) {
          t.clap = true;
          o.clap = true;
          this.clapSeq = (this.clapSeq + 1) & 0x7fff;
        }
      } else if (t.held) {
        t.heldFor += dtSeconds;
        if (v > t.peak) t.peak = v;
        if (v < TRIGGER_RELEASE) {
          t.held = false;
          if (!t.clap) {
            t.lastPower = Math.min(1, t.peak);
            t.seq = (t.seq + 1) & 0x7fff;
          }
          t.clap = false;
          t.peak = 0;
        }
      }
    });
  }

  /** True on the frame a button goes down. */
  justPressed(index: number): boolean {
    return (this.pressedNow[index] ?? false) && !(this.prevPressed[index] ?? false);
  }

  /** Left (0, LT) or right (1, RT) trigger as a strike button. */
  strike(i: 0 | 1): StrikeButton {
    const t = this.triggers[i];
    const charging = t.held && !t.clap;
    return {
      heldMs: charging ? 1 : 0,
      seq: t.seq,
      lastPower: t.lastPower,
      charge: charging ? Math.min(1, t.peak) : 0,
    };
  }

  look(): Vec3 {
    return lookVector(this.yaw, this.pitch);
  }
}

/** Fly Command from the pad (MVP-CTRL-02). */
export function flyCommandFromPad(
  pad: PadState,
  look: Vec3,
  landed: boolean,
  assistOff: boolean,
): FlyCommand {
  const [lx, ly] = stick(axis(pad, 0), axis(pad, 1));
  const upDown = button(pad, PAD.RT).value - button(pad, PAD.LT).value;
  let flags = 0;
  const boost = button(pad, PAD.A).pressed;
  if (boost) flags |= FlyFlag.Boost;
  if (button(pad, PAD.Y).pressed) flags |= FlyFlag.Buzz;
  if (assistOff) flags |= FlyFlag.AssistOff;
  if (button(pad, PAD.X).pressed) flags |= landed ? FlyFlag.TakeOff : FlyFlag.Land;
  return {
    kind: CommandKind.Fly,
    flags,
    // Stick up is a negative axis value in the standard mapping.
    thrust: [lx, Math.abs(upDown) < 0.05 ? 0 : upDown, -ly],
    look,
    boost: boost ? 1 : 0,
  };
}

/** Human Command from the pad (MVP-CTRL-02); `aim` comes from the camera ray at tracker.aimRange. */
export function humanCommandFromPad(
  pad: PadState,
  tracker: GamepadTracker,
  aim: Vec3,
): HumanCommand {
  const [lx, ly] = stick(axis(pad, 0), axis(pad, 1));
  return humanCommandFrom({
    aim,
    left: tracker.strike(0),
    right: tracker.strike(1),
    sitUp: button(pad, PAD.A).pressed,
    clapSeq: tracker.clapSeq,
    grabRight: button(pad, PAD.X).pressed,
    grabLeft: button(pad, PAD.Left).pressed,
    wave: button(pad, PAD.Y).pressed,
    crouch: button(pad, PAD.B).pressed,
    interact: button(pad, PAD.Up).pressed,
    // Stick up is a negative axis value in the standard mapping.
    move: [lx, -ly],
    yaw: tracker.yaw,
  });
}
