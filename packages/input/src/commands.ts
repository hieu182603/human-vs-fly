import {
  DEFAULT_FLY_KEYS,
  DEFAULT_HUMAN_KEYS,
  type FlyBindings,
  type HumanBindings,
} from './bindings.ts';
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
  /**
   * Charge while held, 0..1, when the device measures it directly (gamepad trigger pressure).
   * Left out for the mouse, where the charge comes from the hold time.
   */
  readonly charge?: number;
}

export interface HumanInput {
  /** Aim point in the human's body frame, metres. */
  readonly aim: Vec3;
  readonly left: StrikeButton;
  readonly right: StrikeButton;
  /** Sit up from lying, stand up from sitting (Space, gamepad A). */
  readonly sitUp?: boolean;
  /** Clap counter (both hand buttons together, MVP-HAND-03). */
  readonly clapSeq?: number;
  /** Grab held with the left or right hand (Shift + click, MVP-HAND-04). */
  readonly grabLeft?: boolean;
  readonly grabRight?: boolean;
  /** Wave held (Q, MVP-HAND-05). */
  readonly wave?: boolean;
  /** Crouch held, use a light switch (C, E, MVP-HAND-09). */
  readonly crouch?: boolean;
  readonly interact?: boolean;
  /** Walk input, x right and z forward, -1..1, and the facing to turn to (radians). */
  readonly move?: readonly [number, number];
  readonly yaw?: number;
}

/** MVP-CTRL-01: mouse buttons and aim to a human Command. */
export function humanCommandFrom(input: HumanInput): HumanCommand {
  let flags = 0;
  if (input.left.heldMs > 0) flags |= HumanFlag.StrikeLeft;
  if (input.right.heldMs > 0) flags |= HumanFlag.StrikeRight;
  if (input.sitUp) flags |= HumanFlag.Stand;
  if (input.grabLeft) flags |= HumanFlag.GrabLeft;
  if (input.grabRight) flags |= HumanFlag.GrabRight;
  if (input.wave) flags |= HumanFlag.Wave;
  if (input.crouch) flags |= HumanFlag.Crouch;
  if (input.interact) flags |= HumanFlag.Interact;
  const power = (b: StrikeButton): number =>
    b.heldMs > 0 ? (b.charge ?? chargePower(b.heldMs)) : b.lastPower;
  return {
    kind: CommandKind.Human,
    flags,
    leftTarget: input.aim,
    rightTarget: input.aim,
    leftPower: power(input.left),
    rightPower: power(input.right),
    leftStrikeSeq: input.left.seq & 0x7fff,
    rightStrikeSeq: input.right.seq & 0x7fff,
    clapSeq: (input.clapSeq ?? 0) & 0x7fff,
    ...(input.move ? { move: input.move } : {}),
    ...(input.yaw !== undefined ? { yaw: input.yaw } : {}),
  };
}

/** Use the shared camera angles after device sensitivity, independent of hand aim assist. */
export function withHumanGaze(
  command: HumanCommand,
  camera: { readonly yaw: number; readonly pitch: number },
): HumanCommand {
  return { ...command, yaw: camera.yaw, pitch: camera.pitch };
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
 * MVP-CTRL-01, fly role, with rebindable keys (defaults: WASD thrust, Space up, C down, Shift
 * boost, E land and take off, F buzz). Space also takes off when landed. Thrust is in the fly's
 * frame: x right, y up, z forward.
 */
export function flyCommandFrom(input: FlyInput, keys: FlyBindings = DEFAULT_FLY_KEYS): FlyCommand {
  const down = (action: keyof FlyBindings): boolean => keys[action].some((k) => input.keys.has(k));
  const axis = (pos: keyof FlyBindings, neg: keyof FlyBindings): number =>
    (down(pos) ? 1 : 0) - (down(neg) ? 1 : 0);
  let flags = 0;
  const boost = down('boost');
  if (boost) flags |= FlyFlag.Boost;
  if (down('buzz')) flags |= FlyFlag.Buzz;
  if (input.assistOff) flags |= FlyFlag.AssistOff;
  if (input.landed) {
    if (down('land') || down('up')) flags |= FlyFlag.TakeOff;
  } else if (down('land')) {
    flags |= FlyFlag.Land;
  }
  return {
    kind: CommandKind.Fly,
    flags,
    thrust: [axis('right', 'left'), axis('up', 'down'), axis('forward', 'back')],
    look: input.look,
    boost: boost ? 1 : 0,
  };
}

export interface HumanKeys {
  readonly sitUp: boolean;
  readonly crouch: boolean;
  readonly wave: boolean;
  readonly interact: boolean;
  /** WASD as a walk input, x right and z forward. */
  readonly move: readonly [number, number];
}

/** Human keys read each frame besides the mouse buttons (MVP-CTRL-01, MVP-HAND-09). */
export function humanKeysDown(
  keys: ReadonlySet<string>,
  bindings: HumanBindings = DEFAULT_HUMAN_KEYS,
): HumanKeys {
  const down = (a: keyof HumanBindings): boolean => bindings[a].some((k) => keys.has(k));
  return {
    sitUp: down('sitUp'),
    crouch: down('crouch'),
    wave: down('wave'),
    interact: down('light'),
    move: [
      (down('right') ? 1 : 0) - (down('left') ? 1 : 0),
      (down('forward') ? 1 : 0) - (down('back') ? 1 : 0),
    ],
  };
}
