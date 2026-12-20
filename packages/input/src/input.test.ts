import { describe, expect, it } from 'vitest';
import { CommandKind, FlyFlag, HumanFlag, decodeCommand, encodeCommand } from '@hvf/core';
import {
  DEFAULT_FLY_KEYS,
  DEFAULT_HUMAN_KEYS,
  chargePower,
  findReservedKeys,
  flyCommandFrom,
  humanCommandFrom,
  lookVector,
} from './index.ts';

describe('default bindings', () => {
  it('never use browser-reserved keys such as Ctrl', () => {
    expect(findReservedKeys(DEFAULT_HUMAN_KEYS)).toEqual([]);
    expect(findReservedKeys(DEFAULT_FLY_KEYS)).toEqual([]);
  });

  it('flags a reserved key when one is bound', () => {
    expect(findReservedKeys({ ...DEFAULT_FLY_KEYS, down: ['ControlLeft'] })).toEqual([
      'ControlLeft',
    ]);
  });

  it('bind every action to at least one input', () => {
    for (const b of [...Object.values(DEFAULT_HUMAN_KEYS), ...Object.values(DEFAULT_FLY_KEYS)]) {
      expect(b.length).toBeGreaterThan(0);
    }
  });
});

describe('MVP-CTRL-01 keyboard and mouse to Command', () => {
  const look = [0, 0, -1] as const;
  const fly = (keys: string[], landed = false) =>
    flyCommandFrom({ keys: new Set(keys), look, landed, assistOff: false });

  it('maps WASD, Space and C to thrust in the fly frame', () => {
    expect(fly(['KeyW']).thrust).toEqual([0, 0, 1]);
    expect(fly(['KeyS']).thrust).toEqual([0, 0, -1]);
    expect(fly(['KeyD']).thrust).toEqual([1, 0, 0]);
    expect(fly(['KeyA']).thrust).toEqual([-1, 0, 0]);
    expect(fly(['Space']).thrust).toEqual([0, 1, 0]);
    expect(fly(['KeyC']).thrust).toEqual([0, -1, 0]);
    expect(fly(['KeyW', 'KeyS']).thrust).toEqual([0, 0, 0]);
  });

  it('maps Shift to boost, F to buzz, and E or Space to take-off only when landed', () => {
    expect(fly(['ShiftLeft']).flags & FlyFlag.Boost).toBeTruthy();
    expect(fly(['KeyF']).flags & FlyFlag.Buzz).toBeTruthy();
    expect(fly(['KeyE']).flags & FlyFlag.TakeOff).toBe(0);
    expect(fly(['KeyE'], true).flags & FlyFlag.TakeOff).toBeTruthy();
    expect(fly(['Space'], true).flags & FlyFlag.TakeOff).toBeTruthy();
    expect(
      flyCommandFrom({ keys: new Set(), look, landed: false, assistOff: true }).flags &
        FlyFlag.AssistOff,
    ).toBeTruthy();
  });

  it('turns a mouse hold into strike power and a release into a new strike counter', () => {
    expect(chargePower(0)).toBe(0);
    expect(chargePower(300)).toBeCloseTo(0.5, 9);
    expect(chargePower(2000)).toBe(1);
    const held = humanCommandFrom({
      aim: [0.1, 0.2, -0.5],
      left: { heldMs: 300, seq: 2, lastPower: 0 },
      right: { heldMs: 0, seq: 5, lastPower: 0.25 },
    });
    expect(held.flags & HumanFlag.StrikeLeft).toBeTruthy();
    expect(held.flags & HumanFlag.StrikeRight).toBe(0);
    expect(held.leftPower).toBeCloseTo(0.5, 9);
    expect(held.rightPower).toBe(0.25);
    expect(held.leftStrikeSeq).toBe(2);
    expect(held.rightStrikeSeq).toBe(5);
    // Survives the 32-byte encoding exactly.
    const back = decodeCommand(encodeCommand(held));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back.rightStrikeSeq).toBe(5);
    expect(back.leftTarget).toEqual([0.1, 0.2, -0.5]);
  });

  it('builds a unit look vector from yaw and pitch', () => {
    const [x, y, z] = lookVector(0.7, -0.4);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
    expect(lookVector(0, 0)).toEqual([0, 0, -1]);
  });
});
