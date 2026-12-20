import { describe, expect, it } from 'vitest';
import {
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  StateHasher,
  createWorld,
  v3,
  type StaticBox,
  type WorldState,
} from '@hvf/core';
import type { FoodPoint } from '@hvf/flight';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  createPropsSystem,
  createPropsWorld,
  loadRapier,
  type PropState,
  type PropsSystem,
  type Pusher,
} from '@hvf/props';
import { createSpillSystem, isOnItsSide } from './spill.ts';

const map = BEDROOM_GRAYBOX;
const glassDef = map.props.find((p) => p.kind === 'glass');
const glassFood = map.food.find((f) => f.prop === glassDef?.id);

function liveFood(): FoodPoint[] {
  return map.food.map((f) => ({ id: f.id, position: f.position }));
}

/** A props system stand-in whose single glass we tilt, break or leave alone by hand. */
function fakeProps(): { system: PropsSystem; glass: PropState } {
  if (!glassDef) throw new Error('no glass in the map');
  const glass: PropState = {
    def: glassDef,
    broken: false,
    disturbed: false,
    position: v3(-1.18, 0.61, -1.78),
    rotation: [0, 0, 0, 1],
  };
  return {
    glass,
    system: {
      id: 'props',
      phase: 'props',
      tickDivisor: 1,
      step() {},
      states: () => [glass],
      isBroken: () => glass.broken,
    },
  };
}

function world(): WorldState {
  return createWorld(1, [{ role: 'fly', controller: 'ai', spawn: [0, 2, 0] }]);
}

describe('MVP-MAP-05 the spilled glass', () => {
  it('the map has a glass with soda as food', () => {
    expect(glassDef).toBeDefined();
    expect(glassFood).toBeDefined();
  });

  it('tilt past 60 degrees counts as lying on its side', () => {
    const half = Math.SQRT1_2;
    expect(isOnItsSide([0, 0, 0, 1])).toBe(false);
    expect(isOnItsSide([0, 0, Math.sin(0.2), Math.cos(0.2)])).toBe(false);
    expect(isOnItsSide([0, 0, half, half])).toBe(true);
    expect(isOnItsSide([half, 0, 0, half])).toBe(true);
  });

  it('a standing glass leaves the soda where it is', () => {
    const { system } = fakeProps();
    const food = liveFood();
    const spill = createSpillSystem(map, system, toStaticBoxes(map), food);
    const w = world();
    for (let i = 0; i < 100; i++) spill.step(w, { dt: 1 / 120, tick: i, substep: 0 });
    expect(food.map((f) => f.id)).toEqual(map.food.map((f) => f.id));
    expect(spill.puddles).toHaveLength(0);
  });

  it('a glass that tips over turns its soda into a puddle on the surface below', () => {
    const { system, glass } = fakeProps();
    const food = liveFood();
    const boxes = toStaticBoxes(map);
    const spill = createSpillSystem(map, system, boxes, food);
    const w = world();
    glass.disturbed = true;
    glass.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    glass.position = v3(-1.18, 0.57, -1.78);
    w.tick = 77;
    spill.step(w, { dt: 1 / 120, tick: 77, substep: 0 });
    expect(food.find((f) => f.id === glassFood?.id)).toBeUndefined();
    const puddle = food.find((f) => f.id.startsWith('spill:'));
    expect(puddle).toBeDefined();
    expect(spill.puddles).toHaveLength(1);
    expect(spill.puddles[0]?.tick).toBe(77);
    // The drink runs onto the nightstand top it stood on (0.55) rather than into the air.
    const y = puddle?.position[1] as number;
    expect(y).toBeGreaterThan(0.54);
    expect(y).toBeLessThan(0.6);
    // Once spilled it is spilled: nothing more happens.
    for (let i = 0; i < 20; i++) spill.step(w, { dt: 1 / 120, tick: 78 + i, substep: 0 });
    expect(spill.puddles).toHaveLength(1);
    expect(food.filter((f) => f.id.startsWith('spill:'))).toHaveLength(1);
  });

  it('a glass that breaks in the air lets the soda fall to the floor', () => {
    const { system, glass } = fakeProps();
    const food = liveFood();
    const spill = createSpillSystem(map, system, toStaticBoxes(map), food);
    glass.broken = true;
    glass.position = v3(-1.0, 0.9, -1.0);
    spill.step(world(), { dt: 1 / 120, tick: 1, substep: 0 });
    const puddle = spill.puddles[0];
    expect(puddle).toBeDefined();
    expect(puddle?.position[1]).toBeLessThan(0.02);
  });

  it('the puddle joins the state hash', () => {
    const run = (tip: boolean): number => {
      const { system, glass } = fakeProps();
      const spill = createSpillSystem(map, system, toStaticBoxes(map), liveFood());
      if (tip) {
        glass.disturbed = true;
        glass.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
      }
      spill.step(world(), { dt: 1 / 120, tick: 1, substep: 0 });
      const h = new StateHasher();
      spill.hashState?.(h);
      return h.digest();
    };
    expect(run(true)).not.toBe(run(false));
    expect(run(true)).toBe(run(true));
  });
});

describe('MVP-MAP-05 with the real physics', () => {
  it('a fast hand knocking the glass off the nightstand spills it', async () => {
    const rapier = await loadRapier();
    const props = createPropsWorld(rapier, map);
    const boxes: StaticBox[] = toStaticBoxes(map);
    let x = -0.6;
    const pushers = (): readonly Pusher[] => [
      {
        id: 'hand:test',
        center: v3(x, 0.64, -1.78),
        rotation: [0, 0, 0, 1],
        halfExtents: [0.05, 0.05, 0.1],
      },
    ];
    const system = createPropsSystem(props, map, boxes, pushers);
    const food = liveFood();
    const spill = createSpillSystem(map, system, boxes, food);
    const w = world();
    system.init?.(w);
    for (let i = 0; i < 6 * 120; i++) {
      // A hand sweeping left across the nightstand at 4 m/s, then gone.
      x = i < 60 ? -0.6 - (4 * i) / 120 : 5;
      for (let s = 0; s < SUBSTEPS_PER_TICK; s++)
        system.step(w, { dt: SUBSTEP_SECONDS, tick: w.tick, substep: s });
      spill.step(w, { dt: 1 / 120, tick: w.tick, substep: 0 });
      w.tick++;
      w.events.drain();
      if (spill.puddles.length > 0) break;
    }
    expect(spill.puddles).toHaveLength(1);
    expect(food.some((f) => f.id === glassFood?.id)).toBe(false);
    expect(food.some((f) => f.id === `spill:${glassDef?.id}`)).toBe(true);
  }, 30000);
});
