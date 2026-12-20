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
  type AgentId,
  type HumanPosture,
  type StateHasher,
  type StaticBox,
  type SimSystem,
  type StepContext,
  type V3,
  type WorldState,
} from '@hvf/core';

/**
 * Reduced hand skeleton kept by the sim (TDD 3.6): palm plus 5 fingers x 3 phalanges. Each
 * phalanx is one capsule; the palm is four overlapping capsules (no gaps, so the palm is solid).
 * The render mesh follows this pose; in Phase 0 the render draws the capsules themselves as
 * placeholder blocks (the Blender hand comes later).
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
  /** Palm centre reach from the shoulder, metres (MVP-HAND-01: arm about 0.7 m). */
  readonly reach: number;
  /** Where the hand waits when the aim point is in open air: this fraction of the way from shoulder to aim. */
  readonly hoverFraction: number;
  /** Where the hand waits when the aim point is on a surface: this far off the surface, palm facing it. */
  readonly hoverHeight: number;
  /** Shoulder offsets from the human agent's position while sitting on the bed edge. */
  readonly leftShoulder: readonly [number, number, number];
  readonly rightShoulder: readonly [number, number, number];
  /**
   * Shoulder offsets while lying on the back in bed, head on the pillow (MVP-FLOW-04). Values fit
   * the bedroom bed, relative to the seat point on the bed edge where the human sits up.
   */
  readonly lyingLeftShoulder: readonly [number, number, number];
  readonly lyingRightShoulder: readonly [number, number, number];
  /** Eye offsets from the agent position while sitting and while lying (camera, MVP-FLOW-04). */
  readonly sittingEye: readonly [number, number, number];
  readonly lyingEye: readonly [number, number, number];
  /** Time to sit up from lying, seconds. */
  readonly sitUpSeconds: number;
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
  reach: 0.8,
  hoverFraction: 0.6,
  hoverHeight: 0.18,
  leftShoulder: [-0.19, 0.55, 0],
  rightShoulder: [0.19, 0.55, 0],
  // Lying on the back, head toward the headboard (-Z): the person's left is +X (bed edge).
  lyingLeftShoulder: [-0.21, 0.16, -0.15],
  lyingRightShoulder: [-0.59, 0.16, -0.15],
  sittingEye: [0, 0.72, 0.02],
  lyingEye: [-0.4, 0.22, -0.38],
  sitUpSeconds: 1.2,
};

export const HAND_PHASES = ['idle', 'strike', 'hold'] as const;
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
}

/** Posture of one human body (MVP-FLOW-04: starts lying; sitting up in M1, standing in M2). */
export interface HumanBody {
  readonly human: AgentId;
  posture: HumanPosture;
  /** Substeps left in the sit-up move; 0 when still. */
  transition: number;
}

/** 0 = lying, 1 = sitting; in between while sitting up. */
export function postureBlend(body: HumanBody, params: HandParams, dt: number): number {
  if (body.posture === 'lying') return 0;
  const total = Math.ceil(params.sitUpSeconds / dt - 1e-9);
  return body.transition > 0 ? 1 - body.transition / total : 1;
}

function lerp3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): V3 {
  // a * (1 - t) + b * t is exact at both ends (t = 0 and t = 1).
  const u = 1 - t;
  return v3(a[0] * u + b[0] * t, a[1] * u + b[1] * t, a[2] * u + b[2] * t);
}

/** Shoulder offset from the agent position for a posture blend (0 lying, 1 sitting). */
export function shoulderOffset(params: HandParams, side: HandSide, blend: number): V3 {
  return side === 'left'
    ? lerp3(params.lyingLeftShoulder, params.leftShoulder, blend)
    : lerp3(params.lyingRightShoulder, params.rightShoulder, blend);
}

/** Eye offset from the agent position for a posture blend; the main thread places the camera here. */
export function eyeOffset(params: HandParams, blend: number): V3 {
  return lerp3(params.lyingEye, params.sittingEye, blend);
}

export interface HandsSystem extends SimSystem {
  readonly params: HandParams;
  all(): readonly HandState[];
  bodies(): readonly HumanBody[];
  body(human: AgentId): HumanBody | undefined;
  get(human: AgentId, side: HandSide): HandState | undefined;
}

const WORLD_UP = v3(0, 1, 0);
/** Body forward of the human in Phase 0 (no turning yet): -Z, like three.js. */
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
): void {
  const F = fingers;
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
    for (const len of LENGTHS[finger]) {
      const tip = vMad(base, dir, len);
      put(base, tip);
      base = tip;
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
export function createHandsSystem(
  boxes: readonly StaticBox[] = [],
  params: HandParams = DEFAULT_HAND_PARAMS,
): HandsSystem {
  const hands: HandState[] = [];
  const bodies: HumanBody[] = [];
  function blendOf(human: AgentId): number {
    const b = bodies.find((x) => x.human === human);
    return b ? postureBlend(b, params, SUBSTEP_SECONDS) : 1;
  }

  function shoulderOf(world: WorldState, h: HandState): V3 {
    const body = vFromArray(world.agents[h.human]?.position ?? [0, 0, 0]);
    return vAdd(body, shoulderOffset(params, h.side, blendOf(h.human)));
  }

  /** Sitting up from lying (Stand flag), MVP-FLOW-04 and CTRL-01 Space. */
  function stepBody(world: WorldState, b: HumanBody, ctx: StepContext): void {
    if (b.transition > 0) {
      b.transition--;
      if (b.transition === 0)
        world.events.push({
          type: 'HumanPosture',
          tick: ctx.tick,
          human: b.human,
          posture: 'sitting',
        });
      return;
    }
    if (b.posture !== 'lying') return;
    const a = world.agents[b.human];
    const cmd = a ? decodeCommand(a.command) : null;
    if (cmd && cmd.kind === CommandKind.Human && (cmd.flags & HumanFlag.Stand) !== 0) {
      b.posture = 'sitting';
      b.transition = Math.ceil(params.sitUpSeconds / ctx.dt - 1e-9);
    }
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
        aim: vMad(shoulder, BODY_FORWARD, params.reach),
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

  /** Normal of the surface the aim point lies on (ray from the shoulder), or null in open air. */
  function aimSurface(shoulder: V3, aim: V3): V3 | null {
    const toAim = vSub(aim, shoulder);
    const len = vLen(toAim);
    if (len < 1e-6) return null;
    const hit = sweepSphere(boxes, shoulder, vScale(toAim, (len + 0.03) / len), 0);
    if (!hit || (len + 0.03) * (1 - hit.t) > 0.06) return null;
    return hit.normal;
  }

  function fingersFor(facing: V3): V3 {
    const f = vMad(BODY_FORWARD, facing, -vDot(BODY_FORWARD, facing));
    if (vLen(f) > 0.2) return vNorm(f);
    return vNorm(vMad(WORLD_UP, facing, -vDot(WORLD_UP, facing)), v3(1, 0, 0));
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

  function step(world: WorldState, h: HandState, ctx: StepContext): void {
    h.prevCaps.set(h.caps);
    h.impact = null;
    const { aim, held, seq, power } = aimOf(world, h);
    const shoulder = shoulderOf(world, h);
    h.charge = held ? power : 0;

    if (seq !== h.lastSeq) {
      h.lastSeq = seq;
      if (h.phase !== 'strike') {
        h.phase = 'strike';
        h.strikeId++;
        h.strikePower = power;
        h.strikePeak = Math.min(
          params.maxHandSpeed,
          params.strikeSpeedMin + (params.strikeSpeedMax - params.strikeSpeedMin) * power,
        );
        const toAim = vSub(aim, h.palm);
        h.strikeDir = vNorm(toAim, h.facing);
        h.strikeLength = vLen(toAim) + params.strikeOvershoot;
        h.strikeSpeed = 0;
        h.strikeTravelled = 0;
        // A slap lands palm-flat on the surface it aims at; in open air the palm faces the motion.
        const surface = aimSurface(shoulder, aim);
        h.facing = surface ? vScale(surface, -1) : h.strikeDir;
        h.fingers = fingersFor(h.facing);
        h.spread = params.spreadAtRest + (params.spreadAtFullPower - params.spreadAtRest) * power;
      }
    }

    let vel = v3(0, 0, 0);
    if (h.phase === 'strike') {
      h.strikeSpeed = Math.min(h.strikePeak, h.strikeSpeed + params.strikeAcceleration * ctx.dt);
      // The last substep stops exactly at the end of the strike.
      const left = h.strikeLength - h.strikeTravelled;
      const step = h.strikeSpeed * ctx.dt;
      vel = vScale(h.strikeDir, (step < left ? step : left) / ctx.dt);
    } else if (h.phase === 'hold') {
      h.holdTimer--;
      if (h.holdTimer <= 0) h.phase = 'idle';
    } else {
      // Wait off the aimed surface (or part way to an aim in open air); pull back while charging.
      const surface = aimSurface(shoulder, aim);
      const raw = surface
        ? vMad(aim, surface, params.hoverHeight * (1 + 0.5 * h.charge))
        : vMad(shoulder, vSub(aim, shoulder), params.hoverFraction - 0.15 * h.charge);
      const hover = vAdd(shoulder, vClampLen(vSub(raw, shoulder), params.reach));
      const off = vSub(hover, h.palm);
      // Settled hands stand still (cheap, and no drift in the hash).
      vel = vLen(off) < 1e-5 ? v3(0, 0, 0) : vClampLen(vScale(off, 12), params.aimSpeed);
      const look = surface ? vScale(surface, -1) : vNorm(vSub(aim, h.palm), h.facing);
      h.facing = rotateTowards(h.facing, look, 10 * ctx.dt);
      h.fingers = fingersFor(h.facing);
      const target =
        params.spreadAtRest + (params.spreadAtFullPower - params.spreadAtRest) * h.charge;
      h.spread += (target - h.spread) * 0.02;
    }

    // Re-pose at the current palm with the new orientation, then sweep the translation.
    writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps);
    const delta = vScale(vel, ctx.dt);
    const hit = moveWithCollision(h, delta);
    const t = hit ? hit.t : 1;
    const moved = vScale(delta, t);
    h.palm = hit ? vMad(vAdd(h.palm, moved), hit.normal, SKIN) : vAdd(h.palm, moved);
    // Speed the hand moved at; it may have moved only part of the substep (moveFraction).
    h.vel = vel;
    h.moveFraction = t;
    if (h.phase === 'strike') {
      h.strikeTravelled += vLen(moved);
      if (hit) {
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
      } else if (h.strikeTravelled >= h.strikeLength - 1e-12) {
        h.phase = 'idle';
      }
    }
    writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps);
  }

  return {
    id: 'hands',
    phase: 'hands',
    tickDivisor: 1,
    params,
    init(world) {
      for (const a of world.agents) {
        if (a.role !== 'human') continue;
        bodies.push({ human: a.id, posture: a.startPosture, transition: 0 });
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
          };
          const shoulder = shoulderOf(world, h);
          h.palm = vMad(shoulder, BODY_FORWARD, params.reach * params.hoverFraction);
          h.fingers = fingersFor(h.facing);
          writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps);
          h.prevCaps.set(h.caps);
          hands.push(h);
        }
      }
    },
    step(world, ctx) {
      for (const b of bodies) stepBody(world, b, ctx);
      for (const h of hands) step(world, h, ctx);
    },
    hashState(hs: StateHasher) {
      for (const b of bodies) hs.u32(b.human).string(b.posture).u32(b.transition);
      for (const h of hands) {
        hs.u32(h.human).string(h.side).u32(HAND_PHASES.indexOf(h.phase)).u32(h.strikeId);
        hs.u32(h.lastSeq).u32(h.holdTimer).f64(h.moveFraction);
        for (const v of [h.palm, h.vel, h.facing, h.fingers, h.strikeDir])
          hs.f64(v.x).f64(v.y).f64(v.z);
        for (const n of [h.spread, h.strikePower, h.strikePeak, h.strikeSpeed, h.strikeTravelled])
          hs.f64(n);
        hs.f64(h.strikeLength).f64(h.charge);
      }
    },
    all: () => hands,
    bodies: () => bodies,
    body: (human) => bodies.find((b) => b.human === human),
    get: (human, side) => hands.find((h) => h.human === human && h.side === side),
  };
}
