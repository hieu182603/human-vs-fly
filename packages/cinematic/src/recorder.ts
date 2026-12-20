import { SIM_HZ } from '@hvf/core';

/**
 * Replay recorder (MVP-TECH-02). The sim worker calls record() once per tick with the same two
 * buffers the renderer reads (agent snapshot and pose). It only copies numbers out and never
 * touches the sim, so the match state hash cannot change because of it. The last 15 s are kept
 * in a ring; a cinematic is cut from it and played from copies.
 *
 * Deviation from the TDD wording ("Command ring + snapshot every 0.5 s, re-simulated in a
 * second Simulation"): the sim has no way to save and restore every system (flight, hands, AI,
 * Rapier), so a cinematic replays the recorded render frames of every tick instead. That is
 * exact by construction (the frame IS the match state the renderer drew) and costs no extra CPU.
 */
/** 15 s of 120 Hz ticks, the same length as @hvf/replay. */
export const REPLAY_FRAME_CAPACITY = 15 * SIM_HZ;

export interface ReplayFrame {
  readonly tick: number;
  /** Agent snapshot (@hvf/core snapshot layout). */
  readonly agents: Float32Array;
  /** Pose buffer (@hvf/core pose layout). */
  readonly pose: Float32Array;
}

export class ReplayRecorder {
  readonly capacity: number;
  private agentsSlab = new Float32Array(0);
  private poseSlab = new Float32Array(0);
  private ticks: Int32Array;
  private agentsLen = 0;
  private poseLen = 0;
  private start = 0;
  private count = 0;

  constructor(capacity: number = REPLAY_FRAME_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity <= 0)
      throw new Error('capacity must be a positive integer');
    this.capacity = capacity;
    this.ticks = new Int32Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.start = 0;
    this.count = 0;
  }

  /** Copies one tick in. A change of buffer size (new match) starts the ring over. */
  record(tick: number, agents: Float32Array, pose: Float32Array): void {
    if (agents.length !== this.agentsLen || pose.length !== this.poseLen) {
      this.agentsLen = agents.length;
      this.poseLen = pose.length;
      this.agentsSlab = new Float32Array(this.capacity * agents.length);
      this.poseSlab = new Float32Array(this.capacity * pose.length);
      this.clear();
    }
    const slot = (this.start + this.count) % this.capacity;
    if (this.count < this.capacity) this.count++;
    else this.start = (this.start + 1) % this.capacity;
    this.ticks[slot] = tick;
    this.agentsSlab.set(agents, slot * this.agentsLen);
    this.poseSlab.set(pose, slot * this.poseLen);
  }

  /** i = 0 is the oldest kept frame. The arrays are views: valid until that slot is overwritten. */
  at(i: number): ReplayFrame | undefined {
    if (i < 0 || i >= this.count) return undefined;
    const slot = (this.start + i) % this.capacity;
    return {
      tick: this.ticks[slot] as number,
      agents: this.agentsSlab.subarray(slot * this.agentsLen, (slot + 1) * this.agentsLen),
      pose: this.poseSlab.subarray(slot * this.poseLen, (slot + 1) * this.poseLen),
    };
  }

  get oldestTick(): number | undefined {
    return this.at(0)?.tick;
  }

  get newestTick(): number | undefined {
    return this.at(this.count - 1)?.tick;
  }

  /** Independent copies of every kept frame with fromTick <= tick <= toTick, oldest first. */
  copyRange(fromTick: number, toTick: number): ReplayFrame[] {
    const out: ReplayFrame[] = [];
    for (let i = 0; i < this.count; i++) {
      const f = this.at(i) as ReplayFrame;
      if (f.tick < fromTick || f.tick > toTick) continue;
      out.push({ tick: f.tick, agents: f.agents.slice(), pose: f.pose.slice() });
    }
    return out;
  }
}
