import { describe, expect, it } from 'vitest';
import { clampNeeds, pickBehaviour } from './index.ts';

describe('fly utility helpers', () => {
  it('picks the highest score and breaks ties by fixed order', () => {
    expect(pickBehaviour({ forage: 0.2, taunt: 0.9, dodge: 0.1, hide: 0.3, rest: 0 })).toBe(
      'taunt',
    );
    expect(pickBehaviour({ forage: 0.5, taunt: 0.5, dodge: 0.5, hide: 0.5, rest: 0.5 })).toBe(
      'forage',
    );
  });

  it('clamps needs to 0..1', () => {
    expect(clampNeeds({ hunger: 2, safety: -1, stamina: 0.4 })).toEqual({
      hunger: 1,
      safety: 0,
      stamina: 0.4,
    });
  });
});
