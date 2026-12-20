import { describe, expect, it } from 'vitest';
import { snapshotLength } from '@hvf/core';
import { backendFromQuery, interpolateSnapshots } from './interpolate.ts';

function snap(tick: number, x: number, quat: [number, number, number, number]): Float32Array {
  const s = new Float32Array(snapshotLength(1));
  s.set([tick, 1, 0, 1, x, 0, 0, ...quat]);
  return s;
}

describe('interpolateSnapshots', () => {
  it('lerps positions and keeps quaternions unit length', () => {
    const out = new Float32Array(snapshotLength(1));
    const half = Math.SQRT1_2;
    interpolateSnapshots(snap(1, 0, [0, 0, 0, 1]), snap(2, 1, [0, half, 0, half]), 0.5, out);
    expect(out[0]).toBe(2);
    expect(out[4]).toBeCloseTo(0.5, 6);
    const q = Array.from(out.subarray(7, 11));
    expect(Math.hypot(...q)).toBeCloseTo(1, 6);
  });

  it('takes the shortest arc when quaternion signs differ', () => {
    const out = new Float32Array(snapshotLength(1));
    interpolateSnapshots(snap(1, 0, [0, 0, 0, 1]), snap(2, 0, [0, 0, 0, -1]), 0.5, out);
    expect(Math.abs(out[10] as number)).toBeCloseTo(1, 6);
  });
});

describe('backendFromQuery', () => {
  it('reads the backend override and defaults to auto', () => {
    expect(backendFromQuery('?backend=webgl2')).toBe('webgl2');
    expect(backendFromQuery('?backend=vulkan')).toBe('auto');
    expect(backendFromQuery('')).toBe('auto');
  });
});
