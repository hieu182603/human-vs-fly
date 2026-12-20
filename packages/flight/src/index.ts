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
  type AgentId,
  type StateHasher,
  type StaticBox,
  type StepContext,
  type SimSystem,
  type V3,
  type WorldState,
} from '@hvf/core';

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
};

export function validateFlyParams(p: FlyParams): string[] {
  const errors: string[] = [];
  for (const [key, value] of Object.entries(p)) {
    if (!Number.isFinite(value) || value <= 0) errors.push(`${key} must be a positive number`);
  }
  if (p.maxLandingSpeed >= p.maxSpeed) errors.push('maxLandingSpeed must be below maxSpeed');
  if (p.cruiseSpeed > p.maxSpeed) errors.push('cruiseSpeed must not exceed maxSpeed');
  if (p.bounceRestitution >= 1) errors.push('bounceRestitution must be below 1');
  return errors;
}

export const FLY_MODES = ['flying', 'landed', 'takeoff', 'stunned', 'dead'] as const;
export type FlyMode = (typeof FLY_MODES)[number];

export interface FlyState {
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
  /** Substeps left in take-off charge or stun. */
  timer: number;
}

export interface FlightSystem extends SimSystem {
  readonly params: FlyParams;
  /** Flight state of a fly agent, or undefined for other agents. */
  get(agent: AgentId): FlyState | undefined;
  /** All fly states in agent order. */
  all(): readonly FlyState[];
  /** Called by @hvf/hit when a strike kills the fly. */
  kill(world: WorldState, agent: AgentId, at: V3): void;
  /** Called by @hvf/hit when a strike knocks the fly away without killing it (MVP-FLY-06). */
  stun(world: WorldState, agent: AgentId, at: V3, velocity: V3, seconds: number): void;
}

const WORLD_UP = v3(0, 1, 0);
const SKIN = 1e-6;
/** A resting fly counts as touching a surface within this distance of its sphere. */
const REST_TOLERANCE = 0.0005;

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
export function createFlightSystem(
  boxes: readonly StaticBox[] = [],
  params: FlyParams = DEFAULT_FLY_PARAMS,
): FlightSystem {
  const states: FlyState[] = [];
  const byAgent = new Map<AgentId, FlyState>();
  const turnPerSubstep = (dt: number): number => params.maxTurnRate * dt;

  function land(
    world: WorldState,
    s: FlyState,
    p: V3,
    normal: V3,
    box: StaticBox,
    tick: number,
  ): void {
    s.mode = 'landed';
    s.vel = v3(0, 0, 0);
    s.normal = normal;
    s.surfaceId = box.id;
    s.up = normal;
    const f = onPlane(s.forward, normal);
    s.forward = vNorm(f, vNorm(onPlane(v3(0, 0, -1), normal), v3(1, 0, 0)));
    writePose(world, s, p);
    world.events.push({ type: 'FlyLanded', tick, fly: s.agent, surfaceId: box.id });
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
    const speed = vLen(s.vel);
    if (s.mode === 'flying' && hit.box.landable && speed <= params.maxLandingSpeed) {
      land(world, s, at, hit.normal, hit.box, tick);
      return;
    }
    const vn = vDot(s.vel, hit.normal);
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
    const boost = (flags & FlyFlag.Boost) !== 0;
    const cap = boost ? params.maxSpeed : params.cruiseSpeed;
    const aMax = params.maxAcceleration;

    let accel = vScale(thrust, aMax);
    if (assist && vLen(thrust) < 0.05) {
      // Flight assist: with no input, brake to a hover (MVP-FLY-01).
      accel = vScale(s.vel, -1 / ctx.dt);
    }
    accel = vMad(accel, s.vel, -params.linearDrag);
    accel = vClampLen(accel, aMax);

    const speed = vLen(s.vel);
    if (speed > cap) {
      // Above the cap (boost released): slow down along the motion at the maximum rate.
      const next = speed - aMax * ctx.dt;
      s.vel = vScale(s.vel, (next > cap ? next : cap) / speed);
    } else {
      // Projection onto the speed ball keeps |dv| <= aMax * dt (the ball is convex).
      s.vel = vClampLen(vMad(s.vel, accel, ctx.dt), cap);
    }
    moveFree(world, s, ctx.dt, ctx.tick);
  }

  function stepLanded(world: WorldState, s: FlyState, ctx: StepContext): void {
    const a = world.agents[s.agent];
    const cmd = a ? decodeCommand(a.command) : null;
    const fly = cmd && cmd.kind === CommandKind.Fly ? cmd : null;
    if (!fly) return;
    if ((fly.flags & FlyFlag.TakeOff) !== 0) {
      s.mode = 'takeoff';
      s.timer = Math.ceil(params.takeOffCharge / ctx.dt - 1e-9);
      return;
    }
    const n = s.normal;
    const look = v3(fly.look[0], fly.look[1], fly.look[2]);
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
    let next = vMad(p, dir, params.crawlSpeed * ctx.dt);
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
    s.timer--;
    if (s.timer > 0) return;
    s.mode = 'flying';
    s.vel = vScale(s.normal, params.launchSpeed);
    s.surfaceId = '';
    world.events.push({ type: 'FlyTookOff', tick: ctx.tick, fly: s.agent });
  }

  function stepFalling(world: WorldState, s: FlyState, ctx: StepContext): void {
    if (s.mode === 'stunned') s.timer--;
    if (s.surfaceId === '' || vLen(s.vel) > 0) {
      s.vel = vMad(s.vel, WORLD_UP, -params.gravity * ctx.dt);
      s.vel = vMad(s.vel, s.vel, -params.linearDrag * ctx.dt);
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
          agent: a.id,
          mode: 'flying',
          vel: v3(0, 0, 0),
          prev: p,
          forward: v3(0, 0, -1),
          up: WORLD_UP,
          normal: WORLD_UP,
          surfaceId: '',
          timer: 0,
        };
        // A fly spawned on a surface starts landed there.
        const rest = restingFace(boxes, p, params.radius, 0.003, (b) => b.landable);
        if (rest) {
          s.mode = 'landed';
          s.normal = rest.normal;
          s.up = rest.normal;
          s.surfaceId = rest.box.id;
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
        }
      }
    },
    hashState(h: StateHasher) {
      for (const s of states) {
        h.u32(s.agent).u32(FLY_MODES.indexOf(s.mode)).u32(s.timer).string(s.surfaceId);
        for (const v of [s.vel, s.prev, s.forward, s.up, s.normal]) h.f64(v.x).f64(v.y).f64(v.z);
      }
    },
    get: (agent) => byAgent.get(agent),
    all: () => states,
    kill(world, agent, at) {
      const s = byAgent.get(agent);
      if (!s || s.mode === 'dead') return;
      s.mode = 'dead';
      s.vel = v3(0, 0, 0);
      s.surfaceId = 'squashed';
      writePose(world, s, at);
    },
    stun(world, agent, at, velocity, seconds) {
      const s = byAgent.get(agent);
      if (!s || s.mode === 'dead') return;
      s.mode = 'stunned';
      s.vel = vClampLen(velocity, 6);
      s.surfaceId = '';
      s.timer = Math.ceil(seconds / SUBSTEP_SECONDS - 1e-9);
      writePose(world, s, at);
    },
  };
}
