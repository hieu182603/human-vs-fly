import { describe, expect, it } from 'vitest';
import { SeededRng, segmentPointDistance, v3, vLerp, type V3 } from '@hvf/core';
import { DEFAULT_FLY_PARAMS } from '@hvf/flight';
import { DEFAULT_HIT_PARAMS, flyHitRadius, minEscapeGap, sweptCapsulePoint } from './index.ts';

describe('hit params', () => {
  it('match the GDD 2.3 and 2.6 starting values', () => {
    expect(DEFAULT_HIT_PARAMS.strikeSpeedThreshold).toBe(2.5);
    expect(DEFAULT_HIT_PARAMS.grabEscapeWindow).toBe(0.3);
    expect(DEFAULT_HIT_PARAMS.nearMissDistance).toBe(0.008);
    expect(DEFAULT_HIT_PARAMS.nearMissMinHandSpeed).toBe(2);
  });

  it('use the same fly radius as the flight model; the escape gap is 9 mm', () => {
    expect(DEFAULT_HIT_PARAMS.flyRadius).toBe(DEFAULT_FLY_PARAMS.radius);
    expect(minEscapeGap()).toBeCloseTo(0.009, 12);
    expect(flyHitRadius()).toBeCloseTo(0.0045, 12);
  });
});

describe('sweptCapsulePoint (conservative advancement)', () => {
  /** Smallest distance minus R over the substep, sampled densely (reference). */
  function denseMin(a0: V3, b0: V3, a1: V3, b1: V3, c0: V3, c1: V3, R: number): number {
    let min = Infinity;
    for (let i = 0; i <= 4000; i++) {
      const t = i / 4000;
      const d = segmentPointDistance(vLerp(a0, a1, t), vLerp(b0, b1, t), vLerp(c0, c1, t)).dist;
      min = Math.min(min, d - R);
    }
    return min;
  }

  it('finds every contact deeper than 0.1 mm and reports none that is not there (2,000 random cases)', () => {
    const rng = new SeededRng(3);
    const r = (s: number): number => (rng.nextFloat() * 2 - 1) * s;
    let contacts = 0;
    for (let n = 0; n < 2000; n++) {
      const a0 = v3(r(0.05), r(0.05), r(0.05));
      const b0 = v3(a0.x + r(0.03), a0.y + r(0.03), a0.z + r(0.03));
      const move = v3(r(0.035), r(0.035), r(0.035)); // up to ~15 m/s per 1/480 s
      const a1 = v3(a0.x + move.x, a0.y + move.y, a0.z + move.z);
      const b1 = v3(b0.x + move.x + r(0.002), b0.y + move.y, b0.z + move.z);
      const c0 = v3(r(0.04), r(0.04), r(0.04));
      const c1 = v3(c0.x + r(0.006), c0.y + r(0.006), c0.z + r(0.006));
      const R = 0.0135;
      const hit = sweptCapsulePoint(a0, b0, a1, b1, c0, c1, R, 5e-5);
      const ref = denseMin(a0, b0, a1, b1, c0, c1, R);
      if (ref < -1e-4) expect(hit, `case ${n}`).not.toBeNull();
      if (hit) {
        contacts++;
        expect(ref).toBeLessThanOrEqual(5e-5 + 1e-9);
      }
    }
    expect(contacts).toBeGreaterThan(100);
  });

  it('does not miss a fast thin capsule passing straight through the fly', () => {
    // 15 m/s finger crossing a resting fly in one substep: a point sample at the ends would miss it.
    const hit = sweptCapsulePoint(
      v3(-0.05, 0.02, 0),
      v3(0.05, 0.02, 0),
      v3(-0.05, -0.0113, 0),
      v3(0.05, -0.0113, 0),
      v3(0, 0, 0),
      v3(0, 0, 0),
      0.009 + 0.0045,
      5e-5,
    );
    expect(hit).not.toBeNull();
    expect(hit?.t).toBeGreaterThan(0.1);
    expect(hit?.t).toBeLessThan(0.3);
  });
});
