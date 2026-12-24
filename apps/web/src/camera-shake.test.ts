import { describe, expect, it } from 'vitest';
import { CameraShake, SHAKE_AMPLITUDE_M, SHAKE_SECONDS, shakeOf } from './camera-shake.ts';

describe('CameraShake (MVP-HAND-07 self-slap)', () => {
  it('jolts after a kick, stays within the amplitude and stops after the shake time', () => {
    const s = new CameraShake();
    expect(s.offset(0)).toEqual([0, 0, 0]);
    s.kick(1000);
    let moved = false;
    for (let ms = 1000; ms < 1000 + SHAKE_SECONDS * 1000; ms += 5) {
      const o = s.offset(ms);
      for (const v of o) expect(Math.abs(v)).toBeLessThanOrEqual(SHAKE_AMPLITUDE_M);
      if (o.some((v) => v !== 0)) moved = true;
    }
    expect(moved).toBe(true);
    expect(s.offset(1000 + SHAKE_SECONDS * 1000)).toEqual([0, 0, 0]);
  });

  it('does nothing when the setting is off, even mid-shake', () => {
    const s = new CameraShake();
    s.enabled = false;
    s.kick(0);
    expect(s.offset(50)).toEqual([0, 0, 0]);
    s.enabled = true;
    s.kick(0);
    s.enabled = false;
    expect(s.offset(50)).toEqual([0, 0, 0]);
  });

  it('a light touch does not cut a hard jolt short, a harder one takes over', () => {
    const s = new CameraShake();
    const plain = new CameraShake();
    s.kick(0);
    plain.kick(0);
    s.kick(50, 0.002);
    expect(s.offset(100)).toEqual(plain.offset(100));
    s.kick(300);
    expect(s.offset(340)).not.toEqual(plain.offset(340));
  });

  it('each role feels its own knocks, harder hits more, and touches not at all', () => {
    const impact = (speed: number) =>
      shakeOf(
        { type: 'HandImpact', tick: 1, human: 0, hand: 'left', surfaceId: 'wall', speed },
        'human',
      );
    expect(impact(1)).toBe(0);
    expect(impact(8)).toBeGreaterThan(impact(4));
    expect(impact(50)).toBeLessThan(SHAKE_AMPLITUDE_M);
    const near = { type: 'NearMiss', tick: 1, fly: 1, distanceM: 0.001 } as const;
    expect(shakeOf(near, 'fly')).toBeGreaterThan(0);
    expect(shakeOf(near, 'human')).toBe(0);
  });
});
