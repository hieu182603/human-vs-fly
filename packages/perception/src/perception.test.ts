import { describe, expect, it } from 'vitest';
import { emptyPerception, filterSeen } from './index.ts';

describe('perception snapshot', () => {
  it('starts empty for an observer', () => {
    const p = emptyPerception(3, 120);
    expect(p).toEqual({ observer: 3, tick: 120, seen: [], heard: [], touched: [] });
  });

  it('drops low-confidence sightings without touching hearing or touch', () => {
    const p = {
      ...emptyPerception(0, 10),
      seen: [
        { target: 1, position: [0, 1, 0] as const, confidence: 0.2, tick: 10 },
        { target: 1, position: [0, 1, 0] as const, confidence: 0.9, tick: 10 },
      ],
      heard: [{ target: 1, direction: [1, 0, 0] as const, loudness: 0.5, tick: 10 }],
    };
    const f = filterSeen(p, 0.5);
    expect(f.seen).toHaveLength(1);
    expect(f.heard).toHaveLength(1);
  });
});
