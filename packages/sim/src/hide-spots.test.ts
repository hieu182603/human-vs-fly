import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  FlyFlag,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  createWorld,
  encodeCommand,
  v3,
  vDist,
  vDot,
  vFromArray,
  vNorm,
  vSub,
  type SimEvent,
  type V3,
} from '@hvf/core';
import { createFlightSystem } from '@hvf/flight';
import { BEDROOM_GRAYBOX, toStaticBoxes, type HideSpot } from '@hvf/maps';

const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
const UP = v3(0, 1, 0);
/** How close counts as reaching an entry point; well under the 6 cm gap behind the curtain. */
const ENTRY_REACH = 0.02;
const toV3 = (p: readonly [number, number, number]): V3 => v3(p[0], p[1], p[2]);

/**
 * MVP-MAP-04: the fly gets into and out of every hiding place through the declared entry points.
 * A scripted pilot (not the AI) flies the legs, so this tests the map and the flight model.
 */
function rig(start: V3) {
  const world = createWorld(5, [
    { role: 'fly', controller: 'ai', spawn: [start.x, start.y, start.z] },
  ]);
  const flight = createFlightSystem(boxes);
  flight.init?.(world);
  const fly = flight.get(0);
  if (!fly) throw new Error('no fly');
  const events: SimEvent[] = [];
  const command = (flags: number, dir: V3, level: number): void => {
    let right = vNorm(v3(fly.forward.z, 0, -fly.forward.x), v3(1, 0, 0));
    if (Math.abs(fly.forward.y) > 0.99) right = v3(1, 0, 0);
    const f = fly.forward;
    world.agents[0]?.command.set(
      encodeCommand({
        kind: CommandKind.Fly,
        flags,
        thrust: [vDot(dir, right) * level, dir.y * level, vDot(dir, f) * level],
        look: [dir.x, dir.y, dir.z],
        boost: 0,
      }),
    );
  };
  const tick = (): void => {
    for (let i = 0; i < SUBSTEPS_PER_TICK; i++)
      flight.step(world, { dt: SUBSTEP_SECONDS, tick: world.tick, substep: i });
    world.tick++;
    events.push(...world.events.drain());
  };
  const pos = (): V3 => vFromArray(world.agents[0]?.position as Float64Array);
  /** Flies to a point; true when it got within `radius` inside the time limit. */
  const fly_to = (to: V3, radius: number, seconds: number, flags = 0, level = 0.5): boolean => {
    for (let i = 0; i < seconds * 120; i++) {
      const d = vSub(to, pos());
      if (vDist(pos(), to) <= radius) return true;
      command(flags, vNorm(d, UP), Math.min(level, 0.15 + vDist(pos(), to)));
      tick();
    }
    return vDist(pos(), to) <= radius;
  };
  return { world, fly, events, command, tick, pos, fly_to };
}

function enterAndLeave(spot: HideSpot): void {
  const entry = spot.entry.map(toV3);
  const r = rig(entry[0] as V3);
  r.tick();
  // In: through the entries, then onto the face with the land key held.
  for (const e of entry)
    expect(r.fly_to(e, ENTRY_REACH, 6), `${spot.id} entry ${e.x},${e.y},${e.z}`).toBe(true);
  const at = toV3(spot.position);
  for (let i = 0; i < 6 * 120 && r.fly.mode !== 'landed'; i++) {
    const d = vNorm(vSub(at, r.pos()), UP);
    r.command(FlyFlag.Land, d, 0.25);
    r.tick();
  }
  expect(r.fly.mode, `${spot.id} landed`).toBe('landed');
  expect(vDist(r.pos(), at), `${spot.id} landed on the spot`).toBeLessThan(0.12);
  const landed = r.events.find((e) => e.type === 'FlyLanded');
  expect(landed?.type === 'FlyLanded' ? landed.surfaceId : '').toBe(spot.surface);
  // Out: take off, brake, and fly the entries back in reverse.
  r.command(FlyFlag.TakeOff, UP, 0);
  r.tick();
  for (let i = 0; i < 30; i++) {
    r.command(0, UP, 0);
    r.tick();
  }
  for (const e of [...entry].reverse())
    expect(r.fly_to(e, ENTRY_REACH, 6), `${spot.id} out via ${e.x},${e.y},${e.z}`).toBe(true);
  expect(r.fly.mode).toBe('flying');
  expect(r.events.some((e) => e.type === 'FlyStunned' || e.type === 'FlyCaught')).toBe(false);
}

describe('MVP-MAP-04 the fly can enter and leave every hiding place', () => {
  for (const spot of BEDROOM_GRAYBOX.hideSpots)
    it(spot.id, () => {
      enterAndLeave(spot);
    });
});
