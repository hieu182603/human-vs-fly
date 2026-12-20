import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  POSE_HAND_HEADER,
  SIM_HZ,
  poseHandOffset,
  writeSnapshot,
  type SimEvent,
} from '../../../packages/core/src/index.ts';
import { agentPosition } from '../../../packages/cinematic/src/shot.ts';
import { defaultFactory } from './runner.ts';
import { NearSampler, clipId, scoreReview, splitReview, type Candidate } from './near.ts';
import { reviewPage } from './near-review.ts';

describe('MVP-HIT-07 blind review', () => {
  it('cuts a whole second of actual AI poses around a supplied event and isolates the key', async () => {
    const sim = await defaultFactory(5, 4, 'normal');
    while (sim.match?.state.phase === 'countdown') sim.step(false);
    const sampler = new NearSampler();
    const clips: Candidate[] = [];
    const centre = sim.world.tick + SIM_HZ / 2;
    for (let i = 0; i <= SIM_HZ; i++) {
      const tick = sim.world.tick;
      sim.step(false);
      const events: SimEvent[] =
        tick === centre
          ? [
              { type: 'StrikeMissed', tick, human: 0, hand: 'right' },
              { type: 'NearMiss', tick, fly: 1, distanceM: 0.002 },
            ]
          : [];
      const clip = sampler.record(
        5,
        {
          tick: sim.world.tick,
          agents: writeSnapshot(sim.world),
          pose: sim.writePose(),
        },
        events,
      );
      if (clip) clips.push(clip);
    }
    expect(clips).toHaveLength(1);
    const result = splitReview(clips, 5);
    const clip = result.clips[0];
    if (!clip) throw new Error('No clip');
    expect(result.predictions).toEqual({ [clipId(clip)]: true });
    expect(clip.eventTick).toBe(centre);
    expect(clip.frames).toHaveLength(SIM_HZ + 1);
    expect(clip.frames[SIM_HZ / 2]?.tick).toBe(centre + 1);
    expect(clip.frames[0]?.fly).not.toEqual(clip.frames.at(-1)?.fly);
    expect(clip.frames[0]?.hands.map((h) => h.length)).toEqual([114, 114]);
    const html = reviewPage(result.clips);
    expect(html).toContain('<canvas');
    expect(html).toContain('labels.json');
    expect(html).not.toMatch(/predicted|predictions|distanceM|fetch\(/);
    expect(() => new Script(html.split('<script>')[1]?.split('</script>')[0] ?? '!')).not.toThrow();
  });

  it('uses only close missed strikes as controls and excludes overlapping triggers', async () => {
    const sim = await defaultFactory(3, 4, 'normal');
    const agents = writeSnapshot(sim.world);
    const pose = sim.writePose();
    const fly = agentPosition(agents, 1);
    if (!fly) throw new Error('No fly');
    for (const kind of ['far', 'close', 'overlap']) {
      const sampler = new NearSampler();
      const clips: Candidate[] = [];
      const copy = pose.slice();
      if (kind !== 'far')
        copy.set([fly.x + 0.04, fly.y, fly.z], poseHandOffset(0) + POSE_HAND_HEADER);
      for (let tick = 0; tick <= SIM_HZ; tick++) {
        const events: SimEvent[] = [];
        if (tick === SIM_HZ / 2)
          events.push({ type: 'StrikeMissed', tick, human: 0, hand: 'left' });
        if (kind === 'overlap' && tick === SIM_HZ / 2 + 1)
          events.push({ type: 'NearMiss', tick, fly: 1, distanceM: 0.002 });
        const sample = sampler.record(3, { tick: tick + 1, agents, pose: copy }, events);
        if (sample) clips.push(sample);
      }
      expect(clips.map((c) => c.predicted)).toEqual(kind === 'close' ? [false] : []);
    }
  });

  it('requires 50 matching independent labels and at least 45 correct', () => {
    const key = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String(i), i < 25]));
    const labels = { ...key };
    for (const i of [0, 1, 2, 33, 34]) labels[i] = !labels[i];
    expect(scoreReview(key, labels)).toEqual({
      correct: 45,
      total: 50,
      accuracy: 0.9,
      pass: true,
      falsePositive: 3,
      falseNegative: 2,
    });
    labels[3] = false;
    expect(scoreReview(key, labels).pass).toBe(false);
    delete labels[4];
    expect(() => scoreReview(key, labels)).toThrow();
    labels[50] = false;
    expect(() => scoreReview(key, labels)).toThrow();
    expect(() => scoreReview({ ...key, 0: false }, key)).toThrow();
  });
});
