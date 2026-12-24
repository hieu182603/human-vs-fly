/**
 * Command: the single entry point for every controller. Keyboard, gamepad, touch, AI, replay and
 * network all produce the same fixed-size Command, so an agent cannot tell who drives it and the
 * AI can never do what a player cannot. See docs/adr/0003-command-input-abstraction.md.
 *
 * Layout: 16 x Int16 = 32 bytes. Values are quantized so replay and network see exactly the same
 * numbers as the live game.
 */
export const COMMAND_SLOTS = 16;
export const COMMAND_BYTES = COMMAND_SLOTS * 2;

export const CommandKind = { None: 0, Human: 1, Fly: 2 } as const;
export type CommandKind = (typeof CommandKind)[keyof typeof CommandKind];

/** Bit flags for human commands. */
export const HumanFlag = {
  /** Held while the strike button is down (charging); the strike itself starts on a new strike counter. */
  StrikeLeft: 1 << 0,
  StrikeRight: 1 << 1,
  Clap: 1 << 2,
  GrabLeft: 1 << 3,
  GrabRight: 1 << 4,
  Wave: 1 << 5,
  /** Held: crouch while standing (C). */
  Crouch: 1 << 6,
  /** Held: sit up from lying, stand up from sitting (Space). */
  Stand: 1 << 7,
  /** Held: use a light switch within reach (E). */
  Interact: 1 << 8,
  /** Roll onto one side while lying down. */
  TurnOver: 1 << 9,
  /** End-of-match return to bed. Accepted only on an exhausted forfeit. */
  Cover: 1 << 10,
} as const;

/** Bit flags for fly commands. */
export const FlyFlag = {
  Land: 1 << 0,
  TakeOff: 1 << 1,
  Boost: 1 << 2,
  Buzz: 1 << 3,
  /** Flight assist (auto-hover when there is no input) is on unless this flag is set. */
  AssistOff: 1 << 4,
} as const;

export type Vec3 = readonly [number, number, number];

export interface HumanCommand {
  readonly kind: typeof CommandKind.Human;
  readonly flags: number;
  /** Hand targets in metres, in the human's body frame, range +-32.767 m, 1 mm precision. */
  readonly leftTarget: Vec3;
  readonly rightTarget: Vec3;
  /** Swing power 0..1 of the next strike (from the hold time, MVP-HAND-02). */
  readonly leftPower: number;
  readonly rightPower: number;
  /**
   * Strike counters, 0..32767, wrapping. A strike starts when the counter changes, so a quick
   * click is never lost between two sim ticks and replay sees exactly the same strikes.
   */
  readonly leftStrikeSeq: number;
  readonly rightStrikeSeq: number;
  /** Clap counter: a clap starts when it changes (MVP-HAND-03). Left out: 0. */
  readonly clapSeq?: number;
  /** Walk input in the body frame, -1..1: x right, z forward (MVP-HAND-09). Left out: still. */
  readonly move?: readonly [number, number];
  /** Facing the body turns to while standing, radians (0 = -Z, positive toward +X). */
  readonly yaw?: number;
  /** Gaze pitch (the player's camera, the AI's eyes), radians above horizontal. Left out: level. */
  readonly pitch?: number;
}

export interface FlyCommand {
  readonly kind: typeof CommandKind.Fly;
  readonly flags: number;
  /** Desired thrust direction and size, each axis -1..1. */
  readonly thrust: Vec3;
  /** Desired facing direction, each axis -1..1 (normalised by the flight system). */
  readonly look: Vec3;
  /** Boost strength 0..1. */
  readonly boost: number;
  /** Increment once per skill press, wrapping at 32768, then keep sending the current value. */
  readonly skillSeq?: number;
}

export interface NoneCommand {
  readonly kind: typeof CommandKind.None;
}

export type Command = HumanCommand | FlyCommand | NoneCommand;

export const NONE_COMMAND: NoneCommand = { kind: CommandKind.None };

const I16_MAX = 32767;
const MM = 1000;

// Slot 0 uses two low bits for the kind. A human command can carry pitch in the
// remaining 14 bits: 0 = absent, 1..16383 = -pi/2..pi/2, 8192 = horizontal.
// This leaves the strike counters, powers, flags and all old recordings intact.
const KIND_BITS = 2;
const PITCH_ZERO = 8192;
const PITCH_SCALE = (PITCH_ZERO - 1) / (Math.PI / 2);

function qUnit(v: number): number {
  const c = v < -1 ? -1 : v > 1 ? 1 : v;
  return Math.round(c * I16_MAX);
}
function dqUnit(q: number): number {
  return q / I16_MAX;
}
/** Angle wrapped to -pi..pi, then 1/10430 rad steps (exact in int16). */
const ANGLE_SCALE = 10430;
function qAngle(a: number): number {
  const tau = 2 * Math.PI;
  let w = a - tau * Math.floor((a + Math.PI) / tau);
  if (w >= Math.PI) w -= tau;
  const q = Math.round(w * ANGLE_SCALE);
  return q < -I16_MAX ? -I16_MAX : q > I16_MAX ? I16_MAX : q;
}
function dqAngle(q: number): number {
  return q / ANGLE_SCALE;
}
function qMetres(v: number): number {
  const q = Math.round(v * MM);
  return q < -I16_MAX ? -I16_MAX : q > I16_MAX ? I16_MAX : q;
}
function dqMetres(q: number): number {
  return q / MM;
}

export function encodeCommand(
  cmd: Command,
  out: Int16Array = new Int16Array(COMMAND_SLOTS),
): Int16Array {
  out.fill(0);
  out[0] = cmd.kind;
  if (cmd.kind === CommandKind.Human) {
    if (cmd.pitch !== undefined) {
      const pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, cmd.pitch));
      const code = PITCH_ZERO + Math.round(pitch * PITCH_SCALE);
      out[0] = cmd.kind | (code << KIND_BITS);
    }
    out[1] = cmd.flags & 0x7fff;
    out[2] = qMetres(cmd.leftTarget[0]);
    out[3] = qMetres(cmd.leftTarget[1]);
    out[4] = qMetres(cmd.leftTarget[2]);
    out[5] = qMetres(cmd.rightTarget[0]);
    out[6] = qMetres(cmd.rightTarget[1]);
    out[7] = qMetres(cmd.rightTarget[2]);
    out[8] = qUnit(cmd.leftPower);
    out[9] = qUnit(cmd.rightPower);
    out[10] = cmd.leftStrikeSeq & 0x7fff;
    out[11] = cmd.rightStrikeSeq & 0x7fff;
    out[12] = (cmd.clapSeq ?? 0) & 0x7fff;
    out[13] = qUnit(cmd.move?.[0] ?? 0);
    out[14] = qUnit(cmd.move?.[1] ?? 0);
    out[15] = qAngle(cmd.yaw ?? 0);
  } else if (cmd.kind === CommandKind.Fly) {
    out[1] = cmd.flags & 0x7fff;
    out[2] = qUnit(cmd.thrust[0]);
    out[3] = qUnit(cmd.thrust[1]);
    out[4] = qUnit(cmd.thrust[2]);
    out[5] = qUnit(cmd.look[0]);
    out[6] = qUnit(cmd.look[1]);
    out[7] = qUnit(cmd.look[2]);
    out[8] = qUnit(cmd.boost);
    out[9] = (cmd.skillSeq ?? 0) & 0x7fff;
  }
  return out;
}

export function decodeCommand(buf: Int16Array): Command {
  const at = (i: number): number => buf[i] ?? 0;
  const header = at(0) & 0xffff;
  const kind = header & ((1 << KIND_BITS) - 1);
  if (kind === CommandKind.Human) {
    const pitch = header >>> KIND_BITS;
    return {
      kind: CommandKind.Human,
      ...(pitch === 0 ? {} : { pitch: (pitch - PITCH_ZERO) / PITCH_SCALE }),
      flags: at(1),
      leftTarget: [dqMetres(at(2)), dqMetres(at(3)), dqMetres(at(4))],
      rightTarget: [dqMetres(at(5)), dqMetres(at(6)), dqMetres(at(7))],
      leftPower: dqUnit(at(8)),
      rightPower: dqUnit(at(9)),
      leftStrikeSeq: at(10),
      rightStrikeSeq: at(11),
      clapSeq: at(12),
      move: [dqUnit(at(13)), dqUnit(at(14))],
      yaw: dqAngle(at(15)),
    };
  }
  if (kind === CommandKind.Fly) {
    return {
      kind: CommandKind.Fly,
      flags: at(1),
      thrust: [dqUnit(at(2)), dqUnit(at(3)), dqUnit(at(4))],
      look: [dqUnit(at(5)), dqUnit(at(6)), dqUnit(at(7))],
      boost: dqUnit(at(8)),
      skillSeq: at(9),
    };
  }
  return NONE_COMMAND;
}
