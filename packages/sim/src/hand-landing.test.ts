import { describe, expect, it } from 'vitest';
import { createFlyBrain } from '@hvf/ai-fly';
import {
  CommandKind,
  FlyFlag,
  encodeCommand,
  readPoseFly,
  v3,
  type Command,
  type SimEvent,
} from '@hvf/core';
import { FLY_MODES } from '@hvf/flight';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import {
  buildKnowledge,
  type FlySelf,
  type HumanObservation,
  type VisualContact,
} from '@hvf/perception';
import { createMatch, type Simulation } from './index.ts';

// At rest, the seated left palm is 0.48 m forward from the shoulder.
const palm = v3(-0.19, 1.55, 0.72);
const start = v3(palm.x, palm.y, palm.z + 0.06);

function rig(z = start.z): Promise<Simulation> {
  return createMatch({
    seed: 11,
    map: BEDROOM_GRAYBOX,
    agents: [
      { role: 'human', controller: 'local-player', spawn: [0, 1, 1.2], posture: 'sitting' },
      { role: 'fly', controller: 'local-player', spawn: [start.x, start.y, z] },
    ],
    ai: true,
  });
}

function run(sim: Simulation, ticks: number): SimEvent[] {
  return Array.from({ length: ticks }, () => sim.step()).flat();
}

function steer(sim: Simulation, flags: number, push = 0): void {
  sim.setCommand(
    1,
    encodeCommand({
      kind: CommandKind.Fly,
      flags,
      thrust: [0, 0, push],
      look: [0, 0, -1],
      boost: 0,
    }),
  );
}

/** Present a sleeper after a face visit, then report an optional sighting of a resting hand. */
function approach(visible: boolean): Command {
  const knowledge = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => [], food: () => [] });
  const brain = createFlyBrain({ knowledge, seed: 11 });
  const self: FlySelf = {
    role: 'fly',
    position: start,
    velocity: v3(0, 0, 0),
    forward: v3(0, 0, -1),
    up: v3(0, 1, 0),
    normal: v3(0, 1, 0),
    mode: 'flying',
    surfaceId: '',
    stamina: 1,
    exhausted: false,
    buzzReady: true,
    eatReady: true,
    eats: 0,
  };
  brain.think({
    tick: 0,
    observer: 1,
    seen: [],
    heard: [],
    touched: [],
    self: { ...self, mode: 'landed', surfaceId: 'face:0' },
    events: [{ type: 'FlyLanded', tick: 0, fly: 1, surfaceId: 'face:0' }],
  });
  const dx = brain.log.approaches[0]?.side === 'right' ? 0.125 : -0.125;
  const head = v3(start.x - dx, start.y - 0.02, start.z);
  const beat = (tick: number): Command => {
    const human: HumanObservation = {
      human: 0,
      posture: 'lying',
      eyesOpen: false,
      gaze: v3(0, 1, 0),
      head,
      right: v3(1, 0, 0),
      faceTop: v3(head.x, head.y + 0.1, head.z),
      tick,
    };
    const hand: VisualContact = {
      target: 0,
      part: 'hand',
      hand: 'left',
      position: palm,
      size: 0.12,
      confidence: 1,
      tick,
    };
    return brain.think({
      observer: 1,
      tick,
      self,
      human,
      seen: visible ? [hand] : [],
      heard: [],
      touched: [],
    });
  };
  beat(6);
  beat(12);
  return beat(18);
}

describe('MVP-AIF-02, MVP-FLY-03: landing on a hand', () => {
  it('only approaches a seen palm, touches it once, rides it and takes off through Command', async () => {
    const seen = approach(true);
    const hidden = approach(false);
    if (seen.kind !== CommandKind.Fly || hidden.kind !== CommandKind.Fly)
      throw new Error('fly command');
    expect(seen.flags & FlyFlag.Land).not.toBe(0);
    expect(hidden.flags & FlyFlag.Land).toBe(0);

    const sim = await rig();
    sim.setCommand(1, encodeCommand(seen));
    const events = run(sim, 40);
    expect(events.filter((e) => e.type === 'FlyLanded')).toEqual([
      expect.objectContaining({ surfaceId: 'hand:0:left' }),
    ]);
    expect(events.some((e) => e.type === 'FlyStunned')).toBe(false);
    expect(sim.ai?.emotion.annoyance(0)).toBeCloseTo(8);
    const fly = sim.world.agents[1];
    if (!fly) throw new Error('missing fly');
    const z = fly.position[2] as number;
    steer(sim, 0);
    sim.setCommand(
      0,
      encodeCommand({
        kind: CommandKind.Human,
        flags: 0,
        leftTarget: [-0.19, 0.55, -0.76],
        rightTarget: [0.19, 0.55, -0.8],
        leftPower: 0,
        rightPower: 0,
        leftStrikeSeq: 0,
        rightStrikeSeq: 0,
      }),
    );
    const carried = run(sim, 90);
    expect(carried.some((e) => e.type === 'FlyLanded' || e.type === 'FlyStunned')).toBe(false);
    expect(FLY_MODES[readPoseFly(sim.writePose(), 0).mode]).toBe('landed');
    expect(fly.position[2]).toBeCloseTo(z + 0.024, 4);
    steer(sim, FlyFlag.TakeOff);
    expect(run(sim, 12).filter((e) => e.type === 'FlyTookOff')).toHaveLength(1);
    expect(FLY_MODES[readPoseFly(sim.writePose(), 0).mode]).toBe('flying');
  });

  it('keeps a fast collision a hit even if the land control was pressed too late', async () => {
    const sim = await rig(palm.z + 0.18);
    steer(sim, 0, 1);
    expect(run(sim, 16).some((e) => e.type === 'FlyStunned')).toBe(false);
    steer(sim, FlyFlag.Land, 1);
    const events = run(sim, 12);
    expect(events.some((e) => e.type === 'FlyLanded')).toBe(false);
    expect(events.some((e) => e.type === 'FlyStunned')).toBe(true);
  });
});
