import { describe, expect, it } from 'vitest';
import { REPLAY_TICKS, RingBuffer } from './index.ts';

describe('RingBuffer', () => {
  it('keeps the newest items in order after wrapping', () => {
    const rb = new RingBuffer<number>(3);
    for (let i = 1; i <= 5; i++) rb.push(i);
    expect(rb.size).toBe(3);
    expect(rb.toArray()).toEqual([3, 4, 5]);
    expect(rb.at(0)).toBe(3);
    expect(rb.at(3)).toBeUndefined();
  });

  it('holds 15 seconds of 120 Hz ticks', () => {
    expect(REPLAY_TICKS).toBe(1800);
  });

  it('rejects a non-positive capacity', () => {
    expect(() => new RingBuffer(0)).toThrow();
  });
});
