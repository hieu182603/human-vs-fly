import { describe, expect, it } from 'vitest';
import {
  DynamicResolution,
  FrameLimiter,
  PRESETS,
  choosePreset,
  lighterPreset,
  pixelRatioFor,
} from './quality-presets.ts';

describe('Mobile quality preset (MVP-PERF-02)', () => {
  it('is 30 fps, a lower pixel ratio, and 5 dynamic props', () => {
    expect(PRESETS.mobile.targetFps).toBe(30);
    expect(PRESETS.mobile.maxDynamicProps).toBe(5);
    expect(PRESETS.mobile).toMatchObject({ shadows: false, postProcessing: false });
    expect(PRESETS.high).toMatchObject({ shadows: true, postProcessing: true });
    expect(PRESETS.mobile.maxPixelRatio).toBeLessThan(PRESETS.high.maxPixelRatio);
    for (const p of [PRESETS.low, PRESETS.medium, PRESETS.high]) expect(p.maxDynamicProps).toBe(8);
  });

  it('is chosen for a touch-first device and High otherwise; ?quality= wins', () => {
    expect(choosePreset('', { coarsePointer: true }).name).toBe('mobile');
    expect(choosePreset('', { coarsePointer: false }).name).toBe('high');
    expect(choosePreset('?quality=low', { coarsePointer: true }).name).toBe('low');
    expect(choosePreset('?quality=mobile', { coarsePointer: false }).name).toBe('mobile');
    expect(choosePreset('?quality=bogus', { coarsePointer: false }).name).toBe('high');
  });

  it('caps the pixel ratio by the preset and the dynamic scale', () => {
    expect(pixelRatioFor(PRESETS.mobile, 3)).toBe(1.25);
    expect(pixelRatioFor(PRESETS.mobile, 1)).toBe(1);
    expect(pixelRatioFor(PRESETS.high, 3)).toBe(2);
    expect(pixelRatioFor(PRESETS.mobile, 3, 0.8)).toBeCloseTo(1, 9);
    expect(pixelRatioFor(PRESETS.mobile, 3, 0.1)).toBeCloseTo(1.25 * 0.5, 9);
  });
});

describe('frame cap', () => {
  const drawn = (fps: number, hz: number, seconds: number): number => {
    const l = new FrameLimiter(fps);
    let n = 0;
    for (let i = 0; i < seconds * hz; i++) if (l.accept((i * 1000) / hz)) n++;
    return n;
  };

  it('draws 30 frames a second on a 60 Hz display, and 30 on a 120 Hz one', () => {
    expect(drawn(30, 60, 10)).toBe(300);
    expect(drawn(30, 120, 10)).toBe(300);
  });

  it('does not limit when the target is 0', () => {
    expect(drawn(0, 60, 1)).toBe(60);
  });
});

describe('dynamic resolution', () => {
  const run = (d: DynamicResolution, ms: number, frames: number): void => {
    for (let i = 0; i < frames; i++) d.push(ms);
  };

  it('steps down when frames are over budget and stops at the preset minimum', () => {
    const d = new DynamicResolution(PRESETS.mobile);
    run(d, 50, 30);
    expect(d.scale).toBeCloseTo(0.9, 9);
    run(d, 50, 30 * 20);
    expect(d.scale).toBe(PRESETS.mobile.minScale);
  });

  it('climbs back slowly, never above 1, and ignores a single hitch', () => {
    const d = new DynamicResolution(PRESETS.mobile);
    run(d, 50, 60);
    const low = d.scale;
    run(d, 20, 30 * 3);
    expect(d.scale).toBe(low);
    run(d, 20, 30 * 200);
    expect(d.scale).toBe(1);
    const e = new DynamicResolution(PRESETS.mobile);
    run(e, 33, 29);
    e.push(100);
    expect(e.scale).toBe(1);
  });

  it('reports a preset that is too heavy only after the scale has run out', () => {
    const d = new DynamicResolution(PRESETS.high);
    run(d, 40, 30 * 3);
    expect(d.scale).toBe(PRESETS.high.minScale);
    expect(d.struggling).toBe(false);
    run(d, 40, 30 * 4);
    expect(d.struggling).toBe(true);
    // One good spell in between starts the count again.
    const e = new DynamicResolution(PRESETS.high);
    run(e, 40, 30 * 6);
    run(e, 16, 30);
    run(e, 40, 30 * 3);
    expect(e.struggling).toBe(false);
  });

  it('steps from High to Medium to Low and no further', () => {
    expect(lighterPreset(PRESETS.high)).toBe(PRESETS.medium);
    expect(lighterPreset(PRESETS.medium)).toBe(PRESETS.low);
    expect(lighterPreset(PRESETS.low)).toBeUndefined();
    expect(lighterPreset(PRESETS.mobile)).toBeUndefined();
  });

  it('holds steady on a frame time near the budget', () => {
    const d = new DynamicResolution(PRESETS.mobile);
    run(d, 33, 30 * 20);
    expect(d.scale).toBe(1);
  });
});
