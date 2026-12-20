import {
  CommandKind,
  FlyFlag,
  HumanFlag,
  type FlyCommand,
  type HumanCommand,
  type Vec3,
} from '@hvf/core';

/** Longest useful hold of a strike button, ms (MVP-HAND-02: up to 0.6 s of wind-up). */
export const MAX_CHARGE_MS = 600;

/** Strike power 0..1 from how long the button was held. */
export function chargePower(heldMs: number): number {
  if (!(heldMs > 0)) return 0;
  return heldMs >= MAX_CHARGE_MS ? 1 : heldMs / MAX_CHARGE_MS;
}

/** Unit view direction from yaw (0 = -Z, positive turns toward +X) and pitch (positive = up). */
export function lookVector(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}

/** State of one strike button. */
export interface StrikeButton {
  /** ms the button has been held, 0 when up. */
  readonly heldMs: number;
  /** Increments every time the button is released (one strike each). */
  readonly seq: number;
  /** Power of the most recent release. */
  readonly lastPower: number;
}

export interface HumanInput {
  /** Aim point in the human's body frame, metres. */
  readonly aim: Vec3;
  readonly left: StrikeButton;
  readonly right: StrikeButton;
}

/** MVP-CTRL-01: mouse buttons and aim to a human Command. */
export function humanCommandFrom(input: HumanInput): HumanCommand {
  let flags = 0;
  if (input.left.heldMs > 0) flags |= HumanFlag.StrikeLeft;
  if (input.right.heldMs > 0) flags |= HumanFlag.StrikeRight;
  const power = (b: StrikeButton): number => (b.heldMs > 0 ? chargePower(b.heldMs) : b.lastPower);
  return {
    kind: CommandKind.Human,
    flags,
    leftTarget: input.aim,
    rightTarget: input.aim,
    leftPower: power(input.left),
    rightPower: power(input.right),
    leftStrikeSeq: input.left.seq & 0x7fff,
    rightStrikeSeq: input.right.seq & 0x7fff,
  };
}

export interface FlyInput {
  /** Pressed KeyboardEvent.code values. */
  readonly keys: ReadonlySet<string>;
  readonly look: Vec3;
  /** The fly is sitting on a surface (from the last snapshot). */
  readonly landed: boolean;
  /** Flight assist turned off by the player. */
  readonly assistOff: boolean;
}

/**
 * MVP-CTRL-01, fly role: WASD thrust, Space up, C down, Shift boost, F buzz; E or Space takes off
 * when landed. Thrust is in the fly's frame: x right, y up, z forward.
 */
export function flyCommandFrom(input: FlyInput): FlyCommand {
  const k = input.keys;
  const axis = (pos: string, neg: string): number => (k.has(pos) ? 1 : 0) - (k.has(neg) ? 1 : 0);
  let flags = 0;
  const boost = k.has('ShiftLeft') || k.has('ShiftRight');
  if (boost) flags |= FlyFlag.Boost;
  if (k.has('KeyF')) flags |= FlyFlag.Buzz;
  if (input.assistOff) flags |= FlyFlag.AssistOff;
  if (input.landed && (k.has('KeyE') || k.has('Space'))) flags |= FlyFlag.TakeOff;
  return {
    kind: CommandKind.Fly,
    flags,
    thrust: [axis('KeyD', 'KeyA'), axis('Space', 'KeyC'), axis('KeyW', 'KeyS')],
    look: input.look,
    boost: boost ? 1 : 0,
  };
}
