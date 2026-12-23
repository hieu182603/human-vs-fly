import {
  CommandKind,
  HumanFlag,
  SUBSTEP_SECONDS,
  decodeCommand,
  dcos,
  dsin,
  rotateTowards,
  sweepSphere,
  v3,
  vAdd,
  vClampLen,
  vCross,
  vDot,
  vFromArray,
  vLen,
  vMad,
  vNorm,
  vScale,
  vSub,
  vLerp,
  type AgentId,
  type HumanCommand,
  type StateHasher,
  type StaticBox,
  type SimSystem,
  type StepContext,
  type V3,
  type WorldState,
} from '@hvf/core';
import {
  DEFAULT_BODY_PARAMS,
  bodyPointOffset,
  bodyPose,
  headBoxId,
  placeHead,
  rotateYaw,
  stepBody,
  type BodyParams,
  type BodyPose,
  type HeadBox,
  type HumanBody,
} from './body.ts';

export * from './body.ts';

/**
 * Reduced hand skeleton kept by the sim (TDD 3.6): palm plus 5 fingers x 3 phalanges. Each
 * phalanx is one capsule; the palm is four overlapping capsules (no gaps, so the palm is solid).
 * The render puts each bone of the Blender hand on its capsule.
 */
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'little'] as const;
export const PHALANGES = ['proximal', 'middle', 'distal'] as const;
export type Finger = (typeof FINGERS)[number];
export type Phalanx = (typeof PHALANGES)[number];

export interface CapsuleSpec {
  readonly id: string;
  readonly finger: Finger;
  readonly phalanx: Phalanx;
  /** metres */
  readonly length: number;
  readonly radius: number;
}

/** Adult hand starting values (metres); measured and locked in Phase 0. */
const LENGTHS: Record<Finger, readonly [number, number, number]> = {
  thumb: [0.046, 0.032, 0.027],
  index: [0.046, 0.026, 0.021],
  middle: [0.05, 0.031, 0.023],
  ring: [0.047, 0.03, 0.023],
  little: [0.038, 0.021, 0.019],
};

export const FINGER_RADIUS = 0.009;
export const THUMB_RADIUS = 0.011;

export const HAND_CAPSULES: readonly CapsuleSpec[] = FINGERS.flatMap((finger) =>
  PHALANGES.map((phalanx, i) => ({
    id: `${finger}.${phalanx}`,
    finger,
    phalanx,
    length: LENGTHS[finger][i] as number,
    radius: finger === 'thumb' ? THUMB_RADIUS : FINGER_RADIUS,
  })),
);

export const PALM_HALF_EXTENTS = [0.042, 0.012, 0.048] as const;
/** Palm capsules: 4 along the hand, radius = half the palm thickness, spaced so they overlap. */
export const PALM_CAPSULE_RADIUS = PALM_HALF_EXTENTS[1];
const PALM_ROWS = [0.03, 0.01, -0.01, -0.03] as const;
const PALM_HALF_LENGTH = PALM_HALF_EXTENTS[2] - PALM_CAPSULE_RADIUS;
/** Knuckles sit on the front edge of the palm; offsets across the hand toward the thumb side. */
const KNUCKLE_U = PALM_HALF_EXTENTS[2];
const KNUCKLE_W: Readonly<Record<Exclude<Finger, 'thumb'>, number>> = {
  index: 0.03,
  middle: 0.01,
  ring: -0.01,
  little: -0.03,
};
const THUMB_BASE = { u: -0.01, w: 0.045, angle: 0.75 } as const;

/** Bend of each phalanx (from the hand plane, cumulative) when the hand is fully closed, radians. */
const FINGER_CURL = [0.9, 2.0, 2.8] as const;
const THUMB_CURL = [0.4, 0.9, 1.3] as const;

/** Every capsule of one hand: 4 palm capsules then the 15 finger capsules in HAND_CAPSULES order. */
export const CAPSULE_COUNT = PALM_ROWS.length + HAND_CAPSULES.length;
export const CAPSULE_RADII: readonly number[] = [
  ...PALM_ROWS.map(() => PALM_CAPSULE_RADIUS),
  ...HAND_CAPSULES.map((c) => c.radius),
];
/** Floats per capsule in a pose buffer: endpoint A xyz, endpoint B xyz. */
export const CAPSULE_STRIDE = 6;

export interface HandParams {
  /** Seconds a hand stays slowed after a hard miss on a hard surface (Hand Pain, M2). */
  readonly handPainSeconds: number;
  /** Angle between neighbouring fingers in radians at zero and at full power (MVP-HAND-02). */
  readonly spreadAtRest: number;
  readonly spreadAtFullPower: number;
  /** Top hand speed, m/s (Gate 0 harness tests up to 15 m/s). */
  readonly maxHandSpeed: number;
  /** Peak strike speed at power 0 and power 1, m/s (MVP-HAND-02: 3 to 12 m/s). */
  readonly strikeSpeedMin: number;
  readonly strikeSpeedMax: number;
  /** Acceleration of a strike until it reaches its peak speed, m/s^2. */
  readonly strikeAcceleration: number;
  /** How far past the aim point a strike carries if it hits nothing, metres. */
  readonly strikeOvershoot: number;
  /** Time the hand stays on the surface after a strike lands, seconds. */
  readonly strikeHoldSeconds: number;
  /** Top speed while moving to the aim (not striking), m/s. */
  readonly aimSpeed: number;
  /** Palm centre reach from the shoulder, metres (MVP-HAND-01); the short cartoon arm and torso stretch to it. */
  readonly reach: number;
  /** Where the hand waits when the aim point is in open air: this fraction of the way from shoulder to aim. */
  readonly hoverFraction: number;
  /** Where the hand waits when the aim point is on a surface: this far off the surface, palm facing it. */
  readonly hoverHeight: number;
  /** A hand waiting in open air keeps this far from the own head, metres. */
  readonly headClearance: number;
  /** A miss on a hard surface faster than this along its normal hurts the hand, m/s (MVP-HAND-06). */
  readonly handPainSpeed: number;
  /** While the hand hurts, its top speeds are scaled by this and its aim error is multiplied. */
  readonly handPainSpeedFactor: number;
  readonly handPainDeviationFactor: number;
  /** Sideways error of a strike's path at full power, metres (MVP-HAND-02: stronger is wilder). */
  readonly deviationAtFullPower: number;
  /** A hand hitting its own face faster than this is a self-slap, m/s (MVP-HAND-07). */
  readonly selfSlapSpeed: number;
  /** Clap: the palms stop this far apart (centre to centre), metres (MVP-HAND-03). */
  readonly clapStopDistance: number;
  /** Grab: lunge speed to the aim, then the time the hand takes to close (MVP-HAND-04). */
  readonly grabSpeed: number;
  readonly grabCloseSeconds: number;
  /** Wave: sideways sweep half-width and peak speed (MVP-HAND-05). */
  readonly waveAmplitude: number;
  readonly waveSpeed: number;
}

export const DEFAULT_HAND_PARAMS: HandParams = {
  handPainSeconds: 3,
  spreadAtRest: 0.05,
  spreadAtFullPower: 0.22,
  maxHandSpeed: 15,
  strikeSpeedMin: 3,
  strikeSpeedMax: 12,
  strikeAcceleration: 1200,
  strikeOvershoot: 0.08,
  strikeHoldSeconds: 0.12,
  aimSpeed: 2.5,
  reach: 1,
  hoverFraction: 0.48,
  hoverHeight: 0.18,
  headClearance: 0.14,
  handPainSpeed: 6,
  handPainSpeedFactor: 0.6,
  handPainDeviationFactor: 2,
  deviationAtFullPower: 0.012,
  selfSlapSpeed: 2.5,
  clapStopDistance: 2 * PALM_CAPSULE_RADIUS + 0.001,
  grabSpeed: 4,
  grabCloseSeconds: 0.3,
  waveAmplitude: 0.25,
  waveSpeed: 3,
};

/** Extra room under the chin for fingers that point up, metres. */
const FINGER_ROOM = 0.1;

export const HAND_PHASES = ['idle', 'strike', 'hold', 'clap', 'grab', 'holding', 'wave'] as const;
export type HandPhase = (typeof HAND_PHASES)[number];
export type HandSide = 'left' | 'right';

export interface HandImpact {
  readonly box: StaticBox;
  readonly normal: V3;
  /** Speed into the surface along its normal, m/s. */
  readonly speed: number;
}

export interface HandState {
  readonly human: AgentId;
  readonly side: HandSide;
  /** Palm centre, world metres. */
  palm: V3;
  /** Palm velocity while it moved in the last substep, m/s. */
  vel: V3;
  /** Part of the last substep the hand was moving before it stopped on a surface, 0..1. */
  moveFraction: number;
  /** Unit direction the palm faces (the strike direction). */
  facing: V3;
  /** Unit direction the fingers point. */
  fingers: V3;
  /** Angle between neighbouring fingers, radians. */
  spread: number;
  phase: HandPhase;
  /** Counter of strikes started by this hand; @hvf/hit tracks Near Miss per strike. */
  strikeId: number;
  strikePower: number;
  strikePeak: number;
  strikeDir: V3;
  strikeSpeed: number;
  strikeTravelled: number;
  strikeLength: number;
  holdTimer: number;
  lastSeq: number;
  /** Charge level shown while the strike button is held, 0..1. */
  charge: number;
  /** Capsules at the start and at the end of the current substep (CAPSULE_COUNT x 6 floats). */
  readonly prevCaps: Float64Array;
  readonly caps: Float64Array;
  /** Surface hit by this hand in the current substep, if any. */
  impact: HandImpact | null;
  /** Substeps left of Hand Pain (MVP-HAND-06). */
  painTimer: number;
  /** 0 open .. 1 closed (grab, MVP-HAND-04). */
  curl: number;
  /** Where the palm stops in a clap; the clap's counter last seen. */
  clapStop: V3;
  lastClapSeq: number;
  /** Grab: the aim it lunges to, and substeps spent closing. */
  grabTarget: V3;
  grabTimer: number;
  /** The grab flag was held last substep (a grab starts on a new press). */
  grabHeld: boolean;
  /** Agent held in this hand (set by @hvf/hit), or -1. */
  holding: AgentId;
  /** Wave: substeps since the wave started. */
  waveTimer: number;
  /** This hand's strike button was released this substep (squeeze or throw while holding). */
  clicked: boolean;
  /** Part of a two-hand clap, from its start until the hand is idle again (MVP-HAND-03). */
  clapping: boolean;
}

export interface HandsSystem extends SimSystem {
  readonly params: HandParams;
  readonly bodyParams: BodyParams;
  all(): readonly HandState[];
  bodies(): readonly HumanBody[];
  body(human: AgentId): HumanBody | undefined;
  /** Hand Pain (MVP-HAND-06), started by @hvf/hit when a hard miss did not touch a fly. */
  hurt(world: WorldState, hand: HandState, tick: number): void;
  /** Centre of the space inside a closing hand, where a caught fly is held (MVP-HIT-04). */
  graspPoint(hand: HandState): V3;
  get(human: AgentId, side: HandSide): HandState | undefined;
}

const WORLD_UP = v3(0, 1, 0);
/** Body forward at yaw 0: -Z, like three.js. */
const BODY_FORWARD = v3(0, 0, -1);
const SKIN = 1e-6;

/** Unit vector across the hand toward the thumb. */
export function thumbSide(hand: Pick<HandState, 'side' | 'facing' | 'fingers'>): V3 {
  const w = vCross(hand.fingers, hand.facing);
  return hand.side === 'right' ? w : vScale(w, -1);
}

/** Angle of a non-thumb finger in the hand plane, radians (positive toward the thumb). */
export function fingerAngle(finger: Exclude<Finger, 'thumb'>, spread: number): number {
  const i = finger === 'index' ? 0 : finger === 'middle' ? 1 : finger === 'ring' ? 2 : 3;
  return spread * (1.5 - i);
}

/** Axis of one non-thumb finger in the hand plane: knuckle (u, w) and unit direction (du, dw). */
export function fingerAxis(
  finger: Exclude<Finger, 'thumb'>,
  spread: number,
): { u: number; w: number; du: number; dw: number; length: number } {
  const a = fingerAngle(finger, spread);
  const l = LENGTHS[finger];
  return {
    u: KNUCKLE_U,
    w: KNUCKLE_W[finger],
    du: dcos(a),
    dw: dsin(a),
    length: (l[0] as number) + (l[1] as number) + (l[2] as number),
  };
}

/** Writes the 19 capsules of a hand pose into out (CAPSULE_COUNT x 6 floats). */
export function writeHandCapsules(
  palm: V3,
  facing: V3,
  fingers: V3,
  side: HandSide,
  spread: number,
  out: Float64Array,
  curl = 0,
): void {
  const F = fingers;
  const N = facing;
  const T = thumbSide({ side, facing, fingers });
  const at = (u: number, w: number): V3 => vAdd(vAdd(palm, vScale(F, u)), vScale(T, w));
  let o = 0;
  const put = (a: V3, b: V3): void => {
    out[o++] = a.x;
    out[o++] = a.y;
    out[o++] = a.z;
    out[o++] = b.x;
    out[o++] = b.y;
    out[o++] = b.z;
  };
  for (const w of PALM_ROWS) put(at(-PALM_HALF_LENGTH, w), at(PALM_HALF_LENGTH, w));
  for (const finger of FINGERS) {
    let base: V3;
    let dir: V3;
    if (finger === 'thumb') {
      base = at(THUMB_BASE.u, THUMB_BASE.w);
      const a = THUMB_BASE.angle + spread;
      dir = vAdd(vScale(F, dcos(a)), vScale(T, dsin(a)));
    } else {
      const axis = fingerAxis(finger, spread);
      base = at(axis.u, axis.w);
      dir = vAdd(vScale(F, axis.du), vScale(T, axis.dw));
    }
    const bends = finger === 'thumb' ? THUMB_CURL : FINGER_CURL;
    let j = 0;
    for (const len of LENGTHS[finger]) {
      // MVP-HAND-04: a closing hand bends each phalanx toward the palm side.
      let d = dir;
      if (curl > 0) {
        const a = curl * (bends[j] as number);
        d = vAdd(vScale(dir, dcos(a)), vScale(N, dsin(a)));
      }
      const tip = vMad(base, d, len);
      put(base, tip);
      base = tip;
      j++;
    }
  }
}

/**
 * Hands system (substep phase, 480 Hz). Each hand waits between its shoulder and the aim point,
 * follows the aim within its reach, and strikes when the Command's strike counter changes: it
 * accelerates to a peak speed set by the power (3 to 12 m/s), fingers spread wider the harder it
 * hits, and it stops on the first surface it meets (swept spheres on every capsule end, so a fast
 * hand never passes through a table). Clap, grab, wave, Hand Pain and self-slap come in M2.
 */
/** Centre of the space a closed hand holds: in front of the palm, under the curled fingers. */
export function graspPoint(h: Pick<HandState, 'palm' | 'facing' | 'fingers'>): V3 {
  return vMad(vMad(h.palm, h.facing, 0.03), h.fingers, 0.035);
}

/**
 * Sideways offset of a strike's end point: a random direction perpendicular to the strike, of
 * size up to err. Drawn from the world's seeded RNG, so it replays exactly.
 */
function deviation(world: WorldState, dir: V3, err: number): V3 {
  const a = world.rng.nextFloat() * 2 * Math.PI;
  const r = err * world.rng.nextFloat();
  let side = vCross(dir, WORLD_UP);
  if (vLen(side) < 1e-6) side = vCross(dir, v3(1, 0, 0));
  side = vNorm(side);
  const up = vNorm(vCross(side, dir));
  return vAdd(vScale(side, dcos(a) * r), vScale(up, dsin(a) * r));
}

export function createHandsSystem(
  boxes: readonly StaticBox[] = [],
  params: HandParams = DEFAULT_HAND_PARAMS,
  heads: readonly HeadBox[] = [],
  bodyParams: BodyParams = DEFAULT_BODY_PARAMS,
): HandsSystem {
  const hands: HandState[] = [];
  const bodies: HumanBody[] = [];
  const headByHuman = new Map<AgentId, HeadBox>(heads.map((b) => [Number(b.id.slice(5)), b]));

  function poseOf(human: AgentId): BodyPose {
    const b = bodies.find((x) => x.human === human);
    return b ? bodyPose(b) : { from: 'sitting', to: 'sitting', progress: 1, yaw: 0 };
  }

  function shoulderOf(world: WorldState, h: HandState): V3 {
    const body = vFromArray(world.agents[h.human]?.position ?? [0, 0, 0]);
    const point = h.side === 'left' ? 'leftShoulder' : 'rightShoulder';
    return vAdd(body, bodyPointOffset(bodyParams, poseOf(h.human), point));
  }

  function forwardOf(human: AgentId): V3 {
    const yaw = poseOf(human).yaw;
    return yaw === 0 ? BODY_FORWARD : rotateYaw([0, 0, -1], yaw);
  }

  function aimOf(
    world: WorldState,
    h: HandState,
  ): { aim: V3; held: boolean; seq: number; power: number } {
    const a = world.agents[h.human];
    const cmd = a ? decodeCommand(a.command) : null;
    const shoulder = shoulderOf(world, h);
    if (!a || !cmd || cmd.kind !== CommandKind.Human) {
      return {
        aim: vMad(shoulder, forwardOf(h.human), params.reach),
        held: false,
        seq: h.lastSeq,
        power: 0,
      };
    }
    const t = h.side === 'left' ? cmd.leftTarget : cmd.rightTarget;
    const body = vFromArray(a.position);
    const raw = v3(body.x + t[0], body.y + t[1], body.z + t[2]);
    // MVP-HAND-01: a target outside the reach is pulled back onto the reach sphere.
    const aim = vAdd(shoulder, vClampLen(vSub(raw, shoulder), params.reach));
    const flag = h.side === 'left' ? HumanFlag.StrikeLeft : HumanFlag.StrikeRight;
    return {
      aim,
      held: (cmd.flags & flag) !== 0,
      seq: h.side === 'left' ? cmd.leftStrikeSeq : cmd.rightStrikeSeq,
      power: h.side === 'left' ? cmd.leftPower : cmd.rightPower,
    };
  }

  /**
   * Side of a head the aim point lies on. The big head overhangs the shoulders, so the ray used for
   * other surfaces would come in through the chin.
   */
  function headSide(aim: V3): V3 | null {
    for (const b of heads) {
      const p = [aim.x, aim.y, aim.z] as const;
      let best = 0.03;
      let normal: V3 | null = null;
      for (let i = 0; i < 3; i++) {
        const low = (p[i] as number) - (b.min[i] as number);
        const high = (b.max[i] as number) - (p[i] as number);
        if (low < -0.03 || high < -0.03) {
          normal = null;
          break;
        }
        const d = Math.min(Math.abs(low), Math.abs(high));
        if (d >= best) continue;
        best = d;
        const s = Math.abs(low) < Math.abs(high) ? -1 : 1;
        normal = v3(i === 0 ? s : 0, i === 1 ? s : 0, i === 2 ? s : 0);
      }
      if (normal) return normal;
    }
    return null;
  }

  /** Normal of the surface the aim point lies on (ray from the shoulder), or null in open air. */
  function aimSurface(shoulder: V3, aim: V3): V3 | null {
    const own = headSide(aim);
    if (own) return own;
    const toAim = vSub(aim, shoulder);
    const len = vLen(toAim);
    if (len < 1e-6) return null;
    const hit = sweepSphere(boxes, shoulder, vScale(toAim, (len + 0.03) / len), 0);
    if (!hit || (len + 0.03) * (1 - hit.t) > 0.06) return null;
    return hit.normal;
  }

  /** Fingers point up, or forward when the palm faces down, so the wrist never bends backwards. */
  function fingersFor(facing: V3, forward: V3 = BODY_FORWARD): V3 {
    return squareTo(facing, vMad(WORLD_UP, forward, 0.35));
  }

  /** The part of a direction that lies in the palm's plane. */
  function squareTo(facing: V3, want: V3): V3 {
    return vNorm(vMad(want, facing, -vDot(want, facing)), v3(1, 0, 0));
  }

  /** Turns the fingers toward their place at a hand's pace, square to the palm. */
  function easeFingers(h: HandState, forward: V3, dt: number): void {
    const turned = rotateTowards(h.fingers, fingersFor(h.facing, forward), 10 * dt);
    h.fingers = vNorm(
      vMad(turned, h.facing, -vDot(turned, h.facing)),
      fingersFor(h.facing, forward),
    );
  }

  /** Moves the hand by delta, stopping at the first surface any capsule end meets. */
  function moveWithCollision(
    h: HandState,
    delta: V3,
  ): { t: number; box: StaticBox; normal: V3 } | null {
    if (vLen(delta) === 0) return null;
    // Broadphase: only boxes within reach of the hand this substep.
    const pad = 0.2 + vLen(delta);
    const near = boxes.filter(
      (b) =>
        h.palm.x > b.min[0] - pad &&
        h.palm.x < b.max[0] + pad &&
        h.palm.y > b.min[1] - pad &&
        h.palm.y < b.max[1] + pad &&
        h.palm.z > b.min[2] - pad &&
        h.palm.z < b.max[2] + pad,
    );
    if (near.length === 0) return null;
    let best: { t: number; box: StaticBox; normal: V3 } | null = null;
    for (let c = 0; c < CAPSULE_COUNT; c++) {
      const r = CAPSULE_RADII[c] as number;
      for (let e = 0; e < 2; e++) {
        const p = vFromArray(h.caps, c * CAPSULE_STRIDE + e * 3);
        const hit = sweepSphere(near, p, delta, r);
        if (hit && (!best || hit.t < best.t)) best = { t: hit.t, box: hit.box, normal: hit.normal };
      }
    }
    return best;
  }

  function readCommand(world: WorldState, human: AgentId): HumanCommand | null {
    const a = world.agents[human];
    const cmd = a ? decodeCommand(a.command) : null;
    return cmd && cmd.kind === CommandKind.Human ? cmd : null;
  }

  /** MVP-HAND-03: a new clap counter sends both hands at each other, meeting between the aims. */
  function startClaps(world: WorldState): void {
    const humans = new Set(hands.map((h) => h.human));
    for (const human of humans) {
      const left = hands.find((h) => h.human === human && h.side === 'left');
      const right = hands.find((h) => h.human === human && h.side === 'right');
      const cmd = readCommand(world, human);
      if (!left || !right || !cmd) continue;
      const seq = cmd.clapSeq ?? 0;
      if (seq === left.lastClapSeq) continue;
      left.lastClapSeq = seq;
      right.lastClapSeq = seq;
      if (left.holding >= 0 || right.holding >= 0) continue;
      const l = aimOf(world, left).aim;
      const r = aimOf(world, right).aim;
      const centre = vLerp(l, r, 0.5);
      // The palms face each other along the line between them.
      const axis = vNorm(vSub(right.palm, left.palm), thumbAxis(world, human));
      const power = cmd.leftPower > cmd.rightPower ? cmd.leftPower : cmd.rightPower;
      const peak = Math.min(
        params.maxHandSpeed,
        params.strikeSpeedMin + (params.strikeSpeedMax - params.strikeSpeedMin) * power,
      );
      for (const [h, sign] of [
        [left, 1],
        [right, -1],
      ] as const) {
        h.phase = 'clap';
        h.clapping = true;
        h.strikeId++;
        h.strikePower = power;
        h.strikePeak = peak * (h.painTimer > 0 ? params.handPainSpeedFactor : 1);
        h.strikeSpeed = 0;
        h.facing = vScale(axis, sign);
        h.fingers = fingersFor(h.facing, forwardOf(human));
        h.clapStop = vMad(centre, axis, (-sign * params.clapStopDistance) / 2);
        h.curl = 0;
      }
    }
  }

  /** Side axis of a body (for a clap whose hands start on top of each other). */
  function thumbAxis(world: WorldState, human: AgentId): V3 {
    void world;
    return vNorm(vCross(forwardOf(human), WORLD_UP), v3(1, 0, 0));
  }

  /** Moves a waiting place out of the way of the own big head, by the shortest way round or under. */
  function besideHead(human: AgentId, at: V3): V3 {
    const box = headByHuman.get(human);
    if (!box) return at;
    const gap = params.headClearance;
    const ways: [number, V3][] = [
      [at.x - (box.min[0] - gap), v3(box.min[0] - gap, at.y, at.z)],
      [box.max[0] + gap - at.x, v3(box.max[0] + gap, at.y, at.z)],
      [at.z - (box.min[2] - gap), v3(at.x, at.y, box.min[2] - gap)],
      [box.max[2] + gap - at.z, v3(at.x, at.y, box.max[2] + gap)],
      // Below the chin the fingers point up at it, so the palm needs more room.
      [at.y - (box.min[1] - gap - FINGER_ROOM), v3(at.x, box.min[1] - gap - FINGER_ROOM, at.z)],
    ];
    if (at.y >= box.max[1] + gap || ways.some(([depth]) => depth <= 0)) return at;
    return ways.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
  }

  /** Bends the way of a waiting hand around the own head instead of pressing against it. */
  function roundHead(human: AgentId, palm: V3, vel: V3): V3 {
    const box = headByHuman.get(human);
    if (!box) return vel;
    const near = (p: number, i: 0 | 1 | 2): number => Math.max(box.min[i], Math.min(box.max[i], p));
    const away = vSub(palm, v3(near(palm.x, 0), near(palm.y, 1), near(palm.z, 2)));
    const d = vLen(away);
    if (d < 1e-6) return vel;
    const n = vScale(away, 1 / d);
    const room = params.headClearance - 0.02 + (n.y < -0.5 ? FINGER_ROOM : 0);
    const into = -vDot(vel, n);
    if (d >= room || into <= 0) return vel;
    const slid = vMad(vel, n, into);
    const speed = vLen(vel);
    if (vLen(slid) > 0.5 * speed) return slid;
    // Straight at it: go under the chin, or out to the hand's side when already there.
    const out =
      n.y < -0.5 ? v3(palm.x < (box.min[0] + box.max[0]) / 2 ? -1 : 1, 0, 0) : v3(0, -1, 0);
    return vMad(slid, out, speed);
  }

  /** Hover point the hand waits at for an aim (off the aimed surface, or part way in open air). */
  function hoverFor(h: HandState, shoulder: V3, aim: V3): { hover: V3; surface: V3 | null } {
    const surface = aimSurface(shoulder, aim);
    const raw = surface
      ? vMad(aim, surface, params.hoverHeight * (1 + 0.5 * h.charge))
      : besideHead(
          h.human,
          vMad(shoulder, vSub(aim, shoulder), params.hoverFraction - 0.15 * h.charge),
        );
    return { hover: vAdd(shoulder, vClampLen(vSub(raw, shoulder), params.reach)), surface };
  }

  function step(world: WorldState, h: HandState, ctx: StepContext): void {
    h.prevCaps.set(h.caps);
    h.impact = null;
    if (h.painTimer > 0) h.painTimer--;
    if (h.phase !== 'clap' && h.phase !== 'hold') h.clapping = false;
    const cmd = readCommand(world, h.human);
    const { aim, held, seq, power } = aimOf(world, h);
    const shoulder = shoulderOf(world, h);
    const forward = forwardOf(h.human);
    h.charge = held ? power : 0;
    const flags = cmd ? cmd.flags : 0;
    const grabFlag = h.side === 'left' ? HumanFlag.GrabLeft : HumanFlag.GrabRight;
    const grab = (flags & grabFlag) !== 0;
    const grabPressed = grab && !h.grabHeld;
    h.grabHeld = grab;
    const other = hands.find((x) => x.human === h.human && x !== h);
    const busy = (x: HandState | undefined): boolean => x !== undefined && x.holding >= 0;
    // MVP-HAND-05: the wave uses the right hand, or the left one while the right holds a fly.
    const waver = h.side === 'right' ? !busy(h) : busy(other);
    const wave = (flags & HumanFlag.Wave) !== 0 && waver && h.holding < 0;
    const newStrike = seq !== h.lastSeq;
    h.lastSeq = seq;
    h.clicked = newStrike;

    if (h.holding >= 0) {
      // Holding a fly: the hand stays closed; clicks squeeze or throw (decided in @hvf/hit).
      h.phase = 'holding';
      h.curl = 1;
    } else if (h.phase === 'holding') {
      h.phase = 'idle';
    }
    const free = h.phase === 'idle' || h.phase === 'wave';
    if (free && h.holding < 0 && grabPressed && !busy(other)) {
      h.phase = 'grab';
      h.grabTimer = 0;
      h.curl = 0;
      h.facing = vNorm(vSub(aim, h.palm), h.facing);
      h.fingers = fingersFor(h.facing, forward);
      // The palm stops where the space inside the closing hand sits on the aim.
      h.grabTarget = vSub(aim, vSub(graspPoint(h), h.palm));
    } else if (free && wave) {
      if (h.phase !== 'wave') {
        h.phase = 'wave';
        h.waveTimer = 0;
      }
    } else if (h.phase === 'wave' && !wave) {
      h.phase = 'idle';
    } else if (newStrike && h.phase === 'idle' && !busy(h) && !busy(other)) {
      h.phase = 'strike';
      h.strikeId++;
      h.strikePower = power;
      const hurt = h.painTimer > 0;
      h.strikePeak =
        Math.min(
          params.maxHandSpeed,
          params.strikeSpeedMin + (params.strikeSpeedMax - params.strikeSpeedMin) * power,
        ) * (hurt ? params.handPainSpeedFactor : 1);
      // MVP-HAND-02: a stronger strike strays further from the aim; Hand Pain doubles it.
      const err = params.deviationAtFullPower * power * (hurt ? params.handPainDeviationFactor : 1);
      const strayed =
        err > 0 ? vAdd(aim, deviation(world, vNorm(vSub(aim, h.palm), h.facing), err)) : aim;
      // The arm still cannot reach past its reach sphere.
      const target = vAdd(shoulder, vClampLen(vSub(strayed, shoulder), params.reach));
      const toAim = vSub(target, h.palm);
      h.strikeDir = vNorm(toAim, h.facing);
      h.strikeLength = vLen(toAim) + params.strikeOvershoot;
      h.strikeSpeed = 0;
      h.strikeTravelled = 0;
      // A slap lands palm-flat on the surface it aims at; in open air the palm faces the motion.
      const surface = aimSurface(shoulder, aim);
      h.facing = surface ? vScale(surface, -1) : h.strikeDir;
      h.fingers = fingersFor(h.facing, forward);
      h.spread = params.spreadAtRest + (params.spreadAtFullPower - params.spreadAtRest) * power;
    }

    let vel = v3(0, 0, 0);
    if (h.phase === 'strike') {
      h.strikeSpeed = Math.min(h.strikePeak, h.strikeSpeed + params.strikeAcceleration * ctx.dt);
      // The last substep stops exactly at the end of the strike.
      const left = h.strikeLength - h.strikeTravelled;
      const step = h.strikeSpeed * ctx.dt;
      vel = vScale(h.strikeDir, (step < left ? step : left) / ctx.dt);
    } else if (h.phase === 'clap') {
      h.strikeSpeed = Math.min(h.strikePeak, h.strikeSpeed + params.strikeAcceleration * ctx.dt);
      const off = vSub(h.clapStop, h.palm);
      const left = vLen(off);
      const step = h.strikeSpeed * ctx.dt;
      vel = left < 1e-9 ? v3(0, 0, 0) : vScale(off, (step < left ? step : left) / left / ctx.dt);
      if (left <= step) {
        // Arrives this substep: hold the clap briefly.
        h.phase = 'hold';
        h.holdTimer = Math.ceil(params.strikeHoldSeconds / ctx.dt - 1e-9);
        if (h.side === 'left')
          world.events.push({ type: 'Clap', tick: ctx.tick, human: h.human, speed: h.strikeSpeed });
      }
    } else if (h.phase === 'grab') {
      const off = vSub(h.grabTarget, h.palm);
      const left = vLen(off);
      const step = params.grabSpeed * ctx.dt;
      if (left > 1e-4) {
        vel = vScale(off, (step < left ? step : left) / left / ctx.dt);
      } else {
        // At the target: close over grabCloseSeconds (the fly's escape window, MVP-HIT-04).
        const total = Math.ceil(params.grabCloseSeconds / ctx.dt - 1e-9);
        h.grabTimer++;
        h.curl = h.grabTimer >= total ? 1 : h.grabTimer / total;
        if (h.grabTimer >= total + Math.ceil(0.2 / ctx.dt)) {
          h.phase = 'idle';
        }
      }
    } else if (h.phase === 'hold') {
      h.holdTimer--;
      if (h.holdTimer <= 0) h.phase = 'idle';
    } else if (h.phase === 'wave') {
      // Sweep sideways in front of the body; the palm faces the way it moves.
      const { hover } = hoverFor(h, shoulder, aim);
      const side = vNorm(vCross(forward, WORLD_UP), v3(1, 0, 0));
      const w = params.waveSpeed / params.waveAmplitude;
      h.waveTimer++;
      const t = h.waveTimer * ctx.dt;
      const goal = vMad(hover, side, params.waveAmplitude * dsin(w * t));
      const off = vSub(goal, h.palm);
      vel = vClampLen(vScale(off, 1 / ctx.dt), params.waveSpeed * 1.5);
      const dir = dcos(w * t) >= 0 ? side : vScale(side, -1);
      h.facing = rotateTowards(h.facing, dir, 30 * ctx.dt);
      // The air is pushed along the fingers, so they point ahead.
      h.fingers = squareTo(h.facing, vMad(forward, WORLD_UP, 0.1));
    } else {
      // Idle or holding: wait off the aimed surface (or part way to an aim in open air).
      const { hover, surface } = hoverFor(h, shoulder, aim);
      const off = vSub(hover, h.palm);
      // Settled hands stand still (cheap, and no drift in the hash).
      const aimSpeed = params.aimSpeed * (h.painTimer > 0 ? params.handPainSpeedFactor : 1);
      vel = vLen(off) < 1e-5 ? v3(0, 0, 0) : vClampLen(vScale(off, 12), aimSpeed);
      vel = roundHead(h.human, h.palm, vel);
      const look = surface ? vScale(surface, -1) : vNorm(vSub(aim, h.palm), h.facing);
      h.facing = rotateTowards(h.facing, look, 10 * ctx.dt);
      easeFingers(h, forward, ctx.dt);
      const target =
        params.spreadAtRest + (params.spreadAtFullPower - params.spreadAtRest) * h.charge;
      h.spread += (target - h.spread) * 0.02;
      if (h.phase === 'idle' && h.curl > 0) h.curl = Math.max(0, h.curl - 4 * ctx.dt);
    }

    // Re-pose at the current palm with the new orientation, then sweep the translation.
    writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps, h.curl);
    const delta = vScale(vel, ctx.dt);
    const hit = moveWithCollision(h, delta);
    const t = hit ? hit.t : 1;
    const moved = vScale(delta, t);
    h.palm = hit ? vMad(vAdd(h.palm, moved), hit.normal, SKIN) : vAdd(h.palm, moved);
    // Speed the hand moved at; it may have moved only part of the substep (moveFraction).
    h.vel = vel;
    h.moveFraction = t;
    if (hit && t < 1 && (h.phase === 'idle' || h.phase === 'holding')) {
      // A waiting hand slides along what is in the way (the lamp) instead of hanging on to it.
      const rest = vScale(delta, 1 - t);
      const slide = vMad(rest, hit.normal, -vDot(rest, hit.normal));
      writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps, h.curl);
      const next = moveWithCollision(h, slide);
      const slid = vScale(slide, next ? next.t : 1);
      h.palm = vAdd(h.palm, slid);
      if (next) h.palm = vMad(h.palm, next.normal, SKIN);
      h.vel = vScale(vAdd(moved, slid), 1 / ctx.dt);
      h.moveFraction = 1;
    }
    if (hit && (h.phase === 'strike' || h.phase === 'clap')) {
      const speed = -vDot(vel, hit.normal);
      h.impact = { box: hit.box, normal: hit.normal, speed };
      h.phase = 'hold';
      h.holdTimer = Math.ceil(params.strikeHoldSeconds / ctx.dt - 1e-9);
      world.events.push({
        type: 'HandImpact',
        tick: ctx.tick,
        human: h.human,
        hand: h.side,
        surfaceId: hit.box.id,
        speed,
      });
      // MVP-HAND-07: a fast hand on one's own face is a self-slap.
      if (hit.box.id === headBoxId(h.human) && speed > params.selfSlapSpeed) {
        world.events.push({
          type: 'SelfSlap',
          tick: ctx.tick,
          human: h.human,
          hand: h.side,
          speed,
        });
      }
    } else if (h.phase === 'strike') {
      h.strikeTravelled += vLen(moved);
      if (h.strikeTravelled >= h.strikeLength - 1e-12) h.phase = 'idle';
    }
    writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps, h.curl);
  }

  return {
    id: 'hands',
    phase: 'hands',
    tickDivisor: 1,
    params,
    init(world) {
      for (const a of world.agents) {
        if (a.role !== 'human') continue;
        bodies.push({
          human: a.id,
          posture: a.startPosture,
          from: a.startPosture,
          transition: 0,
          transitionTotal: 1,
          yaw: 0,
          standHeld: false,
          bed: [a.position[0] ?? 0, a.position[1] ?? 0, a.position[2] ?? 0],
          roll: 0,
          covered: false,
        });
        const head = headByHuman.get(a.id);
        const body = bodies[bodies.length - 1];
        if (head && body) placeHead(world, body, head, bodyParams);
        for (const side of ['left', 'right'] as const) {
          const h: HandState = {
            human: a.id,
            side,
            palm: v3(0, 0, 0),
            vel: v3(0, 0, 0),
            moveFraction: 1,
            facing: BODY_FORWARD,
            fingers: WORLD_UP,
            spread: params.spreadAtRest,
            phase: 'idle',
            strikeId: 0,
            strikePower: 0,
            strikePeak: 0,
            strikeDir: BODY_FORWARD,
            strikeSpeed: 0,
            strikeTravelled: 0,
            strikeLength: 0,
            holdTimer: 0,
            lastSeq: 0,
            charge: 0,
            prevCaps: new Float64Array(CAPSULE_COUNT * CAPSULE_STRIDE),
            caps: new Float64Array(CAPSULE_COUNT * CAPSULE_STRIDE),
            impact: null,
            painTimer: 0,
            curl: 0,
            clapStop: v3(0, 0, 0),
            lastClapSeq: 0,
            grabTarget: v3(0, 0, 0),
            grabTimer: 0,
            grabHeld: false,
            holding: -1,
            waveTimer: 0,
            clicked: false,
            clapping: false,
          };
          const shoulder = shoulderOf(world, h);
          h.palm = vMad(shoulder, forwardOf(a.id), params.reach * params.hoverFraction);
          h.fingers = fingersFor(h.facing, forwardOf(h.human));
          writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps, h.curl);
          h.prevCaps.set(h.caps);
          hands.push(h);
        }
      }
    },
    step(world, ctx) {
      for (const b of bodies) {
        stepBody(world, b, boxes, bodyParams, ctx);
        const head = headByHuman.get(b.human);
        if (head) placeHead(world, b, head, bodyParams);
      }
      startClaps(world);
      for (const h of hands) {
        const body = bodies.find((b) => b.human === h.human);
        if (body?.covered) {
          h.phase = 'idle';
          h.palm = vMad(shoulderOf(world, h), v3(0, 0, 1), 0.14);
          h.vel = v3(0, 0, 0);
          h.impact = null;
          h.facing = v3(0, -1, 0);
          h.fingers = v3(0, 0, -1);
          writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps, 0);
          h.prevCaps.set(h.caps);
        } else step(world, h, ctx);
      }
    },
    hashState(hs: StateHasher) {
      for (const b of bodies) {
        hs.u32(b.human).string(b.posture).string(b.from).u32(b.transition).u32(b.transitionTotal);
        hs.f64(b.yaw).u32(b.standHeld ? 1 : 0);
        if (b.roll || b.covered)
          hs.string('sleep')
            .f64(b.roll)
            .u32(b.covered ? 1 : 0);
      }
      for (const h of hands) {
        hs.u32(h.human).string(h.side).u32(HAND_PHASES.indexOf(h.phase)).u32(h.strikeId);
        hs.u32(h.lastSeq).u32(h.holdTimer).f64(h.moveFraction);
        for (const v of [h.palm, h.vel, h.facing, h.fingers, h.strikeDir])
          hs.f64(v.x).f64(v.y).f64(v.z);
        for (const n of [h.spread, h.strikePower, h.strikePeak, h.strikeSpeed, h.strikeTravelled])
          hs.f64(n);
        hs.f64(h.strikeLength).f64(h.charge).u32(h.painTimer).f64(h.curl);
        hs.f64(h.clapStop.x).f64(h.clapStop.y).f64(h.clapStop.z).u32(h.lastClapSeq);
        hs.f64(h.grabTarget.x).f64(h.grabTarget.y).f64(h.grabTarget.z).u32(h.grabTimer);
        hs.u32(h.grabHeld ? 1 : 0)
          .u32(h.holding + 1)
          .u32(h.waveTimer)
          .u32(h.clapping ? 1 : 0);
      }
    },
    all: () => hands,
    bodyParams,
    bodies: () => bodies,
    graspPoint: (h) => graspPoint(h),
    hurt(world, hand, tick) {
      hand.painTimer = Math.ceil(params.handPainSeconds / SUBSTEP_SECONDS - 1e-9);
      world.events.push({ type: 'HandPain', tick, human: hand.human, hand: hand.side });
    },
    body: (human) => bodies.find((b) => b.human === human),
    get: (human, side) => hands.find((h) => h.human === human && h.side === side),
  };
}
