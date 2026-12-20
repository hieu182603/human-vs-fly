import { describe, expect, it } from 'vitest';
import { DEFAULT_HAND_PARAMS, HAND_CAPSULES } from './index.ts';

describe('hand skeleton', () => {
  it('has 15 finger capsules with unique ids and positive sizes', () => {
    expect(HAND_CAPSULES).toHaveLength(15);
    expect(new Set(HAND_CAPSULES.map((c) => c.id)).size).toBe(15);
    for (const c of HAND_CAPSULES) {
      expect(c.length).toBeGreaterThan(0);
      expect(c.radius).toBeGreaterThan(0);
    }
  });

  it('spreads fingers more at full power than at rest', () => {
    expect(DEFAULT_HAND_PARAMS.spreadAtFullPower).toBeGreaterThan(DEFAULT_HAND_PARAMS.spreadAtRest);
  });
});
