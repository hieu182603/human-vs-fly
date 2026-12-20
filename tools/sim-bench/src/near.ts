import {
  POSE_HAND_HEADER,
  SIM_HZ,
  SeededRng,
  poseHandOffset,
  readPoseFly,
  segmentPointDistance,
  vFromArray,
  writeSnapshot,
  type SimEvent,
} from '../../../packages/core/src/index.ts';
import { ReplayRecorder, type ReplayFrame } from '../../../packages/cinematic/src/recorder.ts';
import { agentPosition } from '../../../packages/cinematic/src/shot.ts';
import { CAPSULE_RADII, CAPSULE_STRIDE } from '../../../packages/hands/src/index.ts';
import { DEFAULT_FLY_PARAMS } from '../../../packages/flight/src/index.ts';
import { defaultFactory } from './runner.ts';

export const PER_CLASS = 25;
const HALF = SIM_HZ / 2;
const WINDOW = HALF * 2 + 1;

/** World coordinates in tenths of a millimetre, sampled at the actual sim tick rate. */
export interface ReviewFrame {
  tick: number;
  fly: number[];
  hands: number[][];
}

export interface ReviewClip {
  seed: number;
  eventTick: number;
  frames: ReviewFrame[];
}

export interface Candidate {
  clip: ReviewClip;
  predicted: boolean;
}

function toFrame(f: ReplayFrame): ReviewFrame {
  const p = agentPosition(f.agents, readPoseFly(f.pose, 0).agent);
  if (!p) throw new Error('Replay missing the fly');
  const unit = (m: number): number => Math.round(m * 10000);
  const hands = [0, 1].map((side) => {
    const o = poseHandOffset(side) + POSE_HAND_HEADER;
    return Array.from(f.pose.subarray(o, o + CAPSULE_RADII.length * CAPSULE_STRIDE), unit);
  });
  return { tick: f.tick, fly: [p.x, p.y, p.z].map(unit), hands };
}

/** Keep controls challenging. Do not use the event's own reported distance for review. */
function closePass(frames: ReplayFrame[], side: number): boolean {
  for (const f of frames.slice(HALF - 12, HALF + 1)) {
    const fly = agentPosition(f.agents, readPoseFly(f.pose, 0).agent);
    if (!fly) continue;
    const first = poseHandOffset(side) + POSE_HAND_HEADER;
    for (const [i, radius] of CAPSULE_RADII.entries()) {
      const o = first + i * CAPSULE_STRIDE;
      const d = segmentPointDistance(vFromArray(f.pose, o), vFromArray(f.pose, o + 3), fly).dist;
      if (d - radius - DEFAULT_FLY_PARAMS.radius <= 0.06) return true;
    }
  }
  return false;
}

/** Before any cinematic cooldown: compare the detector with independent human judgments. */
export class NearSampler {
  private readonly recorder = new ReplayRecorder(WINDOW);
  private readonly pending = new Map<number, { predicted: boolean; side: number }>();
  private lastTrigger = -Infinity;
  private lastCut = -Infinity;

  record(seed: number, f: ReplayFrame, events: readonly SimEvent[]): Candidate | null {
    this.recorder.record(f.tick, f.agents, f.pose);
    const trigger = events.find((e) => e.type === 'NearMiss');
    const miss = events.find((e) => e.type === 'StrikeMissed');
    if (trigger) this.lastTrigger = f.tick;
    if (trigger || miss) {
      this.pending.set(f.tick + HALF, {
        predicted: Boolean(trigger),
        side: miss?.hand === 'right' ? 1 : 0,
      });
    }
    const item = this.pending.get(f.tick);
    if (!item) return null;
    this.pending.delete(f.tick);
    // The shot's centre is the snapshot immediately after the event. Reject overlapping
    // samples or a nominal control with another NearMiss anywhere in its window.
    const start = f.tick - WINDOW + 1;
    if (start <= this.lastCut || (!item.predicted && this.lastTrigger >= start)) return null;
    const frames = this.recorder.copyRange(start, f.tick);
    if (frames.length !== WINDOW || (!item.predicted && !closePass(frames, item.side))) return null;
    this.lastCut = f.tick;
    return {
      predicted: item.predicted,
      clip: { seed, eventTick: f.tick - HALF - 1, frames: frames.map(toFrame) },
    };
  }
}

/** Both controllers are the game's bots, with the usual countdown and no injected Commands. */
export async function captureMatch(seed: number): Promise<Candidate[]> {
  const sim = await defaultFactory(seed, 180, 'normal');
  const sampler = new NearSampler();
  const out: Candidate[] = [];
  const agents = writeSnapshot(sim.world);
  let pose = sim.writePose();
  while (!sim.summary()) {
    if (sim.world.tick > 190 * SIM_HZ) throw new Error(`Unfinished match with seed ${seed}`);
    const events = sim.step(false);
    if (sim.match?.state.rage.phase === 'pending') sim.endCinematic();
    writeSnapshot(sim.world, agents);
    pose = sim.writePose(pose);
    const sample = sampler.record(seed, { tick: sim.world.tick, agents, pose }, events);
    if (sample) out.push(sample);
  }
  return out;
}

export const clipId = (c: ReviewClip): string => `${c.seed}-${c.eventTick}`;

/** Keep the event outcomes in a separate file that the reviewer never loads. */
export function splitReview(
  candidates: Candidate[],
  seed: number,
): {
  clips: ReviewClip[];
  predictions: Record<string, boolean>;
} {
  const shuffled = candidates.slice();
  const rng = new SeededRng(seed);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    const tmp = shuffled[i] as Candidate;
    shuffled[i] = shuffled[j] as Candidate;
    shuffled[j] = tmp;
  }
  const clips = shuffled.map((c) => c.clip);
  const predictions = Object.fromEntries(shuffled.map((c) => [clipId(c.clip), c.predicted]));
  if (Object.keys(predictions).length !== clips.length) throw new Error('Duplicate sample');
  return { clips, predictions };
}

/** Refuse partial, unbalanced or mismatched sets. Neither missing nor null means "no". */
export function scoreReview(predictions: Record<string, boolean>, labels: Record<string, boolean>) {
  const entries = Object.entries(predictions);
  if (
    entries.length !== PER_CLASS * 2 ||
    Object.keys(labels).length !== entries.length ||
    entries.filter(([, predicted]) => predicted === true).length !== PER_CLASS
  )
    throw new Error('Expected 25 triggers, 25 controls and 50 reviewer labels');
  let falsePositive = 0;
  let falseNegative = 0;
  for (const [id, predicted] of entries) {
    const label = labels[id];
    if (typeof predicted !== 'boolean' || typeof label !== 'boolean')
      throw new Error(`Missing or invalid label for ${id}`);
    if (predicted && !label) falsePositive++;
    if (!predicted && label) falseNegative++;
  }
  const correct = entries.length - falsePositive - falseNegative;
  const accuracy = correct / entries.length;
  return {
    correct,
    total: entries.length,
    falsePositive,
    falseNegative,
    accuracy,
    pass: accuracy >= 0.9,
  };
}
