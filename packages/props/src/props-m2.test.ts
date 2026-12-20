/**
 * MVP-HAND-08 and MVP-MAP-06: props fall over and break in Rapier; a hand box pushes them one way.
 */
import { describe, expect, it } from 'vitest';
import { createWorld, v3, type SimEvent, type StaticBox, type V3 } from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  createPropsSystem,
  createPropsWorld,
  hashPropsWorld,
  loadRapier,
  type Pusher,
} from './index.ts';

interface Run {
  events: SimEvent[];
  hashes: number[];
  boxes: StaticBox[];
  system: ReturnType<typeof createPropsSystem>;
}

/** Runs the bedroom props for `ticks`, with an optional hand box that follows `path(tick)`. */
async function run(ticks: number, path?: (tick: number) => V3): Promise<Run> {
  const rapier = await loadRapier();
  const props = createPropsWorld(rapier, BEDROOM_GRAYBOX);
  const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
  let tick = 0;
  const pushers = (): Pusher[] =>
    path
      ? [
          {
            id: 'hand',
            center: path(tick),
            rotation: [0, 0, 0, 1],
            halfExtents: [0.045, 0.06, 0.015],
          },
        ]
      : [];
  const system = createPropsSystem(props, BEDROOM_GRAYBOX, boxes, pushers);
  const world = createWorld(1, []);
  const events: SimEvent[] = [];
  const hashes: number[] = [];
  for (; tick < ticks; tick++) {
    world.tick = tick;
    system.step(world, { dt: 1 / 120, tick, substep: 0 });
    events.push(...world.events.drain());
    hashes.push(hashPropsWorld(props));
  }
  return { events, hashes, boxes, system };
}

const broken = (events: SimEvent[], id: string): number =>
  events.filter((e) => e.type === 'PropBroken' && e.prop === id).length;
const boxOf = (boxes: StaticBox[], id: string): StaticBox | undefined =>
  boxes.find((b) => b.id === id);

/** A hand sweeping along x at `speed` m/s through a point, from 25 cm before it. */
const sweepX =
  (through: V3, speed: number, dir = 1) =>
  (tick: number): V3 =>
    v3(through.x - dir * 0.25 + dir * speed * (tick / 120), through.y, through.z);

describe('MVP-MAP-06 props in the bedroom', () => {
  it('every prop has a break threshold and a damage value in the map data', () => {
    for (const p of BEDROOM_GRAYBOX.props) {
      expect(p.damage).toBeGreaterThan(0);
      expect(p.breakSpeed === null || p.breakSpeed > 0).toBe(true);
    }
    expect(BEDROOM_GRAYBOX.props.map((p) => p.kind).sort()).toEqual(['glass', 'lamp', 'phone']);
  });

  it('left alone for 10 s, nothing moves more than 1 mm and nothing breaks', async () => {
    const r = await run(1200);
    expect(r.events).toEqual([]);
    for (const s of BEDROOM_GRAYBOX.surfaces) {
      if (!BEDROOM_GRAYBOX.props.some((p) => p.surfaces.includes(s.id))) continue;
      const b = boxOf(r.boxes, s.id);
      for (let i = 0; i < 3; i++) {
        expect(Math.abs((b?.min[i] as number) - (s.box.min[i] as number))).toBeLessThan(0.001);
      }
    }
  });

  it('a hand sweeping the glass off the nightstand: it falls, breaks once and leaves the room', async () => {
    const glass = v3(-1.18, 0.61, -1.78);
    const r = await run(240, sweepX(glass, 2, -1));
    expect(broken(r.events, 'glass')).toBe(1);
    expect(r.events.find((e) => e.type === 'PropBroken')).toMatchObject({
      prop: 'glass',
      damage: 50,
    });
    expect(boxOf(r.boxes, 'soda-glass')).toBeUndefined();
    expect(r.system.isBroken('glass')).toBe(true);
  });

  it('the phone knocked off falls to the floor, counts its damage once and stays there', async () => {
    const phone = v3(1.02, 0.554, -1.68);
    // Pushed toward the room, off the front edge of the nightstand.
    const r = await run(360, (t) => v3(phone.x, phone.y, phone.z - 0.25 + 2 * (t / 120)));
    expect(broken(r.events, 'mobile')).toBe(1);
    const b = boxOf(r.boxes, 'phone');
    expect(b).toBeDefined();
    expect(b?.min[1] as number).toBeLessThan(0.05);
  });

  it('a 10 m/s hand does not pass through the glass without moving it', async () => {
    const glass = v3(-1.18, 0.61, -1.78);
    const r = await run(60, sweepX(glass, 10, -1));
    const b = boxOf(r.boxes, 'soda-glass');
    const moved = b ? Math.abs((b.min[0] as number) - -1.21) > 0.01 : true;
    expect(moved).toBe(true);
  });

  it('a soft tap only nudges the glass; it does not break', async () => {
    const glass = v3(-1.18, 0.61, -1.78);
    // The hand moves in at 0.3 m/s and stops 1 cm into where the glass stood.
    const r = await run(240, (t) =>
      v3(Math.max(glass.x + 0.25 - 0.3 * (t / 120), glass.x + 0.065), glass.y, glass.z),
    );
    expect(broken(r.events, 'glass')).toBe(0);
  });

  it('same hand path, same props state on every tick', async () => {
    const lamp = v3(1.25, 0.8, -1.88);
    const a = await run(300, sweepX(lamp, 3, 1));
    const b = await run(300, sweepX(lamp, 3, 1));
    expect(a.hashes).toEqual(b.hashes);
    expect(a.events).toEqual(b.events);
  });
});
