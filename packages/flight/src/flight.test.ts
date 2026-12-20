import { describe, expect, it } from 'vitest';
import { DEFAULT_FLY_PARAMS, createFlightSystem, validateFlyParams } from './index.ts';

describe('fly params', () => {
  it('defaults are valid and use the 4 mm fly radius from the GDD', () => {
    expect(validateFlyParams(DEFAULT_FLY_PARAMS)).toEqual([]);
    expect(DEFAULT_FLY_PARAMS.radius).toBe(0.004);
  });

  it('rejects non-positive values and a landing speed above top speed', () => {
    const errors = validateFlyParams({ ...DEFAULT_FLY_PARAMS, mass: 0, maxLandingSpeed: 9 });
    expect(errors).toContain('mass must be a positive number');
    expect(errors).toContain('maxLandingSpeed must be below maxSpeed');
  });

  it('registers in the flight substep phase', () => {
    expect(createFlightSystem().phase).toBe('flight');
  });
});
