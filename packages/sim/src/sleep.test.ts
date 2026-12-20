import { describe, it, expect } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  SIM_HZ,
  decodeCommand,
  encodeCommand,
  readPoseBody,
} from '@hvf/core';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { humanPoint } from './shared.ts';
import { createMatch, planMatch, RAGE_TICKS } from './index.ts';

async function bedroom(role: 'none' | 'human') {
  const plan = planMatch(29, BEDROOM_GRAYBOX, role, 180);
  return createMatch({
    seed: 29,
    map: BEDROOM_GRAYBOX,
    agents: plan.agents.slice(0, 1),
    config: { ...plan.config, countdownSeconds: 0 },
    ai: true,
  });
}

describe('MVP-AIH-02 sleep and exhaustion', () => {
  it('turns via a held command, rolls the shoulders and returns to sleep in silence', async () => {
    const sim = await bedroom('none');
    const at = sim.world.agents[0]?.position;
    const origin = [at?.[0] ?? 0, at?.[1] ?? 0, at?.[2] ?? 0] as const;
    const initial = humanPoint(origin, readPoseBody(sim.writePose(), 0), 'rightShoulder');
    let turned = false;
    for (let i = 0; i < 51 * SIM_HZ; i++) {
      sim.step(false);
      if (i % SIM_HZ !== 0) continue;
      const pose = readPoseBody(sim.writePose(), 0);
      if (pose.roll > 0.5) {
        const cmd = decodeCommand(sim.world.agents[0]?.command ?? new Int16Array());
        if (cmd.kind === CommandKind.Human && cmd.flags & HumanFlag.TurnOver) {
          expect(humanPoint(origin, pose, 'rightShoulder')).not.toEqual(initial);
          turned = true;
        }
      }
    }
    expect(turned).toBe(true);
    expect(readPoseBody(sim.writePose(), 0)).toMatchObject({
      to: 'lying',
      roll: 0,
      covered: false,
    });
    expect(sim.ai?.humanAi.brain(0)?.state).toBe('asleep');
    expect(sim.ai?.emotion.annoyance(0)).toBe(0);
  });

  for (const role of ['none', 'human'] as const)
    it('uses the terminal Command on the exact forfeit tick for ' + role, async () => {
      const sim = await bedroom(role);
      const actor = sim.world.agents[0];
      if (!actor || !sim.room || !sim.match) throw new Error('no human');
      const bed = Array.from(actor.position);
      sim.step(false);
      sim.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: HumanFlag.Cover | HumanFlag.Stand,
          leftTarget: [0, 0, 0],
          rightTarget: [0, 0, 0],
          leftPower: 0,
          rightPower: 0,
          leftStrikeSeq: 0,
          rightStrikeSeq: 0,
        }),
      );
      sim.world.events.push({ type: 'RageEntered', tick: sim.world.tick, human: 0 });
      sim.step(false);
      expect(readPoseBody(sim.writePose(), 0).covered).toBe(false);
      sim.endCinematic();
      sim.step(false);
      for (let i = 1; i < RAGE_TICKS; i++) sim.step(false);
      expect(sim.summary()).toBeNull();
      sim.room.lights.ceiling = true;
      sim.room.lights.nightlight = true;
      const events = sim.step();
      const recorded = sim.history.at(0)?.commands[0];
      if (!recorded) throw new Error('missing command');
      expect(decodeCommand(recorded)).toMatchObject({
        kind: CommandKind.Human,
        flags: HumanFlag.Cover,
      });
      expect(sim.summary()?.result.reason).toBe('forfeit');
      expect(Array.from(actor.position)).toEqual(bed);
      expect(sim.room.lightState()).toBe('off');
      expect(events.filter((e) => e.type === 'LightChanged')).toHaveLength(2);
      expect(readPoseBody(sim.writePose(), 0)).toMatchObject({ to: 'lying', covered: true });
    });
});
