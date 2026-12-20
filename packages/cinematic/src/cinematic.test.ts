import { describe, expect, it } from 'vitest';
import { CINEMATIC_COOLDOWN_TICKS, CinematicRateLimiter } from './index.ts';

describe('CinematicRateLimiter', () => {
  it('allows each non-Kill-Cam cinematic once per 60 s', () => {
    const r = new CinematicRateLimiter();
    expect(r.tryPlay('near-miss', 0)).toBe(true);
    expect(r.tryPlay('near-miss', CINEMATIC_COOLDOWN_TICKS - 1)).toBe(false);
    expect(r.tryPlay('epic-fail', 10)).toBe(true);
    expect(r.tryPlay('near-miss', CINEMATIC_COOLDOWN_TICKS)).toBe(true);
  });

  it('never limits Kill Cam', () => {
    const r = new CinematicRateLimiter();
    expect(r.tryPlay('kill-cam', 0)).toBe(true);
    expect(r.tryPlay('kill-cam', 1)).toBe(true);
  });
});
