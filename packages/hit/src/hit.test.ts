import { describe, expect, it } from 'vitest';
import { DEFAULT_FLY_PARAMS } from '@hvf/flight';
import { DEFAULT_HIT_PARAMS, minEscapeGap } from './index.ts';

describe('hit params', () => {
  it('match the GDD 2.3 and 2.6 starting values', () => {
    expect(DEFAULT_HIT_PARAMS.strikeSpeedThreshold).toBe(2.5);
    expect(DEFAULT_HIT_PARAMS.grabEscapeWindow).toBe(0.3);
    expect(DEFAULT_HIT_PARAMS.nearMissDistance).toBe(0.008);
    expect(DEFAULT_HIT_PARAMS.nearMissMinHandSpeed).toBe(2);
  });

  it('use the same fly radius as the flight model', () => {
    expect(DEFAULT_HIT_PARAMS.flyRadius).toBe(DEFAULT_FLY_PARAMS.radius);
    expect(minEscapeGap()).toBeCloseTo(0.009, 12);
  });
});
