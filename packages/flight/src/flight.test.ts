import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  FlyFlag,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SeededRng,
  StateHasher,
  TICK_SECONDS,
  createWorld,
  encodeCommand,
  pointBoxDistance,
  v3,
  vDist,
  vFromArray,
  vLen,
  vSub,
  type FlyCommand,
  type SimEvent,
  type V3,
  type WorldState,
} from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  DEFAULT_FLY_PARAMS,
  createFlightSystem,
  validateFlyParams,
  type FlightSystem,
} from './index.ts';

const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
const P = DEFAULT_FLY_PARAMS;

function flyCommand(c: Partial<Omit<FlyCommand, 'kind'>>): Int16Array {
  return encodeCommand({
    kind: CommandKind.Fly,
    flags: c.flags ?? 0,
    thrust: c.thrust ?? [0, 0, 0],
    look: c.look ?? [0, 0, -1],
    boost: c.boost ?? 0,
  });
}

function setup(spawn: V3): { world: WorldState; flight: FlightSystem } {
  const world = createWorld(7, [
    { role: 'fly', controller: 'ai', spawn: [spawn.x, spawn.y, spawn.z] },
  ]);
  const flight = createFlightSystem(boxes);
  flight.init?.(world);
  return { world, flight };
}

/** Runs one 120 Hz tick of the flight system (4 substeps) and returns the events. */
function tick(world: WorldState, flight: FlightSystem, onSubstep?: () => void): SimEvent[] {
  for (let i = 0; i < SUBSTEPS_PER_TICK; i++) {
    flight.step(world, { dt: SUBSTEP_SECONDS, tick: world.tick, substep: i });
    onSubstep?.();
  }
  world.tick++;
  return world.events.drain();
}

const pos = (world: WorldState): V3 =>
  vFromArray((world.agents[0] as { position: Float64Array }).position);

describe('fly params', () => {
  it('defaults are valid and use the 4 mm fly radius from the GDD', () => {
    expect(validateFlyParams(DEFAULT_FLY_PARAMS)).toEqual([]);
    expect(DEFAULT_FLY_PARAMS.radius).toBe(0.004);
  });

  it('rejects non-positive values and a landing speed above top speed', () => {
    const errors = validateFlyParams({ ...DEFAULT_FLY_PARAMS, mass: 0, maxLandingSpeed: 9 });
    expect(errors).toContain('mass must be a positive number');
    expect(errors).toContain('maxLandingSpeed must be below maxSpeed');
  });

  it('registers in the flight substep phase', () => {
    expect(createFlightSystem().phase).toBe('flight');
  });
});

describe('MVP-FLY-01 flight model', () => {
  it('never exceeds top speed or acceleration and never enters a surface in 10,000 random ticks', () => {
    const { world, flight } = setup(v3(0, 1.4, 0.8));
    const rng = new SeededRng(2026);
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    let maxSpeed = 0;
    let maxAccel = 0;
    let checked = 0;
    let minClearance = Infinity;
    let prevVel = s.vel;
    let prevPos = pos(world);
    let prevMode = s.mode;
    for (let t = 0; t < 10_000; t++) {
      if (t % 30 === 0) {
        const r = (): number => rng.nextFloat() * 2 - 1;
        let flags = 0;
        if (rng.nextFloat() < 0.4) flags |= FlyFlag.Boost;
        if (rng.nextFloat() < 0.3) flags |= FlyFlag.AssistOff;
        if (rng.nextFloat() < 0.3) flags |= FlyFlag.TakeOff;
        world.agents[0]?.command.set(
          flyCommand({ flags, thrust: [r(), r(), r()], look: [r(), r(), r()] }),
        );
      }
      tick(world, flight, () => {
        const p = pos(world);
        for (const b of boxes) minClearance = Math.min(minClearance, pointBoxDistance(b, p));
        if (s.mode === 'flying' && prevMode === 'flying') {
          // Only substeps without a collision: there the position follows the new velocity and
          // the fly is clear of every surface (sliding along one is a contact force, not thrust).
          const touching = boxes.some((b) => pointBoxDistance(b, p) < P.radius + 1e-5);
          const expected = {
            x: prevPos.x + s.vel.x * SUBSTEP_SECONDS,
            y: prevPos.y + s.vel.y * SUBSTEP_SECONDS,
            z: prevPos.z + s.vel.z * SUBSTEP_SECONDS,
          };
          if (!touching && vDist(expected, p) < 1e-12) {
            maxSpeed = Math.max(maxSpeed, vLen(s.vel));
            maxAccel = Math.max(maxAccel, vLen(vSub(s.vel, prevVel)) / SUBSTEP_SECONDS);
            checked++;
          }
        }
        prevVel = s.vel;
        prevPos = p;
        prevMode = s.mode;
      });
    }
    expect(checked).toBeGreaterThan(10_000);
    expect(maxSpeed).toBeLessThanOrEqual(P.maxSpeed * (1 + 1e-12));
    expect(maxSpeed).toBeGreaterThan(P.cruiseSpeed); // boost was really used
    expect(maxAccel).toBeLessThanOrEqual(P.maxAcceleration * (1 + 1e-9));
    expect(minClearance).toBeGreaterThanOrEqual(P.radius - 1e-9);
  });

  it('limits the turn rate to maxTurnRate', () => {
    const { world, flight } = setup(v3(0, 1.4, 0.8));
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    world.agents[0]?.command.set(flyCommand({ look: [0, 0, 1] })); // turn around
    let maxStep = 0;
    let prev = s.forward;
    tick(world, flight, () => {
      const dot = prev.x * s.forward.x + prev.y * s.forward.y + prev.z * s.forward.z;
      maxStep = Math.max(maxStep, Math.acos(Math.min(1, Math.max(-1, dot))));
      prev = s.forward;
    });
    expect(maxStep).toBeGreaterThan(0);
    expect(maxStep).toBeLessThanOrEqual(P.maxTurnRate * SUBSTEP_SECONDS + 1e-6);
  });

  it('flight assist brakes to a hover when there is no input; without it only drag slows the fly', () => {
    for (const assistOff of [false, true]) {
      const { world, flight } = setup(v3(0, 1.4, 0.8));
      const s = flight.get(0);
      if (!s) throw new Error('no fly state');
      world.agents[0]?.command.set(flyCommand({ thrust: [0, 0, 1], look: [1, 0, 0] }));
      for (let t = 0; t < 30; t++) tick(world, flight);
      expect(vLen(s.vel)).toBeGreaterThan(1);
      world.agents[0]?.command.set(
        flyCommand({ flags: assistOff ? FlyFlag.AssistOff : 0, look: [1, 0, 0] }),
      );
      for (let t = 0; t < Math.round(0.15 / TICK_SECONDS); t++) tick(world, flight);
      if (assistOff) expect(vLen(s.vel)).toBeGreaterThan(0.5);
      else expect(vLen(s.vel)).toBeLessThan(1e-6);
    }
  });

  it('flight assist steers the velocity onto the new heading after a turn, with no sideways drift', () => {
    for (const assistOff of [false, true]) {
      const { world, flight } = setup(v3(0, 1.4, 0.5));
      const s = flight.get(0);
      if (!s) throw new Error('no fly state');
      const flags = assistOff ? FlyFlag.AssistOff : 0;
      world.agents[0]?.command.set(flyCommand({ flags, thrust: [0, 0, 1], look: [1, 0, 0] }));
      for (let t = 0; t < 30; t++) tick(world, flight);
      expect(s.vel.x).toBeGreaterThan(1.4);
      // Turn 90 degrees and keep flying forward for 0.15 s.
      world.agents[0]?.command.set(flyCommand({ flags, thrust: [0, 0, 1], look: [0, 0, -1] }));
      for (let t = 0; t < Math.round(0.15 / TICK_SECONDS); t++) tick(world, flight);
      if (assistOff) expect(Math.abs(s.vel.x)).toBeGreaterThan(0.3);
      else {
        expect(Math.abs(s.vel.x)).toBeLessThan(1e-6);
        expect(s.vel.z).toBeCloseTo(-P.cruiseSpeed, 6);
      }
    }
  });

  it('slides along a surface it grazes instead of sticking to it', () => {
    const { world, flight } = setup(v3(0, 0.05, 1));
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    // Fly forward and down into the floor, faster than a landing.
    world.agents[0]?.command.set(flyCommand({ thrust: [0, -0.6, 1], look: [0, 0, -1] }));
    for (let t = 0; t < Math.round(0.4 / TICK_SECONDS); t++) tick(world, flight);
    expect(s.mode).toBe('flying');
    expect(pos(world).y).toBeCloseTo(P.radius, 3);
    expect(-s.vel.z).toBeGreaterThan(1);
    expect(pos(world).z).toBeLessThan(1 - 0.3);
  });
});

describe('MVP-FLY-03 landing, crawling and take-off', () => {
  /** Approach a surface point along -normal at `speed` with no thrust; return whether it landed. */
  function approach(target: V3, normal: V3, speed: number): boolean {
    const start = v3(
      target.x + normal.x * 0.02,
      target.y + normal.y * 0.02,
      target.z + normal.z * 0.02,
    );
    const { world, flight } = setup(start);
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    // Test fixture: start with the approach velocity and no input (assist off so it keeps it).
    s.vel = v3(-normal.x * speed, -normal.y * speed, -normal.z * speed);
    world.agents[0]?.command.set(flyCommand({ flags: FlyFlag.AssistOff }));
    for (let t = 0; t < 120 && s.mode === 'flying'; t++) tick(world, flight);
    return s.mode === 'landed';
  }

  const targets: { name: string; point: (r: SeededRng) => V3; normal: V3 }[] = [
    {
      name: 'nightstand top',
      point: (r) => v3(1.1 + r.nextFloat() * 0.28, 0.55 + P.radius, -1.75 + r.nextFloat() * 0.18),
      normal: v3(0, 1, 0),
    },
    {
      name: 'north wall',
      point: (r) => v3(-0.7 + r.nextFloat() * 1.4, 1.2 + r.nextFloat(), -2 + P.radius),
      normal: v3(0, 0, 1),
    },
    {
      name: 'ceiling',
      point: (r) => v3(-1 + r.nextFloat() * 0.6, 2.7 - P.radius, 0.5 + r.nextFloat()),
      normal: v3(0, -1, 0),
    },
    {
      name: 'east wall',
      point: (r) =>
        v3(BEDROOM_GRAYBOX.bounds.max[0] - P.radius, 1 + r.nextFloat(), 1 + r.nextFloat() * 0.5),
      normal: v3(-1, 0, 0),
    },
  ];

  it('lands 100% at 0.3 m/s and 0% at 1 m/s on tables, walls and the ceiling', () => {
    const rng = new SeededRng(11);
    for (const target of targets) {
      for (let i = 0; i < 50; i++) {
        const p = target.point(rng);
        expect(approach(p, target.normal, 0.3), `${target.name} at 0.3 m/s`).toBe(true);
        expect(approach(p, target.normal, 1), `${target.name} at 1 m/s`).toBe(false);
      }
    }
  });

  it('starts landed when spawned on a surface and takes off after the 30 ms charge', () => {
    const { world, flight } = setup(v3(1.15, 0.55 + P.radius, -1.8));
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    expect(s.mode).toBe('landed');
    expect(s.surfaceId).toBe('nightstand-right');
    world.agents[0]?.command.set(flyCommand({ flags: FlyFlag.TakeOff }));
    let substeps = 0;
    let tookOffAt = -1;
    for (let t = 0; t < 10 && tookOffAt < 0; t++) {
      tick(world, flight, () => {
        substeps++;
        if (s.mode === 'flying' && tookOffAt < 0) tookOffAt = substeps;
      });
    }
    // The first substep starts the charge; then 15 substeps of 1/480 s make the 30 ms.
    expect(tookOffAt).toBe(1 + Math.ceil(P.takeOffCharge / SUBSTEP_SECONDS - 1e-9));
    expect(s.vel.y).toBeCloseTo(P.launchSpeed, 9);
  });

  it('crawls at 3 cm/s and never leaves the surface it sits on', () => {
    const { world, flight } = setup(v3(1.15, 0.55 + P.radius, -1.8));
    const s = flight.get(0);
    if (!s) throw new Error('no fly state');
    world.agents[0]?.command.set(flyCommand({ thrust: [0, 0, 1], look: [1, -0.2, 0.3] }));
    let maxStep = 0;
    let prev = pos(world);
    let off = 0;
    for (let t = 0; t < 120 * 30; t++) {
      tick(world, flight, () => {
        const p = pos(world);
        maxStep = Math.max(maxStep, vDist(prev, p));
        prev = p;
        const onFace =
          Math.abs(p.y - (0.55 + P.radius)) < 1e-12 &&
          p.x >= 0.9 &&
          p.x <= 1.4 &&
          p.z >= -2 &&
          p.z <= -1.55;
        if (!onFace) off++;
      });
    }
    expect(off).toBe(0);
    expect(s.mode).toBe('landed');
    expect(maxStep / SUBSTEP_SECONDS).toBeLessThanOrEqual(P.crawlSpeed + 1e-9);
    expect(maxStep).toBeGreaterThan(0);
  });
});

describe('flight determinism', () => {
  it('same seed and commands give the same flight state hash', () => {
    const run = (): number => {
      const { world, flight } = setup(v3(0, 1.4, 0.8));
      const rng = new SeededRng(5);
      for (let t = 0; t < 2400; t++) {
        if (t % 12 === 0) {
          const r = (): number => rng.nextFloat() * 2 - 1;
          world.agents[0]?.command.set(
            flyCommand({ flags: FlyFlag.Boost, thrust: [r(), r(), r()], look: [r(), r(), r()] }),
          );
        }
        tick(world, flight);
      }
      const h = new StateHasher();
      flight.hashState?.(h);
      return h.digest();
    };
    expect(run()).toBe(run());
  });
});
