import {
  CommandKind,
  FlyFlag,
  SUBSTEP_SECONDS,
  decodeCommand,
  quatFromBasis,
  restingFace,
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
  type StateHasher,
  type StunCause,
  type StaticBox,
  type StepContext,
  type SimSystem,
  type V3,
  type WorldState,
} from '@hvf/core';
import { cancelSkill, createSkillState, hashSkill, tickSkill, type SkillState } from './skills.ts';

/**
 * Fly flight parameters (spec MVP-FLY-01). Starting values are estimates for a house fly
 * (TDD 3.5) and are tuned and locked at Gate 0. Kept in data so they can be tuned without code.
 */
export interface FlyParams {
  /** kg */
  readonly mass: number;
  /** Collision sphere radius in metres (GDD 2.3: about 4 mm). */
  readonly radius: number;
  /** Top speed with boost, m/s. */
  readonly maxSpeed: number;
  /** Top speed without boost, m/s (MVP-FLY-02, proposal). */
  readonly cruiseSpeed: number;
  /** Upper bound of the fly's own acceleration, m/s^2. */
  readonly maxAcceleration: number;
  /** Linear drag coefficient, 1/s */
  readonly linearDrag: number;
  /** rad/s */
  readonly maxTurnRate: number;
  /** Highest speed at which a landing succeeds, m/s */
  readonly maxLandingSpeed: number;
  /** Take-off charge time, seconds */
  readonly takeOffCharge: number;
  /** Speed away from the surface right after take-off, m/s */
  readonly launchSpeed: number;
  /** Crawl speed on a surface, m/s (MVP-FLY-03: 3 cm/s). */
  readonly crawlSpeed: number;
  /** Fraction of the normal speed kept when the fly bounces off a surface it could not land on. */
  readonly bounceRestitution: number;
  /** Gravity while stunned or dead, m/s^2 (a flying fly carries its own weight). */
  readonly gravity: number;
  /** Drag while stunned or dead, 1/s; higher than in flight so the fly falls slowly (MVP-FLY-06). */
  readonly stunnedDrag: number;
  /** Speed cap while the land key is held, so the next touch is always a landing, m/s. */
  readonly landApproachSpeed: number;
  /** Stamina range is 0..staminaMax (MVP-FLY-02). */
  readonly staminaMax: number;
  /** Stamina spent per second of boost. */
  readonly boostStaminaPerSecond: number;
  /** Stamina regained per second while landed. */
  readonly staminaRegenLanded: number;
  /** Stamina regained per second while flying without boost. */
  readonly staminaRegenFlying: number;
  /** After running out, boost stays locked until stamina is back to this value. */
  readonly boostRecoverStamina: number;
  /** Length of a buzz taunt and the wait before the next one, seconds (MVP-FLY-04). */
  readonly buzzSeconds: number;
  readonly buzzCooldownSeconds: number;
  /** Seconds landed on food for one meal, stamina it gives, wait between meals (MVP-FLY-05). */
  readonly eatSeconds: number;
  readonly eatStamina: number;
  readonly eatCooldownSeconds: number;
  /** A landed fly this close to a food point is on the food, metres. */
  readonly eatRadius: number;
  /** Stun length per cause, seconds (MVP-FLY-06: 1.5 to 4). */
  readonly stunSoftSeconds: number;
  readonly stunAirSeconds: number;
  readonly stunWeakSeconds: number;
  readonly stunThrownSeconds: number;
  readonly stunAirPushSeconds: number;
  /** How fast a flying fly takes on the speed of moving air, 1/s (MVP-HIT-06). */
  readonly airCoupling: number;
  /** Air faster than this blows a landed fly off its surface, m/s. */
  readonly blowOffWind: number;
  /** A landed fly lets go only after the gust lasts this long, seconds (a slap is quicker). */
  readonly blowOffSeconds: number;
}

export const DEFAULT_FLY_PARAMS: FlyParams = {
  mass: 1.2e-5,
  radius: 0.004,
  maxSpeed: 2.5,
  cruiseSpeed: 1.5,
  maxAcceleration: 20,
  linearDrag: 4,
  maxTurnRate: 20,
  maxLandingSpeed: 0.6,
  takeOffCharge: 0.03,
  launchSpeed: 0.5,
  crawlSpeed: 0.03,
  bounceRestitution: 0.3,
  gravity: 9.81,
  stunnedDrag: 8,
  landApproachSpeed: 0.4,
  staminaMax: 100,
  boostStaminaPerSecond: 40,
  staminaRegenLanded: 15,
  staminaRegenFlying: 5,
  boostRecoverStamina: 30,
  buzzSeconds: 2,
  buzzCooldownSeconds: 4,
  eatSeconds: 2,
  eatStamina: 30,
  eatCooldownSeconds: 10,
  eatRadius: 0.06,
  stunSoftSeconds: 2,
  stunAirSeconds: 1.5,
  stunWeakSeconds: 1.5,
  stunThrownSeconds: 4,
  stunAirPushSeconds: 2,
  airCoupling: 25,
  blowOffWind: 0.8,
  blowOffSeconds: 0.1,
};

/** Stun length in seconds for a cause (MVP-FLY-06). */
export function stunSeconds(p: FlyParams, cause: StunCause): number {
  switch (cause) {
    case 'soft':
      return p.stunSoftSeconds;
    case 'air':
      return p.stunAirSeconds;
    case 'weak':
      return p.stunWeakSeconds;
    case 'thrown':
      return p.stunThrownSeconds;
    case 'air-push':
      return p.stunAirPushSeconds;
  }
}

export function validateFlyParams(p: FlyParams): string[] {
  const errors: string[] = [];
  for (const [key, value] of Object.entries(p)) {
    if (!Number.isFinite(value) || value <= 0) errors.push(`${key} must be a positive number`);
  }
  if (p.maxLandingSpeed >= p.maxSpeed) errors.push('maxLandingSpeed must be below maxSpeed');
  if (p.cruiseSpeed > p.maxSpeed) errors.push('cruiseSpeed must not exceed maxSpeed');
  if (p.bounceRestitution >= 1) errors.push('bounceRestitution must be below 1');
  if (p.landApproachSpeed > p.maxLandingSpeed)
    errors.push('landApproachSpeed must not exceed maxLandingSpeed');
  if (p.boostRecoverStamina > p.staminaMax)
    errors.push('boostRecoverStamina must not exceed staminaMax');
  for (const cause of ['soft', 'air', 'weak', 'thrown', 'air-push'] as const) {
    const t = stunSeconds(p, cause);
    if (t < 1.5 || t > 4) errors.push(`stun ${cause} must last 1.5 to 4 s`);
  }
  return errors;
}

export const FLY_MODES = ['flying', 'landed', 'takeoff', 'stunned', 'dead', 'caught'] as const;
export type FlyMode = (typeof FLY_MODES)[number];

export interface FlyState extends SkillState {
  readonly agent: AgentId;
  mode: FlyMode;
  /** World velocity, m/s. */
  vel: V3;
  /** Position at the start of the current substep; @hvf/hit sweeps from here. */
  prev: V3;
  /** Unit facing direction. */
  forward: V3;
  /** Unit up direction of the body (world up in flight, the surface normal when landed). */
  up: V3;
  /** Normal of the surface the fly sits on (landed, take-off). */
  normal: V3;
  surfaceId: string;
  /** Last box corner, or local (across, normal, fingers) coordinates on a moving palm. */
  surfaceAt: V3;
  /** Substeps left in take-off charge or stun. */
  timer: number;
  /** Cause of the current stun. */
  stunCause: StunCause;
  /** 0..staminaMax (MVP-FLY-02). */
  stamina: number;
  /** Out of stamina: boost locked until stamina is back to boostRecoverStamina. */
  exhausted: boolean;
  /** Boost was applied in the last substep. */
  boosting: boolean;
  /** Size of the thrust input in the last substep, 0..1. */
  thrustLevel: number;
  /** Substeps left in the current buzz taunt and in the wait before the next (MVP-FLY-04). */
  buzzTimer: number;
  buzzCooldown: number;
  /**
   * How loud the fly is right now, 0..1: wings while flying grow with thrust; a taunt is 1.
   * Perception (M3) reads this value; the audio engine plays it.
   */
  loudness: number;
  /** Substeps spent on food in the current meal, and the wait before the next (MVP-FLY-05). */
  eatTimer: number;
  eatCooldown: number;
  /** Meals eaten this match. */
  eats: number;
  /**
   * Hunger 0..1 for the HUD (MVP-UI-01): starts at 0.7, full after 90 s, 0 after a meal.
   * Display only, so it is left out of the state hash.
   */
  hunger: number;
  /** Air velocity around the fly from moving hands, set by @hvf/hit each substep, m/s. */
  wind: V3;
  /** Substeps of strong wind felt while landed. */
  gustTimer: number;
}

/** Food points the flight system knows (from the map). */
export interface FoodPoint {
  readonly id: string;
  readonly position: readonly [number, number, number];
}

/** The hit system supplies this live frame only after a real palm contact. */
export interface PalmSurface {
  readonly id: string;
  readonly hand: {
    readonly palm: V3;
    readonly facing: V3;
    readonly fingers: V3;
    readonly phase: string;
    readonly vel: V3;
  };
  readonly half: readonly [number, number, number];
}

/** Clamp the two tangential coordinates. The signed height distinguishes front and back. */
function onPalm(surface: PalmSurface, p: V3, height: number): V3 {
  const { hand, half } = surface;
  const delta = vSub(p, hand.palm);
  const across = vCross(hand.facing, hand.fingers);
  const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));
  return v3(clamp(vDot(delta, across), half[0]), height, clamp(vDot(delta, hand.fingers), half[2]));
}

function palmPoint({ hand }: PalmSurface, local: V3): V3 {
  const across = vCross(hand.facing, hand.fingers);
  return vMad(vMad(vMad(hand.palm, across, local.x), hand.facing, local.y), hand.fingers, local.z);
}

export interface FlightSystem extends SimSystem {
  readonly params: FlyParams;
  /** Flight state of a fly agent, or undefined for other agents. */
  get(agent: AgentId): FlyState | undefined;
  /** All fly states in agent order. */
  all(): readonly FlyState[];
  /** Attach after a slow landing on one of the palm capsules (MVP-FLY-03). */
  landOnPalm(
    world: WorldState,
    fly: FlyState,
    surface: PalmSurface,
    at: V3,
    clearance: number,
    tick: number,
  ): void;
  /** Called by @hvf/hit when a strike kills the fly. */
  kill(world: WorldState, agent: AgentId, at: V3): void;
  /** Called by @hvf/hit (and grab and wave in M2) to stun the fly (MVP-FLY-06). */
  stun(world: WorldState, agent: AgentId, at: V3, velocity: V3, cause: StunCause): void;
  /** Air velocity around a fly for the next substep (MVP-HIT-06). */
  setWind(agent: AgentId, wind: V3): void;
  /** A hand closed around the fly (MVP-HIT-04): it is held at `at` until squeezed or thrown. */
  hold(world: WorldState, agent: AgentId, at: V3): void;
}

const WORLD_UP = v3(0, 1, 0);
const SKIN = 1e-6;
/** A resting fly counts as touching a surface within this distance of its sphere. */
const REST_TOLERANCE = 0.0005;
/** A flying fly that meets a surface slower than this along its normal slides instead of bouncing, m/s. */
const GRAZE_SPEED = 0.5;

function readPos(world: WorldState, agent: AgentId): V3 {
  const a = world.agents[agent];
  if (!a) throw new Error(`unknown agent ${agent}`);
  return vFromArray(a.position);
}

function writePose(world: WorldState, s: FlyState, p: V3): void {
  const a = world.agents[s.agent];
  if (!a) return;
  a.position[0] = p.x;
  a.position[1] = p.y;
  a.position[2] = p.z;
  // Basis columns: right, up, back (three.js objects look down -Z).
  const back = vScale(s.forward, -1);
  let right = vCross(s.up, back);
  if (vLen(right) < 1e-9) right = vCross(WORLD_UP, back);
  right = vNorm(right, v3(1, 0, 0));
  const up = vNorm(vCross(back, right));
  const q = quatFromBasis(right, up, back);
  for (let i = 0; i < 4; i++) a.orientation[i] = q[i] as number;
}

/** Projects v onto the plane with unit normal n. */
function onPlane(v: V3, n: V3): V3 {
  return vMad(v, n, -vDot(v, n));
}

/**
 * Flight system (substep phase, 480 Hz): semi-implicit Euler with inertia, drag, acceleration and
 * turn limits, flight assist, landing on any landable surface (walls and ceiling included),
 * crawling, take-off, bounce, stun and death. Collision with the static map uses swept spheres
 * against the map boxes, so the fly never passes through a surface at any speed.
 */
/** Hunger at match start and seconds from fed to fully hungry (same model as @hvf/ai-fly). */
export const FLY_START_HUNGER = 0.7;
export const FLY_HUNGER_FULL_SECONDS = 90;

export function createFlightSystem(
  boxes: readonly StaticBox[] = [],
  params: FlyParams = DEFAULT_FLY_PARAMS,
  food: readonly FoodPoint[] = [],
): FlightSystem {
  const states: FlyState[] = [];
  const byAgent = new Map<AgentId, FlyState>();
  // Palm transforms are owned and hashed by hands. Flight hashes the surface ID and local offset.
  const palms = new Map<string, PalmSurface>();
  const turnPerSubstep = (dt: number): number => params.maxTurnRate * dt;

  function land(
    world: WorldState,
    s: FlyState,
    p: V3,
    normal: V3,
    box: StaticBox,
    tick: number,
  ): void {
    landAt(world, s, p, normal, box.id, vFromArray(box.min), tick);
  }

  function landAt(
    world: WorldState,
    s: FlyState,
    p: V3,
    normal: V3,
    surfaceId: string,
    surfaceAt: V3,
    tick: number,
  ): void {
    s.mode = 'landed';
    s.vel = v3(0, 0, 0);
    s.normal = normal;
    s.surfaceId = surfaceId;
    s.surfaceAt = surfaceAt;
    s.up = normal;
    const f = onPlane(s.forward, normal);
    s.forward = vNorm(f, vNorm(onPlane(v3(0, 0, -1), normal), v3(1, 0, 0)));
    writePose(world, s, p);
    world.events.push({ type: 'FlyLanded', tick, fly: s.agent, surfaceId });
  }

  /** Moves a free (flying, stunned or dead) fly by v*dt with collision. */
  function moveFree(world: WorldState, s: FlyState, dt: number, tick: number): void {
    const p = readPos(world, s.agent);
    const delta = vScale(s.vel, dt);
    const hit = sweepSphere(boxes, p, delta, params.radius);
    if (!hit) {
      writePose(world, s, vAdd(p, delta));
      return;
    }
    const at = vMad(vMad(p, delta, hit.t), hit.normal, SKIN);
    if (s.species === 'housefly' && s.skillTicks > 0) {
      cancelSkill(s);
      s.vel = v3(0, 0, 0);
      writePose(world, s, at);
      return;
    }
    const speed = vLen(s.vel);
    if (s.mode === 'flying' && hit.box.landable && speed <= params.maxLandingSpeed) {
      land(world, s, at, hit.normal, hit.box, tick);
      return;
    }
    const vn = vDot(s.vel, hit.normal);
    if (s.mode === 'flying' && -vn <= GRAZE_SPEED) {
      // A graze: drop the velocity into the surface and slide along it for the rest of the
      // substep, so a fly skimming a wall or the floor keeps its speed instead of sticking.
      s.vel = vMad(s.vel, hit.normal, -vn);
      const rest = vScale(s.vel, dt * (1 - hit.t));
      const again = sweepSphere(boxes, at, rest, params.radius);
      writePose(
        world,
        s,
        again ? vMad(vMad(at, rest, again.t), again.normal, SKIN) : vAdd(at, rest),
      );
      return;
    }
    // Remove the velocity into the surface and bounce a little; keep most of the slide.
    s.vel = vMad(s.vel, hit.normal, -(1 + params.bounceRestitution) * vn);
    s.vel = vScale(s.vel, 0.8);
    if (s.mode !== 'flying' && vLen(s.vel) < params.maxLandingSpeed) {
      // A stunned or dead fly that hits a surface slowly comes to rest there.
      s.vel = v3(0, 0, 0);
      s.normal = hit.normal;
      s.surfaceId = hit.box.id;
    }
    writePose(world, s, at);
  }

  function stepFlying(world: WorldState, s: FlyState, ctx: StepContext): void {
    const a = world.agents[s.agent];
    const cmd = a ? decodeCommand(a.command) : null;
    const fly = cmd && cmd.kind === CommandKind.Fly ? cmd : null;
    const flags = fly ? fly.flags : 0;

    // Turn toward the look direction, limited by maxTurnRate.
    if (fly) {
      const look = v3(fly.look[0], fly.look[1], fly.look[2]);
      if (vLen(look) > 1e-3)
        s.forward = rotateTowards(s.forward, vNorm(look), turnPerSubstep(ctx.dt));
    }
    s.up = WORLD_UP;
    if (s.species === 'housefly' && s.skillTicks > 0) {
      s.thrustLevel = 1;
      s.boosting = false;
      moveFree(world, s, ctx.dt, ctx.tick);
      return;
    }
    let right = vCross(s.forward, WORLD_UP);
    right = vLen(right) < 1e-6 ? v3(1, 0, 0) : vNorm(right);

    const thrust = fly
      ? vClampLen(
          vAdd(
            vAdd(vScale(right, fly.thrust[0]), vScale(WORLD_UP, fly.thrust[1])),
            vScale(s.forward, fly.thrust[2]),
          ),
          1,
        )
      : v3(0, 0, 0);
    const assist = (flags & FlyFlag.AssistOff) === 0;
    // MVP-FLY-02: boost needs stamina and is locked while exhausted.
    const boost = (flags & FlyFlag.Boost) !== 0 && !s.exhausted && s.stamina > 0;
    s.thrustLevel = vLen(thrust);
    s.boosting = boost && s.thrustLevel > 0.05;
    let cap = boost ? params.maxSpeed : params.cruiseSpeed;
    // Holding the land key slows the fly so its next touch on a landable surface is a landing.
    if ((flags & FlyFlag.Land) !== 0 && cap > params.landApproachSpeed)
      cap = params.landApproachSpeed;
    const aMax = params.maxAcceleration;

    // The fly flies relative to the air: with no wind this is plain ground-relative flight.
    const w = s.wind;
    const windy = w.x !== 0 || w.y !== 0 || w.z !== 0;
    const rel = windy ? vSub(s.vel, w) : s.vel;
    const speed = vLen(rel);
    let nextRel: V3;
    if (assist) {
      // Flight assist (MVP-FLY-01): steer the air velocity straight to where the keys point, at
      // the acceleration limit. No input brakes to a hover; a turn leaves no sideways drift.
      const want = vLen(thrust) < 0.05 ? v3(0, 0, 0) : vScale(thrust, cap);
      nextRel = vAdd(rel, vClampLen(vSub(want, rel), aMax * ctx.dt));
    } else if (speed > cap) {
      // Above the cap (boost released): slow down along the motion at the maximum rate.
      const next = speed - aMax * ctx.dt;
      nextRel = vScale(rel, (next > cap ? next : cap) / speed);
    } else {
      const accel = vClampLen(vMad(vScale(thrust, aMax), rel, -params.linearDrag), aMax);
      // Projection onto the speed ball keeps |dv| <= aMax * dt (the ball is convex).
      nextRel = vClampLen(vMad(rel, accel, ctx.dt), cap);
    }
    if (windy) {
      // MVP-HIT-06: moving air drags the fly along; it takes 1/airCoupling s to follow.
      const k = params.airCoupling * ctx.dt;
      s.vel = vAdd(w, vScale(nextRel, k < 1 ? 1 - k : 0));
    } else {
      s.vel = nextRel;
    }
    moveFree(world, s, ctx.dt, ctx.tick);
  }

  /** A fly sitting on a surface that moved (a head while sitting up) moves with it. */
  function carry(world: WorldState, s: FlyState): void {
    const box = boxes.find((b) => b.id === s.surfaceId);
    if (!box) return;
    const dx = box.min[0] - s.surfaceAt.x;
    const dy = box.min[1] - s.surfaceAt.y;
    const dz = box.min[2] - s.surfaceAt.z;
    if (dx === 0 && dy === 0 && dz === 0) return;
    s.surfaceAt = v3(box.min[0], box.min[1], box.min[2]);
    writePose(world, s, vAdd(readPos(world, s.agent), v3(dx, dy, dz)));
  }

  function ridePalm(world: WorldState, s: FlyState, surface: PalmSurface): void {
    const { hand } = surface;
    s.normal = vScale(hand.facing, s.surfaceAt.y < 0 ? -1 : 1);
    s.up = s.normal;
    s.forward = vNorm(onPlane(s.forward, s.normal), hand.fingers);
    writePose(world, s, palmPoint(surface, s.surfaceAt));
  }

  function stepLanded(world: WorldState, s: FlyState, ctx: StepContext): void {
    const palm = palms.get(s.surfaceId);
    if (palm && palm.hand.phase !== 'idle') {
      // A swinging, waving or closing hand is no longer a place to sit.
      s.mode = 'flying';
      s.surfaceId = '';
      s.vel = vScale(s.normal, params.launchSpeed);
      return;
    }
    if (palm) ridePalm(world, s, palm);
    if (!palm && s.surfaceId !== '' && !boxes.some((b) => b.id === s.surfaceId)) {
      // The surface is gone (a prop broke, MVP-MAP-06): the fly is in the air.
      s.mode = 'flying';
      s.surfaceId = '';
      return;
    }
    s.gustTimer = vLen(s.wind) > params.blowOffWind ? s.gustTimer + 1 : 0;
    if (s.gustTimer >= substeps(params.blowOffSeconds, ctx.dt)) {
      // MVP-HIT-06: a lasting gust (a wave, not a slap) lifts the fly off its surface.
      s.gustTimer = 0;
      s.mode = 'flying';
      s.surfaceId = '';
      s.vel = vAdd(s.wind, vScale(s.normal, 0.2));
      moveFree(world, s, ctx.dt, ctx.tick);
      return;
    }
    const a = world.agents[s.agent];
    const cmd = a ? decodeCommand(a.command) : null;
    const fly = cmd && cmd.kind === CommandKind.Fly ? cmd : null;
    if (!fly) {
      carry(world, s);
      return;
    }
    if ((fly.flags & FlyFlag.TakeOff) !== 0) {
      s.mode = 'takeoff';
      s.timer = Math.ceil(params.takeOffCharge / ctx.dt - 1e-9);
      return;
    }
    const n = s.normal;
    const look = v3(fly.look[0], fly.look[1], fly.look[2]);
    carry(world, s);
    const lookOnPlane = onPlane(look, n);
    if (vLen(lookOnPlane) > 1e-3)
      s.forward = rotateTowards(s.forward, vNorm(lookOnPlane), turnPerSubstep(ctx.dt));
    const right = vNorm(vCross(s.forward, n), v3(1, 0, 0));
    const dir = vClampLen(vAdd(vScale(right, fly.thrust[0]), vScale(s.forward, fly.thrust[2])), 1);
    const p = readPos(world, s.agent);
    if (vLen(dir) < 1e-3) {
      writePose(world, s, p);
      return;
    }
    const step = vScale(dir, params.crawlSpeed * ctx.dt);
    // Crawling stops at any other surface in the way (a wall in a corner, a lamp on a table).
    const block = sweepSphere(boxes, p, step, params.radius, (b) => b.id !== s.surfaceId);
    let next = block ? vMad(p, step, Math.max(0, block.t - 1e-3)) : vAdd(p, step);
    if (palm) {
      s.surfaceAt = onPalm(palm, next, s.surfaceAt.y);
      writePose(world, s, palmPoint(palm, s.surfaceAt));
      return;
    }
    const box = boxes.find((b) => b.id === s.surfaceId);
    if (box) {
      // Crawling never leaves the face: clamp the tangential coordinates to the face.
      const c = [next.x, next.y, next.z];
      const nn = [n.x, n.y, n.z];
      for (let i = 0; i < 3; i++) {
        if (nn[i] !== 0) continue;
        const v = c[i] as number;
        const lo = box.min[i] as number;
        const hi = box.max[i] as number;
        c[i] = v < lo ? lo : v > hi ? hi : v;
      }
      next = v3(c[0] as number, c[1] as number, c[2] as number);
    }
    writePose(world, s, next);
  }

  function stepTakeOff(world: WorldState, s: FlyState, ctx: StepContext): void {
    const palm = palms.get(s.surfaceId);
    if (palm?.hand.phase === 'idle') ridePalm(world, s, palm);
    else if (palm) s.timer = 1;
    s.timer--;
    if (s.timer > 0) return;
    s.mode = 'flying';
    s.vel = vScale(s.normal, params.launchSpeed);
    if (palm?.hand.phase === 'idle') s.vel = vAdd(s.vel, palm.hand.vel);
    s.surfaceId = '';
    world.events.push({ type: 'FlyTookOff', tick: ctx.tick, fly: s.agent });
  }

  function stepFalling(world: WorldState, s: FlyState, ctx: StepContext): void {
    if (s.mode === 'stunned') s.timer--;
    if (s.surfaceId === '' || vLen(s.vel) > 0) {
      s.vel = vMad(s.vel, WORLD_UP, -params.gravity * ctx.dt);
      s.vel = vMad(s.vel, s.vel, -params.stunnedDrag * ctx.dt);
      s.surfaceId = '';
      moveFree(world, s, ctx.dt, ctx.tick);
    }
    if (s.mode === 'stunned' && s.timer <= 0) {
      const p = readPos(world, s.agent);
      const rest = restingFace(boxes, p, params.radius, REST_TOLERANCE, (b) => b.landable);
      if (rest && vLen(s.vel) <= params.maxLandingSpeed) {
        land(world, s, p, rest.normal, rest.box, ctx.tick);
      } else {
        s.mode = 'flying';
        s.surfaceId = '';
      }
    }
  }

  const substeps = (seconds: number, dt: number): number => Math.ceil(seconds / dt - 1e-9);

  /** Stamina, buzz, loudness and eating, after the movement of this substep. */
  function stepResources(world: WorldState, s: FlyState, ctx: StepContext): void {
    const a = world.agents[s.agent];
    const cmd = a ? decodeCommand(a.command) : null;
    const flags = cmd && cmd.kind === CommandKind.Fly ? cmd.flags : 0;
    const dt = ctx.dt;
    if (s.mode !== 'flying') {
      s.boosting = false;
      s.thrustLevel = 0;
    }

    s.hunger = Math.min(1, s.hunger + dt / FLY_HUNGER_FULL_SECONDS);

    // MVP-FLY-02 stamina.
    if (s.mode === 'flying') {
      s.stamina += s.boosting ? -params.boostStaminaPerSecond * dt : params.staminaRegenFlying * dt;
    } else if (s.mode === 'landed' || s.mode === 'takeoff') {
      s.stamina += params.staminaRegenLanded * dt;
    }
    if (s.stamina <= 0) {
      s.stamina = 0;
      s.exhausted = true;
    } else if (s.stamina > params.staminaMax) {
      s.stamina = params.staminaMax;
    }
    if (s.exhausted && s.stamina >= params.boostRecoverStamina) s.exhausted = false;

    // MVP-FLY-04 buzz taunt: 2 s loud, then 4 s before the next. Only in flight.
    if (s.buzzTimer > 0) {
      s.buzzTimer = s.mode === 'flying' ? s.buzzTimer - 1 : 0;
      if (s.buzzTimer === 0) s.buzzCooldown = substeps(params.buzzCooldownSeconds, dt);
    } else if (s.buzzCooldown > 0) {
      s.buzzCooldown--;
    } else if ((flags & FlyFlag.Buzz) !== 0 && s.mode === 'flying') {
      s.buzzTimer = substeps(params.buzzSeconds, dt);
      world.events.push({ type: 'FlyBuzzed', tick: ctx.tick, fly: s.agent });
    }
    if (s.mode === 'flying') {
      const wings = 0.25 + 0.45 * s.thrustLevel + (s.boosting ? 0.1 : 0);
      s.loudness = s.buzzTimer > 0 ? 1 : wings;
    } else {
      s.loudness = s.mode === 'takeoff' ? 0.25 : 0;
    }

    // MVP-FLY-05 eating: landed on food for eatSeconds is one meal.
    if (s.eatCooldown > 0) {
      s.eatCooldown--;
      s.eatTimer = 0;
    } else if (s.mode === 'landed') {
      const p = readPos(world, s.agent);
      const meal = food.find(
        (f) =>
          vLen(v3(p.x - f.position[0], p.y - f.position[1], p.z - f.position[2])) <=
          params.eatRadius,
      );
      if (!meal) {
        s.eatTimer = 0;
      } else if (++s.eatTimer >= substeps(params.eatSeconds, dt)) {
        s.eatTimer = 0;
        s.eats++;
        s.hunger = 0;
        s.stamina = Math.min(params.staminaMax, s.stamina + params.eatStamina);
        if (s.exhausted && s.stamina >= params.boostRecoverStamina) s.exhausted = false;
        s.eatCooldown = substeps(params.eatCooldownSeconds, dt);
        world.events.push({ type: 'FlyAte', tick: ctx.tick, fly: s.agent, foodId: meal.id });
      }
    } else {
      s.eatTimer = 0;
    }
  }

  return {
    id: 'flight',
    phase: 'flight',
    tickDivisor: 1,
    params,
    init(world) {
      for (const a of world.agents) {
        if (a.role !== 'fly') continue;
        const p = vFromArray(a.position);
        const s: FlyState = {
          ...createSkillState(a.species),
          agent: a.id,
          mode: 'flying',
          vel: v3(0, 0, 0),
          prev: p,
          forward: v3(0, 0, -1),
          up: WORLD_UP,
          normal: WORLD_UP,
          surfaceId: '',
          surfaceAt: v3(0, 0, 0),
          timer: 0,
          stunCause: 'air',
          stamina: params.staminaMax,
          exhausted: false,
          boosting: false,
          thrustLevel: 0,
          buzzTimer: 0,
          buzzCooldown: 0,
          loudness: 0,
          eatTimer: 0,
          eatCooldown: 0,
          eats: 0,
          hunger: FLY_START_HUNGER,
          wind: v3(0, 0, 0),
          gustTimer: 0,
        };
        // A fly spawned on a surface starts landed there.
        const rest = restingFace(boxes, p, params.radius, 0.003, (b) => b.landable);
        if (rest) {
          s.mode = 'landed';
          s.normal = rest.normal;
          s.up = rest.normal;
          s.surfaceId = rest.box.id;
          s.surfaceAt = v3(rest.box.min[0], rest.box.min[1], rest.box.min[2]);
          s.forward = vNorm(onPlane(v3(0, 0, -1), rest.normal), v3(1, 0, 0));
        }
        writePose(world, s, p);
        states.push(s);
        byAgent.set(a.id, s);
      }
    },
    step(world, ctx) {
      for (const s of states) {
        s.prev = readPos(world, s.agent);
        if (ctx.substep === 0) tickSkill(world, s, boxes, params.radius, params.cruiseSpeed);
        switch (s.mode) {
          case 'flying':
            stepFlying(world, s, ctx);
            break;
          case 'landed':
            stepLanded(world, s, ctx);
            break;
          case 'takeoff':
            stepTakeOff(world, s, ctx);
            break;
          case 'stunned':
          case 'dead':
            stepFalling(world, s, ctx);
            break;
          case 'caught':
            // Held in a closed hand: @hvf/hit moves it with the hand (MVP-HIT-04).
            s.vel = v3(0, 0, 0);
            break;
        }
        stepResources(world, s, ctx);
      }
    },
    hashState(h: StateHasher) {
      for (const s of states) {
        hashSkill(s, h);
        h.u32(s.agent).u32(FLY_MODES.indexOf(s.mode)).u32(s.timer).string(s.surfaceId);
        h.string(s.stunCause)
          .f64(s.stamina)
          .u32(s.exhausted ? 1 : 0)
          .u32(s.boosting ? 1 : 0);
        h.f64(s.thrustLevel).u32(s.buzzTimer).u32(s.buzzCooldown).f64(s.loudness);
        h.u32(s.eatTimer).u32(s.eatCooldown).u32(s.eats);
        h.f64(s.wind.x).f64(s.wind.y).f64(s.wind.z).u32(s.gustTimer);
        for (const v of [s.vel, s.prev, s.forward, s.up, s.normal, s.surfaceAt])
          h.f64(v.x).f64(v.y).f64(v.z);
      }
    },
    get: (agent) => byAgent.get(agent),
    all: () => states,
    landOnPalm(world, s, surface, at, clearance, tick) {
      const { hand } = surface;
      const sign = vDot(vSub(at, hand.palm), hand.facing) < 0 ? -1 : 1;
      const local = onPalm(surface, at, sign * (surface.half[1] + clearance));
      palms.set(surface.id, surface);
      landAt(
        world,
        s,
        palmPoint(surface, local),
        vScale(hand.facing, sign),
        surface.id,
        local,
        tick,
      );
      // Contact happens after the flight phase, so silence the wings before perception runs.
      s.loudness = 0;
    },
    kill(world, agent, at) {
      const s = byAgent.get(agent);
      if (!s || s.mode === 'dead') return;
      s.mode = 'dead';
      cancelSkill(s);
      s.vel = v3(0, 0, 0);
      s.surfaceId = 'squashed';
      writePose(world, s, at);
    },
    setWind(agent, wind) {
      const s = byAgent.get(agent);
      if (s) s.wind = wind;
    },
    hold(world, agent, at) {
      const s = byAgent.get(agent);
      if (!s || s.mode === 'dead') return;
      s.mode = 'caught';
      cancelSkill(s);
      s.vel = v3(0, 0, 0);
      s.surfaceId = '';
      s.timer = 0;
      writePose(world, s, at);
    },
    stun(world, agent, at, velocity, cause) {
      const s = byAgent.get(agent);
      if (!s || s.mode === 'dead') return;
      s.mode = 'stunned';
      if (s.species === 'housefly') cancelSkill(s);
      s.stunCause = cause;
      s.vel = vClampLen(velocity, 6);
      s.surfaceId = '';
      s.timer = substeps(stunSeconds(params, cause), SUBSTEP_SECONDS);
      writePose(world, s, at);
    },
  };
}
