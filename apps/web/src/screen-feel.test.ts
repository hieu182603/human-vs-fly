import { describe, expect, it } from 'vitest';
import { ScreenFeel, type Feel, type FeelInput } from './screen-feel.ts';

const CALM: FeelInput = { active: true, flySpeed: 1.5, danger: false, rage: false, still: false };

/** Holds one state for a second of 60 fps frames. */
function settle(feel: ScreenFeel, input: FeelInput): Feel {
  let last: Feel = { speed: 0, danger: 0, fov: 1 };
  for (let i = 0; i < 60; i++) last = feel.update(input, 1 / 60);
  return last;
}

describe('ScreenFeel (MVP-MATCH-06)', () => {
  it('stays calm while cruising and widens the view in a boost', () => {
    const feel = new ScreenFeel();
    expect(settle(feel, CALM)).toEqual({ speed: 0, danger: 0, fov: 1 });
    const boost = settle(feel, { ...CALM, flySpeed: 2.5 });
    expect(boost.speed).toBeGreaterThan(0.95);
    expect(boost.fov).toBeGreaterThan(1.1);
  });

  it('eases in instead of jumping, and never past full', () => {
    const first = new ScreenFeel().update({ ...CALM, flySpeed: 99, danger: true }, 1 / 60);
    expect(first.speed).toBeGreaterThan(0);
    expect(first.speed).toBeLessThan(0.3);
    expect(first.danger).toBeLessThan(0.3);
    expect(settle(new ScreenFeel(), { ...CALM, flySpeed: 99 }).speed).toBeLessThanOrEqual(1);
  });

  it('a hand coming at the fly is redder than rage', () => {
    const hand = settle(new ScreenFeel(), { ...CALM, danger: true, rage: true });
    const rage = settle(new ScreenFeel(), { ...CALM, rage: true });
    expect(hand.danger).toBeGreaterThan(rage.danger);
    expect(rage.danger).toBeGreaterThan(0);
  });

  it('keeps the view angle with reduce motion but still warns of danger', () => {
    const still = settle(new ScreenFeel(), { ...CALM, flySpeed: 2.5, danger: true, still: true });
    expect(still.fov).toBe(1);
    expect(still.speed).toBe(0);
    expect(still.danger).toBeGreaterThan(0.9);
  });

  it('fades out when play stops', () => {
    const feel = new ScreenFeel();
    settle(feel, { ...CALM, flySpeed: 2.5, danger: true });
    const after = settle(feel, { ...CALM, flySpeed: 2.5, danger: true, active: false });
    expect(after.speed).toBeLessThan(0.01);
    expect(after.danger).toBeLessThan(0.01);
  });
});
