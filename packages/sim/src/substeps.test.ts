/**
 * The substep order of the real Simulation (ADR 0008). The rule harnesses step hands, flight and hit
 * themselves, so they cannot notice when Simulation.step() feeds the hit rules something else.
 */
import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SYSTEM_PHASES,
  TICK_SECONDS,
  createWorld,
  encodeCommand,
  v3,
  vAdd,
  type SimEvent,
  type SimSystem,
  type V3,
} from '@hvf/core';
import { createFlightSystem } from '@hvf/flight';
import { DEFAULT_HAND_PARAMS, createHandsSystem } from '@hvf/hands';
import { createHitSystem } from '@hvf/hit';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import { Simulation } from './index.ts';

const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
/** Seated on the bed edge next to the left nightstand (top at y = 0.55), as in hands-m2.test.ts. */
const HUMAN = v3(-0.75, 0.5, -1.3);
const FLY = v3(-1.03, 0.554, -1.64);

function realSim(wrapHit: (hit: SimSystem) => SimSystem = (hit) => hit) {
  const world = createWorld(1, [
    { role: 'human', controller: 'ai', spawn: [HUMAN.x, HUMAN.y, HUMAN.z] },
    { role: 'fly', controller: 'ai', spawn: [FLY.x, FLY.y, FLY.z], species: 'housefly' },
  ]);
  const hands = createHandsSystem(boxes, { ...DEFAULT_HAND_PARAMS, deviationAtFullPower: 0 });
  const flight = createFlightSystem(boxes);
  const hit = createHitSystem(flight, hands, boxes);
  const sim = new Simulation(world, [hands, flight, wrapHit(hit)], { hands, flight });
  const left = hands.get(0, 'left');
  if (!left) throw new Error('no hand');
  const command = (aim: V3, c: { flags?: number; leftSeq?: number; rightSeq?: number } = {}) =>
    sim.setCommand(
      0,
      encodeCommand({
        kind: CommandKind.Human,
        flags: c.flags ?? 0,
        leftTarget: [aim.x - HUMAN.x, aim.y - HUMAN.y, aim.z - HUMAN.z],
        rightTarget: [0.2, 0.3, -0.4],
        leftPower: 1,
        rightPower: 0,
        leftStrikeSeq: c.leftSeq ?? 0,
        rightStrikeSeq: c.rightSeq ?? 0,
        clapSeq: 0,
      }),
    );
  const run = (ticks: number): SimEvent[] => {
    const events: SimEvent[] = [];
    for (let i = 0; i < ticks; i++) events.push(...sim.step(false));
    return events;
  };
  return { command, run, left, flight };
}

describe('Simulation substeps (ADR 0008)', () => {
  it('runs hands, flight and hit once each per substep, and the other phases once per tick', () => {
    const calls: string[] = [];
    const spy = (phase: SimSystem['phase']): SimSystem => ({
      id: phase,
      phase,
      tickDivisor: 1,
      step: (_w, ctx) => calls.push(`${phase} ${ctx.substep} ${ctx.dt}`),
    });
    const world = createWorld(1, []);
    new Simulation(world, SYSTEM_PHASES.map(spy).reverse()).step(false);
    const substeps = Array.from({ length: SUBSTEPS_PER_TICK }, (_, i) =>
      ['hands', 'flight', 'hit'].map((p) => `${p} ${i} ${SUBSTEP_SECONDS}`),
    ).flat();
    const once = (...phases: string[]) => phases.map((p) => `${p} 0 ${TICK_SECONDS}`);
    expect(calls).toEqual([
      ...once('commands', 'ai'),
      ...substeps,
      ...once('props', 'perception', 'emotion', 'replay'),
    ]);
  });

  it('the hit rules sweep the whole path of a strike, with no gap between two substeps', () => {
    let last: Float64Array | undefined;
    let striking = 0;
    let gaps = 0;
    const rig = realSim((hit) => ({
      id: hit.id,
      phase: hit.phase,
      tickDivisor: hit.tickDivisor,
      init: (w) => hit.init?.(w),
      step: (w, ctx) => {
        if (rig.left.phase === 'strike') striking++;
        if (last?.some((v, i) => v !== rig.left.prevCaps[i])) gaps++;
        last = rig.left.caps.slice();
        hit.step(w, ctx);
      },
    }));
    const aim = v3(-0.95, 0.9, -1.75);
    rig.command(aim);
    rig.run(60);
    rig.command(aim, { leftSeq: 1 });
    rig.run(60);
    expect(striking).toBeGreaterThan(SUBSTEPS_PER_TICK);
    expect(gaps).toBe(0);
  });

  it('a left click squeezes a held fly and a right click throws it', () => {
    for (const action of ['squeeze', 'throw'] as const) {
      const rig = realSim();
      const aim = vAdd(FLY, v3(0, 0.01, 0));
      rig.command(aim);
      rig.run(60);
      rig.command(aim, { flags: HumanFlag.GrabLeft });
      for (let i = 0; i < 90 && rig.left.holding < 0; i++) rig.run(1);
      expect(rig.left.holding).toBe(1);
      const high = v3(HUMAN.x, HUMAN.y + 0.4, HUMAN.z - 0.4);
      rig.command(high);
      rig.run(60);
      rig.command(high, action === 'squeeze' ? { leftSeq: 1 } : { rightSeq: 1 });
      const events = rig.run(2);
      expect(rig.left.holding).toBe(-1);
      expect(rig.flight.get(1)?.mode).toBe(action === 'squeeze' ? 'dead' : 'stunned');
      expect(events.some((e) => e.type === 'FlyThrown')).toBe(action === 'throw');
    }
  });
});
