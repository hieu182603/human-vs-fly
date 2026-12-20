import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import { hashBytes, TICK_SECONDS, type SimSystem } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';

/**
 * Props physics: cups, bottles, plates falling over, plus static map collision used for fly shape
 * casts. Wraps Rapier's cross-platform deterministic WASM build (docs/adr/0004-determinism.md).
 * Hands push props one way; Rapier contacts never decide whether the fly was hit.
 */
export type Rapier = typeof RAPIER;

let ready: Promise<Rapier> | undefined;

/** Loads the WASM module once per thread (worker, Node test, server). */
export function loadRapier(): Promise<Rapier> {
  ready ??= RAPIER.init().then(() => RAPIER);
  return ready;
}

export interface PropsWorld {
  readonly rapier: Rapier;
  readonly world: InstanceType<Rapier['World']>;
}

/** Creates a physics world with the map's surfaces as fixed colliders, in map order. */
export function createPropsWorld(rapier: Rapier, map: MapDefinition): PropsWorld {
  const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = TICK_SECONDS;
  for (const s of map.surfaces) {
    const hx = (s.box.max[0] - s.box.min[0]) / 2;
    const hy = (s.box.max[1] - s.box.min[1]) / 2;
    const hz = (s.box.max[2] - s.box.min[2]) / 2;
    const desc = rapier.ColliderDesc.cuboid(hx, hy, hz).setTranslation(
      s.box.min[0] + hx,
      s.box.min[1] + hy,
      s.box.min[2] + hz,
    );
    world.createCollider(desc);
  }
  return { rapier, world };
}

/** Hash of Rapier's full serialized state; compared across runs and machines. */
export function hashPropsWorld(p: PropsWorld): number {
  return hashBytes(p.world.takeSnapshot());
}

/** Props system: steps Rapier once per tick. Props themselves (cups, plates) arrive in M2. */
export function createPropsSystem(props: PropsWorld): SimSystem {
  return {
    id: 'props',
    phase: 'props',
    tickDivisor: 1,
    step: () => {
      props.world.step();
    },
  };
}
