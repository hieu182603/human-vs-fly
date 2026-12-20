import { describe, expect, it } from 'vitest';
import { annoyanceToLevel } from './index.ts';

describe('annoyanceToLevel', () => {
  it('follows the GDD 2.4 bands, including the edges', () => {
    const cases: [number, string][] = [
      [0, 'calm'],
      [19, 'calm'],
      [20, 'irritated'],
      [39.9, 'irritated'],
      [40, 'annoyed'],
      [59, 'annoyed'],
      [60, 'angry'],
      [79, 'angry'],
      [80, 'rage'],
      [100, 'rage'],
    ];
    for (const [a, level] of cases) expect(annoyanceToLevel(a), `annoyance ${a}`).toBe(level);
  });

  it('clamps values outside 0..100', () => {
    expect(annoyanceToLevel(-5)).toBe('calm');
    expect(annoyanceToLevel(250)).toBe('rage');
  });
});
