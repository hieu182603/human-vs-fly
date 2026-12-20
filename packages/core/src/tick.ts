/**
 * Fixed-tick timing. The simulation never reads wall-clock time: it only counts ticks.
 * See docs/adr/0002-sim-in-worker-fixed-tick.md.
 */
export const SIM_HZ = 120;
export const SUBSTEPS_PER_TICK = 4;
export const SUBSTEP_HZ = SIM_HZ * SUBSTEPS_PER_TICK; // 480 Hz for fly flight and hand hits
export const AI_HZ = 20;
export const AI_TICK_DIVISOR = SIM_HZ / AI_HZ; // AI thinks every 6th tick

export const TICK_SECONDS = 1 / SIM_HZ;
export const SUBSTEP_SECONDS = 1 / SUBSTEP_HZ;

/** Upper bound of ticks run for one real-time frame, so a stalled tab cannot spiral. */
export const MAX_TICKS_PER_ADVANCE = 8;

/**
 * Turns real elapsed milliseconds (from the host: worker timer, Node loop) into a whole number of
 * sim ticks. Lives in core so every host uses the same rule, but it is only called by hosts,
 * never by systems.
 */
export class FixedStepper {
  private accumulatorMs = 0;
  readonly tickMs = 1000 / SIM_HZ;

  /** Adds elapsed time and returns how many ticks to run now. */
  advance(elapsedMs: number): number {
    if (!(elapsedMs > 0)) return 0;
    this.accumulatorMs += elapsedMs;
    let ticks = Math.floor(this.accumulatorMs / this.tickMs);
    if (ticks > MAX_TICKS_PER_ADVANCE) {
      ticks = MAX_TICKS_PER_ADVANCE;
      this.accumulatorMs = 0; // drop the backlog instead of fast-forwarding
      return ticks;
    }
    this.accumulatorMs -= ticks * this.tickMs;
    return ticks;
  }

  /** 0..1 fraction of the next tick already elapsed; the renderer uses it to interpolate. */
  get alpha(): number {
    return this.accumulatorMs / this.tickMs;
  }
}
