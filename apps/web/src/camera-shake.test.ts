import { describe, expect, it } from 'vitest';
import { CameraShake, SHAKE_AMPLITUDE_M, SHAKE_SECONDS } from './camera-shake.ts';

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
});
