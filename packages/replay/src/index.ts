import { SIM_HZ } from '@hvf/core';

/**
 * Replay buffer (TDD 3.8): the last 15 seconds of Commands every tick plus a full snapshot every
 * 0.5 s. Cinematics re-simulate from a snapshot in a separate core instance; multiplayer lag
 * compensation rewinds the same way.
 */
export const REPLAY_SECONDS = 15;
export const KEYFRAME_INTERVAL_TICKS = SIM_HZ / 2;
export const REPLAY_TICKS = REPLAY_SECONDS * SIM_HZ;

/** Fixed-capacity ring buffer; oldest items are overwritten. */
export class RingBuffer<T> {
  private readonly items: (T | undefined)[];
  private start = 0;
  private count = 0;

  readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    if (!Number.isInteger(capacity) || capacity <= 0)
      throw new Error('capacity must be a positive integer');
    this.items = new Array<T | undefined>(capacity);
  }

  push(item: T): void {
    const end = (this.start + this.count) % this.capacity;
    this.items[end] = item;
    if (this.count < this.capacity) this.count++;
    else this.start = (this.start + 1) % this.capacity;
  }

  get size(): number {
    return this.count;
  }

  /** i = 0 is the oldest item still kept. */
  at(i: number): T | undefined {
    if (i < 0 || i >= this.count) return undefined;
    return this.items[(this.start + i) % this.capacity];
  }

  toArray(): T[] {
    return Array.from({ length: this.count }, (_, i) => this.at(i) as T);
  }
}

export interface TickRecord {
  readonly tick: number;
  /** One quantized Command per agent, in agent order. */
  readonly commands: readonly Int16Array[];
  readonly stateHash: number;
}
