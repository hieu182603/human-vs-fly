import { describe, expect, it } from 'vitest';
import { AUDIO_BUSES, AudioEngine, dbToGain } from './index.ts';

describe('audio', () => {
  it('converts decibels to linear gain', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(-20)).toBeCloseTo(0.1, 9);
  });

  it('has a master bus and does not create an AudioContext before unlock', () => {
    expect(AUDIO_BUSES).toContain('master');
    const e = new AudioEngine();
    expect(e.started).toBe(false);
    expect(e.createSpatialSource()).toBeUndefined();
  });
});
