import { describe, expect, it } from 'vitest';
import { SeededRng } from '@hvf/core';
import { annoyanceToLevel, sampleReactionMs, transitionAllowed } from './index.ts';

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

describe('MVP-AIH-02 state table (pure)', () => {
  it('allows only the next state of the chain, or giving up from anywhere', () => {
    expect(transitionAllowed('asleep', 'drowsy')).toBe(true);
    expect(transitionAllowed('asleep', 'chasing')).toBe(false);
    expect(transitionAllowed('chasing', 'sitting-up')).toBe(false);
    expect(transitionAllowed('chasing', 'giving-up')).toBe(true);
    expect(transitionAllowed('giving-up', 'asleep')).toBe(false);
  });
});

describe('reaction time floors (Gate 1, pure)', () => {
  it('never goes below the floor', () => {
    const rng = new SeededRng(9);
    for (let i = 0; i < 2000; i++)
      expect(sampleReactionMs(rng, 220, 180)).toBeGreaterThanOrEqual(180);
  });
});
