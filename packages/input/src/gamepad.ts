import { CommandKind, FlyFlag, type FlyCommand, type HumanCommand, type Vec3 } from '@hvf/core';
import { humanCommandFrom, lookVector, type StrikeButton } from './commands.ts';

/**
 * MVP-CTRL-02 gamepad (W3C standard mapping, Xbox and PlayStation). The tracker only reads plain
 * numbers, so Node tests drive it with fake pads; the browser passes navigator.getGamepads().
 *
 * Layout from GDD 2.2. Human: right stick aims, LB/RB pull the aim near/far, LT/RT strike with
 * the trigger pressure as power, A sits up. Fly: left stick thrust, right stick look, RT up,
 * LT down, A boost, X land and take off, Y buzz. Both: right stick click switches the camera,
 * Start pauses. Clap (LT+RT), grab (X), wave (Y), walk and crouch for the human arrive in M2.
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
}

export class GamepadTracker {
  yaw = 0;
  pitch = 0;
  aimRange = AIM_RANGE_MAX;
  private prevPressed: boolean[] = [];
  private pressedNow: boolean[] = [];
  private readonly triggers: [TriggerState, TriggerState] = [
    { held: false, peak: 0, seq: 0, lastPower: 0 },
    { held: false, peak: 0, seq: 0, lastPower: 0 },
  ];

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
    [PAD.LT, PAD.RT].forEach((index, i) => {
      const t = this.triggers[i as 0 | 1];
      const v = button(pad, index).value;
      if (!t.held && v > TRIGGER_PRESS) {
        t.held = true;
        t.peak = v;
      } else if (t.held) {
        if (v > t.peak) t.peak = v;
        if (v < TRIGGER_RELEASE) {
          t.held = false;
          t.lastPower = Math.min(1, t.peak);
          t.seq = (t.seq + 1) & 0x7fff;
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
    return {
      heldMs: t.held ? 1 : 0,
      seq: t.seq,
      lastPower: t.lastPower,
      charge: t.held ? Math.min(1, t.peak) : 0,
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
  return humanCommandFrom({
    aim,
    left: tracker.strike(0),
    right: tracker.strike(1),
    sitUp: button(pad, PAD.A).pressed,
  });
}
