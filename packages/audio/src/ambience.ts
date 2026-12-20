import { AudioRng } from './voice.ts';

/**
 * Night room tone (MVP-AUD-04): a clock ticking, a fan humming, and a car passing far away now
 * and then. The scheduler decides when the clock and the car start; the engine plays them.
 */
export type AmbienceEvent = 'tick' | 'tock' | 'car';

/** Seconds between two cars, min and max. */
export const CAR_EVERY: readonly [number, number] = [18, 40];

export class AmbienceScheduler {
  private clockTimer = 0;
  private carTimer: number;
  private flip = false;
  private readonly rng: AudioRng;

  constructor(rng = new AudioRng(0x51ed270b)) {
    this.rng = rng;
    this.carTimer = rng.range(CAR_EVERY[0] / 2, CAR_EVERY[1] / 2);
  }

  update(dt: number): AmbienceEvent[] {
    const out: AmbienceEvent[] = [];
    this.clockTimer -= dt;
    while (this.clockTimer <= 0) {
      out.push(this.flip ? 'tock' : 'tick');
      this.flip = !this.flip;
      this.clockTimer += 1;
    }
    this.carTimer -= dt;
    if (this.carTimer <= 0) {
      out.push('car');
      this.carTimer = this.rng.range(CAR_EVERY[0], CAR_EVERY[1]);
    }
    return out;
  }
}
