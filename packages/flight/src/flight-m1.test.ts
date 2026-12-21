import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  FlyFlag,
  STUN_CAUSES,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SIM_HZ,
  createWorld,
  encodeCommand,
  v3,
  vFromArray,
  vLen,
  type FlyCommand,
  type SimEvent,
  type V3,
  type WorldState,
} from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  DEFAULT_FLY_PARAMS,
  createFlightSystem,
  stunSeconds,
  validateFlyParams,
  type FlightSystem,
} from './index.ts';

/** Tests for M1: stamina and boost, buzz, eating, stun, land key (spec MVP-FLY-02, 04, 05, 06). */
const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
const P = DEFAULT_FLY_PARAMS;

function cmd(c: Partial<Omit<FlyCommand, 'kind'>>): Int16Array {
  return encodeCommand({
    kind: CommandKind.Fly,
    flags: c.flags ?? 0,
    thrust: c.thrust ?? [0, 0, 0],
    look: c.look ?? [0, 0, -1],
    boost: c.boost ?? 0,
  });
}

function setup(spawn: V3): { world: WorldState; flight: FlightSystem } {
  const world = createWorld(3, [
    { role: 'fly', controller: 'ai', spawn: [spawn.x, spawn.y, spawn.z] },
  ]);
  const flight = createFlightSystem(boxes, P, BEDROOM_GRAYBOX.food);
  flight.init?.(world);
  return { world, flight };
}

function tick(world: WorldState, flight: FlightSystem): SimEvent[] {
  for (let i = 0; i < SUBSTEPS_PER_TICK; i++)
    flight.step(world, { dt: SUBSTEP_SECONDS, tick: world.tick, substep: i });
  world.tick++;
  return world.events.drain();
}

function run(world: WorldState, flight: FlightSystem, seconds: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds * SIM_HZ); i++) out.push(...tick(world, flight));
  return out;
}

const fly = (flight: FlightSystem) => {
  const s = flight.get(0);
  if (!s) throw new Error('no fly');
  return s;
};
const setCmd = (world: WorldState, c: Int16Array): void => {
  world.agents[0]?.command.set(c);
};
const pos = (world: WorldState): V3 =>
  vFromArray((world.agents[0] as { position: Float64Array }).position);

// Open air in the middle of the room, plenty of space to fly in a circle.
const AIR = v3(0, 1.4, 0.3);
/** Flies in a tight circle (radius under 0.5 m) so the fly never reaches a wall. */
function circle(world: WorldState, flight: FlightSystem, seconds: number, flags: number): void {
  for (let i = 0; i < Math.round(seconds * SIM_HZ); i++) {
    const a = (i / SIM_HZ) * 6;
    setCmd(world, cmd({ flags, thrust: [0, 0, 1], look: [Math.sin(a), 0, -Math.cos(a)] }));
    tick(world, flight);
  }
}

describe('MVP-FLY-02 boost and stamina', () => {
  it('starts full and spends 40 per second of boost', () => {
    const { world, flight } = setup(AIR);
    expect(fly(flight).stamina).toBe(100);
    circle(world, flight, 1, FlyFlag.Boost);
    expect(fly(flight).stamina).toBeCloseTo(60, 6);
  });

  it('cruises at 1.5 m/s without boost and reaches 2.5 m/s with it', () => {
    const { world, flight } = setup(AIR);
    let top = 0;
    for (let i = 0; i < SIM_HZ; i++) {
      setCmd(world, cmd({ thrust: [0, 0, 1], look: [0, 0, 1] }));
      tick(world, flight);
      top = Math.max(top, vLen(fly(flight).vel));
    }
    expect(top).toBeLessThanOrEqual(P.cruiseSpeed + 1e-9);
    expect(top).toBeGreaterThan(P.cruiseSpeed - 0.01);
    const b = setup(v3(0, 1.4, 1.5));
    top = 0;
    for (let i = 0; i < SIM_HZ; i++) {
      setCmd(b.world, cmd({ flags: FlyFlag.Boost, thrust: [0, 0, 1], look: [0, 0, -1] }));
      tick(b.world, b.flight);
      top = Math.max(top, vLen(fly(b.flight).vel));
    }
    expect(top).toBeGreaterThan(P.maxSpeed - 0.01);
    expect(top).toBeLessThanOrEqual(P.maxSpeed + 1e-9);
  });

  it('runs out after 2.5 s of boost and locks boost until stamina is back to 30', () => {
    const { world, flight } = setup(AIR);
    circle(world, flight, 2.5 + 1 / SIM_HZ, FlyFlag.Boost);
    const s = fly(flight);
    // Empty at 2.5 s; the last substeps of the extra tick already regenerate at 5/s.
    expect(s.stamina).toBeLessThan(0.05);
    expect(s.exhausted).toBe(true);
    // Holding boost while exhausted: no boost, cruise regen 5/s. 30 needs 6 s.
    circle(world, flight, 5.9, FlyFlag.Boost);
    expect(s.exhausted).toBe(true);
    expect(s.boosting).toBe(false);
    expect(vLen(s.vel)).toBeLessThanOrEqual(P.cruiseSpeed + 1e-9);
    circle(world, flight, 0.2, FlyFlag.Boost);
    expect(s.exhausted).toBe(false);
  });

  it('regains 5 per second flying without boost and 15 per second landed', () => {
    const { world, flight } = setup(AIR);
    circle(world, flight, 2, FlyFlag.Boost); // 100 - 80 = 20
    circle(world, flight, 2, 0); // +10
    expect(fly(flight).stamina).toBeCloseTo(30, 6);
    const landed = setup(v3(1.15, 0.55 + P.radius, -1.8));
    const s = fly(landed.flight);
    expect(s.mode).toBe('landed');
    s.stamina = 10;
    run(landed.world, landed.flight, 2);
    expect(s.stamina).toBeCloseTo(40, 6);
  });
});

describe('MVP-FLY-04 buzz', () => {
  it('wings are always heard in flight and grow with thrust', () => {
    const { world, flight } = setup(AIR);
    setCmd(world, cmd({}));
    tick(world, flight);
    const idle = fly(flight).loudness;
    setCmd(world, cmd({ thrust: [0, 0, 1], look: [0, 0, 1] }));
    tick(world, flight);
    const full = fly(flight).loudness;
    expect(idle).toBeGreaterThan(0);
    expect(full).toBeGreaterThan(idle);
    expect(full).toBeLessThan(1);
  });

  it('a taunt is loudness 1 for 2 s, then waits 4 s before the next', () => {
    const { world, flight } = setup(AIR);
    setCmd(world, cmd({ flags: FlyFlag.Buzz }));
    const events = run(world, flight, 1.99);
    expect(events.filter((e) => e.type === 'FlyBuzzed')).toHaveLength(1);
    expect(fly(flight).loudness).toBe(1);
    run(world, flight, 0.02);
    expect(fly(flight).loudness).toBeLessThan(1);
    // Holding the key: the next taunt starts after the 4 s wait, not before.
    const wait = run(world, flight, 3.98);
    expect(wait.filter((e) => e.type === 'FlyBuzzed')).toHaveLength(0);
    const next = run(world, flight, 0.05);
    expect(next.filter((e) => e.type === 'FlyBuzzed')).toHaveLength(1);
  });

  it('a landed fly is silent and cannot taunt', () => {
    const { world, flight } = setup(v3(1.15, 0.55 + P.radius, -1.8));
    setCmd(world, cmd({ flags: FlyFlag.Buzz }));
    const events = run(world, flight, 1);
    expect(events.some((e) => e.type === 'FlyBuzzed')).toBe(false);
    expect(fly(flight).loudness).toBe(0);
  });
});

describe('MVP-FLY-05 eating', () => {
  // On top of the soda glass on the left nightstand.
  const ON_SODA = v3(-1.18, 0.67 + P.radius, -1.78);

  it('2 s landed on the soda is one meal: +30 stamina, then a 10 s wait', () => {
    const { world, flight } = setup(ON_SODA);
    const s = fly(flight);
    expect(s.mode).toBe('landed');
    expect(s.surfaceId).toBe('soda-glass');
    s.stamina = 20;
    const first = run(world, flight, 1.99);
    expect(first.some((e) => e.type === 'FlyAte')).toBe(false);
    const meal = run(world, flight, 0.02);
    expect(meal.filter((e) => e.type === 'FlyAte')).toEqual([
      expect.objectContaining({ type: 'FlyAte', foodId: 'soda' }),
    ]);
    expect(s.eats).toBe(1);
    // 20 + 15/s landed regen over the 241 ticks run so far + 30 for the meal.
    expect(s.stamina).toBeCloseTo(20 + 15 * (241 / SIM_HZ) + 30, 6);
    const wait = run(world, flight, 9.9);
    expect(wait.some((e) => e.type === 'FlyAte')).toBe(false);
    const second = run(world, flight, 2.2);
    expect(second.filter((e) => e.type === 'FlyAte')).toHaveLength(1);
    expect(s.eats).toBe(2);
  });

  it('hunger starts at 0.7, rises to full in 90 s and a meal resets it (MVP-UI-01)', () => {
    const { world, flight } = setup(ON_SODA);
    const s = fly(flight);
    expect(s.hunger).toBe(0.7);
    run(world, flight, 1.99);
    expect(s.hunger).toBeCloseTo(0.7 + 1.99 / 90, 3);
    run(world, flight, 0.02);
    expect(s.eats).toBe(1);
    expect(s.hunger).toBeLessThan(0.01);
    run(world, flight, 9);
    expect(s.hunger).toBeCloseTo(9 / 90, 2);
    s.hunger = 0.99;
    run(world, flight, 2);
    expect(s.hunger).toBeLessThanOrEqual(1);
  });

  it('no meal away from food or when the fly leaves before 2 s', () => {
    const far = setup(v3(1.15, 0.55 + P.radius, -1.8)); // right nightstand, no food
    expect(run(far.world, far.flight, 3).some((e) => e.type === 'FlyAte')).toBe(false);
    const { world, flight } = setup(ON_SODA);
    run(world, flight, 1.5);
    setCmd(world, cmd({ flags: FlyFlag.TakeOff }));
    const events = run(world, flight, 1);
    expect(events.some((e) => e.type === 'FlyAte')).toBe(false);
    expect(fly(flight).eats).toBe(0);
  });
});

describe('MVP-FLY-06 stun', () => {
  it('lasts the set time for each cause, falls slowly, and gives control back', () => {
    for (const cause of STUN_CAUSES) {
      const { world, flight } = setup(v3(0, 2.2, 0.3));
      setCmd(world, cmd({ thrust: [0, 1, 0] }));
      flight.stun(world, 0, pos(world), v3(0, 0, 0), cause);
      const s = fly(flight);
      const seconds = stunSeconds(P, cause);
      expect(seconds).toBeGreaterThanOrEqual(1.5);
      expect(seconds).toBeLessThanOrEqual(4);
      let maxFall = 0;
      let ticks = 0;
      while (s.mode === 'stunned') {
        tick(world, flight);
        ticks++;
        maxFall = Math.max(maxFall, -s.vel.y);
        // Thrust input is ignored while stunned: the fly never rises.
        expect(s.vel.y).toBeLessThanOrEqual(1e-12);
        if (ticks > 10 * SIM_HZ) break;
      }
      expect(ticks / SIM_HZ).toBeCloseTo(seconds, 1);
      // Slow fall: terminal speed g / stunnedDrag, about 1.2 m/s.
      expect(maxFall).toBeLessThanOrEqual(P.gravity / P.stunnedDrag + 1e-6);
      expect(maxFall).toBeGreaterThan(0.5);
      // It ends flying, or landed where it came to rest; either way control is back.
      expect(['flying', 'landed']).toContain(s.mode);
      const y0 = pos(world).y;
      setCmd(world, cmd({ flags: FlyFlag.TakeOff, thrust: [0, 1, 0] }));
      run(world, flight, 0.5);
      expect(pos(world).y - y0).toBeGreaterThan(0.1);
    }
  });

  it('rejects stun lengths outside 1.5 to 4 s', () => {
    expect(validateStun(1)).toContain('stun soft must last 1.5 to 4 s');
  });
});

function validateStun(seconds: number): string[] {
  return validateFlyParams({ ...P, stunSoftSeconds: seconds });
}

describe('land key', () => {
  it('holding E slows the fly so touching a wall at full thrust lands it', () => {
    const { world, flight } = setup(v3(0, 1.4, -1.5));
    const s = fly(flight);
    let landed: SimEvent | undefined;
    for (let i = 0; i < 3 * SIM_HZ && !landed; i++) {
      setCmd(
        world,
        cmd({ flags: FlyFlag.Land | FlyFlag.Boost, thrust: [0, 0, 1], look: [0, 0, -1] }),
      );
      landed = tick(world, flight).find((e) => e.type === 'FlyLanded');
      expect(vLen(s.vel)).toBeLessThanOrEqual(P.landApproachSpeed + 1e-9);
    }
    // The first touch is the landing: the wall is reached in one straight approach.
    expect(landed).toMatchObject({ surfaceId: 'wall-north' });
    expect(pos(world).z).toBeCloseTo(-2 + P.radius, 4);
  });
});
