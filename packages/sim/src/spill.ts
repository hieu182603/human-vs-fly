import {
  sweepSphere,
  v3,
  type SimSystem,
  type StateHasher,
  type StaticBox,
  type WorldState,
} from '@hvf/core';
import type { FoodPoint } from '@hvf/flight';
import type { MapDefinition } from '@hvf/maps';
import type { PropsSystem } from '@hvf/props';

/**
 * MVP-MAP-05: when the glass of soda goes over, the drink spreads into a new food source on the
 * floor (or whatever surface is under it). The glass counts as spilled when it breaks or lies on
 * its side; the food that sat in it is gone.
 */
export interface Puddle {
  readonly id: string;
  /** Prop the drink came from. */
  readonly prop: string;
  readonly position: readonly [number, number, number];
  readonly tick: number;
}

export interface SpillSystem extends SimSystem {
  readonly puddles: readonly Puddle[];
}

/** A prop whose up axis tilts further than 60 degrees from vertical lies on its side. */
export function isOnItsSide(q: readonly [number, number, number, number]): boolean {
  const upY = 1 - 2 * (q[0] * q[0] + q[2] * q[2]);
  return upY < 0.5;
}

/**
 * Runs after the props system. `food` is the live list the flight system eats from: the spill
 * removes the glass's own food entries and adds the puddle.
 */
export function createSpillSystem(
  map: MapDefinition,
  props: PropsSystem,
  boxes: readonly StaticBox[],
  food: FoodPoint[],
): SpillSystem {
  const puddles: Puddle[] = [];
  const spilled = new Set<string>();
  const glasses = map.props.filter((p) => p.kind === 'glass');

  function spill(world: WorldState, propId: string, at: { x: number; y: number; z: number }): void {
    spilled.add(propId);
    const own = new Set(map.props.find((p) => p.id === propId)?.surfaces ?? []);
    const hit = sweepSphere(boxes, v3(at.x, at.y, at.z), v3(0, -4, 0), 0.01, (b) => !own.has(b.id));
    const y = (hit ? at.y - 4 * hit.t : 0) + 0.002;
    for (let i = food.length - 1; i >= 0; i--) {
      const f = map.food.find((m) => m.id === food[i]?.id);
      if (f?.prop === propId) food.splice(i, 1);
    }
    const position = [at.x, y, at.z] as const;
    food.push({ id: `spill:${propId}`, position });
    puddles.push({ id: `spill:${propId}`, prop: propId, position, tick: world.tick });
  }

  return {
    id: 'spill',
    phase: 'props',
    tickDivisor: 1,
    puddles,
    step(world) {
      for (const g of glasses) {
        if (spilled.has(g.id)) continue;
        const s = props.states().find((x) => x.def.id === g.id);
        if (!s) continue;
        if (s.broken || (s.disturbed && isOnItsSide(s.rotation))) spill(world, g.id, s.position);
      }
    },
    hashState(h: StateHasher) {
      for (const p of puddles)
        h.string(p.id).f64(p.position[0]).f64(p.position[1]).f64(p.position[2]).u32(p.tick);
    },
  };
}
