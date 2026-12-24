import { describe, expect, it } from 'vitest';
import { CommandKind, SIM_HZ, dcos, dsin, encodeCommand } from '@hvf/core';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { createMatch } from './index.ts';

describe('MVP-AIH-01 player gaze through perception', () => {
  for (const posture of ['lying', 'sitting'] as const) {
    it('shows the camera direction to a fly that sees a human ' + posture, async () => {
      const sim = await createMatch({
        seed: 242,
        map: BEDROOM_GRAYBOX,
        agents: [
          { role: 'human', controller: 'local-player', spawn: BEDROOM_GRAYBOX.humanStart, posture },
          { role: 'fly', controller: 'ai', spawn: [0.4, 1.5, -0.1] },
        ],
        ai: true,
      });
      const yaw = 1.1;
      const pitch = posture === 'lying' ? 0.52 : -0.27;
      sim.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: 0,
          leftTarget: [-0.2, 0, -0.4],
          rightTarget: [-0.2, 0, -0.4],
          leftStrikeSeq: 0,
          rightStrikeSeq: 0,
          leftPower: 0,
          rightPower: 0,
          yaw,
          pitch,
        }),
      );
      // Visibility is sampled in the dark. Wait up to one second for a sighting.
      for (let i = 0; i < SIM_HZ && !sim.ai?.perception.snapshot(1)?.human; i++) sim.step();
      const observed = sim.ai?.perception.snapshot(1)?.human;
      expect(observed?.posture).toBe(posture);
      expect(observed?.eyesOpen).toBe(true);
      expect(observed?.gaze.x).toBeCloseTo(dsin(yaw) * dcos(pitch), 3);
      expect(observed?.gaze.y).toBeCloseTo(dsin(pitch), 3);
      expect(observed?.gaze.z).toBeCloseTo(-dcos(yaw) * dcos(pitch), 3);
    });
  }

  it('the AI cannot look faster than its body turns: only the pitch comes from the Command', async () => {
    const sim = await createMatch({
      seed: 7,
      map: BEDROOM_GRAYBOX,
      agents: [
        { role: 'human', controller: 'ai', spawn: BEDROOM_GRAYBOX.humanStart, posture: 'sitting' },
        { role: 'fly', controller: 'ai', spawn: [0.4, 1.5, -0.1] },
      ],
      ai: true,
    });
    for (let i = 0; i < 2 * SIM_HZ && !sim.ai?.perception.snapshot(1)?.human; i++) {
      sim.step();
      // As if the brain had just asked for a half turn while looking down.
      sim.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: 0,
          leftTarget: [-0.2, 0, -0.4],
          rightTarget: [-0.2, 0, -0.4],
          leftStrikeSeq: 0,
          rightStrikeSeq: 0,
          leftPower: 0,
          rightPower: 0,
          yaw: 3,
          pitch: -0.5,
        }),
      );
    }
    const observed = sim.ai?.perception.snapshot(1)?.human;
    // A sitting body faces forward (yaw 0).
    expect(observed?.gaze.x).toBeCloseTo(0, 3);
    expect(observed?.gaze.y).toBeCloseTo(dsin(-0.5), 3);
    expect(observed?.gaze.z).toBeCloseTo(-dcos(-0.5), 3);
  });
});
