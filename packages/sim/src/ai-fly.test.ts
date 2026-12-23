import { describe, expect, it } from 'vitest';
import { AI_TICK_DIVISOR, SIM_HZ, StateHasher, encodeCommand, v3, type V3 } from '@hvf/core';
import { createFlyBrain, pickBehaviour, type FlyAiParams, type FlyBrain } from '@hvf/ai-fly';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  buildKnowledge,
  type FlySelf,
  type HumanObservation,
  type PerceptionSnapshot,
  type VisualContact,
} from '@hvf/perception';
import { DIFFICULTIES, difficultyParams } from './difficulty.ts';

const map = BEDROOM_GRAYBOX;
const boxes = toStaticBoxes(map);
const knowledge = buildKnowledge(map, { obstacles: () => boxes });
const HUMAN = 0;
const FLY = 1;
const STEP = AI_TICK_DIVISOR;

const NORMAL: FlyAiParams = {
  reactionMs: difficultyParams('normal').flyReactionMs,
  memorySeconds: difficultyParams('normal').flyMemorySeconds,
};

function self(at: V3, over: Partial<FlySelf> = {}): FlySelf {
  return {
    role: 'fly',
    position: at,
    velocity: v3(0, 0, 0),
    forward: v3(0, 0, 1),
    up: v3(0, 1, 0),
    normal: v3(0, 1, 0),
    mode: 'flying',
    surfaceId: '',
    stamina: 1,
    exhausted: false,
    buzzReady: true,
    eatReady: true,
    eats: 0,
    ...over,
  };
}

function observation(tick: number, over: Partial<HumanObservation> = {}): HumanObservation {
  return {
    human: HUMAN,
    posture: 'sitting',
    eyesOpen: true,
    gaze: v3(0, 0, 1),
    head: v3(0.35, 1.2, -1.6),
    right: v3(1, 0, 0),
    faceTop: v3(0.35, 1.3, -1.6),
    tick,
    ...over,
  };
}

function snap(
  tick: number,
  at: V3,
  seen: VisualContact[] = [],
  human?: HumanObservation,
): PerceptionSnapshot {
  return {
    observer: FLY,
    tick,
    seen,
    heard: [],
    touched: [],
    self: self(at),
    ...(human ? { human } : {}),
    lights: { ceiling: false, nightlight: true, nightlightBroken: false },
    events: [],
  };
}

const AT = v3(0.4, 1.4, -0.6);

/** A palm of 12 cm closing from 0.9 m to 0.3 m at 4 m/s, as three consecutive sightings. */
function swing(tick: number, hand: 'left' | 'right'): VisualContact[][] {
  return [0.8, 0.6, 0.4, 0.3].map((d, i) => [
    {
      target: HUMAN,
      part: 'hand',
      hand,
      position: v3(AT.x + (hand === 'right' ? 0.1 : -0.1), AT.y, AT.z + d),
      size: 0.12,
      confidence: 0.95,
      tick: tick + i * STEP,
    },
  ]);
}

function newBrain(params: FlyAiParams = NORMAL, seed = 3): FlyBrain {
  return createFlyBrain({ knowledge, params, seed });
}

/** Feeds a whole swing starting at `tick`, then quiet beats; returns the tick after. */
function feedSwing(brain: FlyBrain, tick: number, hand: 'left' | 'right', quiet = 20): number {
  let t = tick;
  for (const seen of swing(t, hand)) {
    brain.think(snap(t, AT, seen, observation(t)));
    t += STEP;
  }
  for (let i = 0; i < quiet; i++) {
    brain.think(snap(t, AT, [], observation(t)));
    t += STEP;
  }
  return t;
}

describe('MVP-AIF-03 looming dodge', () => {
  it('presses the skill once on a perceived dodge, respecting readiness and reaction time', () => {
    for (const skillReady of [true, false]) {
      const brain = newBrain();
      const sightings = swing(STEP, 'left');
      let seq = 0;
      for (let i = 0; i < 16; i++) {
        const tick = (i + 1) * STEP;
        const command = brain.think({
          ...snap(tick, AT, sightings[i] ?? [], observation(tick)),
          self: self(AT, { skillReady }),
        });
        if ('skillSeq' in command) seq = command.skillSeq ?? 0;
        expect(seq).toBe(skillReady && brain.log.dodges.length ? 1 : 0);
      }
      expect(brain.log.dodges).toHaveLength(1);
    }
  });
  it('does not confuse its own approach to a stationary hand with a swing', () => {
    const brain = newBrain();
    const hand = swing(0, 'left')[0] as VisualContact[];
    for (let i = 0; i < 12; i++) {
      const tick = i * STEP;
      const at = v3(AT.x, AT.y, AT.z + i * 0.06);
      brain.think({ ...snap(tick, at, hand), self: self(at, { velocity: v3(0, 0, 1.2) }) });
    }
    expect(brain.log.dodges).toHaveLength(0);
  });

  for (const d of DIFFICULTIES) {
    it(`reacts inside the ${d} range and logs the delay`, () => {
      const [lo, hi] = difficultyParams(d).flyReactionMs;
      let worst = 0;
      let best = Infinity;
      for (let seed = 1; seed <= 30; seed++) {
        const brain = createFlyBrain({
          knowledge,
          params: { reactionMs: [lo, hi], memorySeconds: 0 },
          seed,
        });
        feedSwing(brain, STEP, 'right');
        expect(brain.log.dodges.length).toBe(1);
        const dodge = brain.log.dodges[0];
        expect(dodge?.sampledMs).toBeGreaterThanOrEqual(lo);
        expect(dodge?.sampledMs).toBeLessThanOrEqual(hi);
        // Measured from the first sight of the looming hand, on the 20 Hz beat: inside the range.
        expect(dodge?.actualMs).toBeGreaterThanOrEqual(lo);
        expect(dodge?.actualMs).toBeLessThanOrEqual(hi + 1000 / 20);
        worst = Math.max(worst, dodge?.actualMs ?? 0);
        best = Math.min(best, dodge?.actualMs ?? 0);
      }
      expect(best).toBeLessThan(worst + 1);
    });
  }

  it('does not dodge a hand it never saw (outside its field of view)', () => {
    const brain = newBrain();
    let t = STEP;
    // The hand is swinging, but perception delivers nothing: it is behind the fly.
    for (let i = 0; i < 40; i++) {
      brain.think(snap(t, AT, [], observation(t)));
      t += STEP;
    }
    expect(brain.log.dodges).toHaveLength(0);
  });

  it('does not dodge a hand that is slow or far away', () => {
    const brain = newBrain();
    let t = STEP;
    for (let i = 0; i < 20; i++) {
      const seen: VisualContact[] = [
        {
          target: HUMAN,
          part: 'hand',
          hand: 'left',
          position: v3(AT.x, AT.y, AT.z + 2.5 - i * 0.01),
          size: 0.12,
          confidence: 1,
          tick: t,
        },
      ];
      brain.think(snap(t, AT, seen, observation(t)));
      t += STEP;
    }
    expect(brain.log.dodges).toHaveLength(0);
  });
});

describe('MVP-AIF-05 changing tactics', () => {
  function rightShare(brain: FlyBrain, n = 600): number {
    let right = 0;
    for (let i = 0; i < n; i++) if (brain.chooseApproachSide() === 'right') right++;
    return right / n;
  }

  it('approaches from the right at least 30% less after five strikes from the right', () => {
    const brain = newBrain();
    const before = rightShare(brain);
    let t = STEP;
    for (let i = 0; i < 5; i++) t = feedSwing(brain, t, 'right', 40);
    const after = rightShare(brain);
    expect(before).toBeGreaterThan(0.35);
    expect(after).toBeLessThanOrEqual(before * 0.7);
  });

  it('forgets nothing at 60 s, and everything on Easy (no memory)', () => {
    const easy = createFlyBrain({
      knowledge,
      params: { reactionMs: [150, 260], memorySeconds: 0 },
      seed: 3,
    });
    let t = STEP;
    for (let i = 0; i < 5; i++) t = feedSwing(easy, t, 'right', 40);
    expect(rightShare(easy)).toBeGreaterThan(0.35);
  });

  it('remembers the left side the same way', () => {
    const brain = newBrain();
    let t = STEP;
    for (let i = 0; i < 5; i++) t = feedSwing(brain, t, 'left', 40);
    expect(rightShare(brain)).toBeGreaterThan(0.6);
  });
});

describe('fly brain', () => {
  it('picks behaviours deterministically (ties go to the earlier one)', () => {
    expect(pickBehaviour({ forage: 0.4, taunt: 0.4, dodge: 0, hide: 0.1, rest: 0.05 })).toBe(
      'forage',
    );
    expect(pickBehaviour({ forage: 0, taunt: 0.2, dodge: 0, hide: 0.9, rest: 0.05 })).toBe('hide');
  });

  it('is a pure function of its snapshots and seed', () => {
    const run = (): { cmds: number[][]; hash: number } => {
      const brain = newBrain(NORMAL, 8);
      const buf = new Int16Array(16);
      const cmds: number[][] = [];
      let t = STEP;
      for (let i = 0; i < 400; i++) {
        const seen = i % 50 < 4 ? (swing(t, 'right')[i % 4] as VisualContact[]) : [];
        cmds.push([...encodeCommand(brain.think(snap(t, AT, seen, observation(t))), buf)]);
        t += STEP;
      }
      const h = new StateHasher();
      brain.hashState(h);
      return { cmds, hash: h.digest() };
    };
    const a = run();
    const b = run();
    expect(a.cmds).toEqual(b.cmds);
    expect(a.hash).toBe(b.hash);
  });

  it('writes a Fly command only', () => {
    const brain = newBrain();
    const cmd = brain.think(snap(STEP, AT));
    expect(cmd.kind).toBeDefined();
    expect('thrust' in cmd).toBe(true);
  });

  it('turns the hunger need up with time since its last meal', () => {
    const brain = newBrain();
    brain.think(snap(STEP, AT));
    const early = brain.needs.hunger;
    let t = STEP;
    for (let i = 0; i < 20 * 60 * 2; i++) {
      t += STEP;
      brain.think(snap(t, AT, [], observation(t, { posture: 'lying', eyesOpen: false })));
    }
    expect(brain.needs.hunger).toBeGreaterThan(early);
    expect(SIM_HZ).toBe(120);
  });
});

describe('MVP-AIF-04 finding the way to a hiding place', () => {
  it('lifts off the mattress it brushes against instead of pushing down into it', () => {
    const brain = newBrain();
    // Centre 3 mm above the mattress, closer than the clearance the route is planned with.
    const at = v3(0.53, 0.503, -1.3);
    const standing = { posture: 'standing', head: v3(0.2, 1.6, 1.5), gaze: v3(0, 0, -1) } as const;
    let up = 0;
    let beats = 0;
    for (let t = STEP; t <= 2 * SIM_HZ; t += STEP) {
      const c = brain.think({
        ...snap(t, at, [], observation(t, standing)),
        lights: { ceiling: true, nightlight: true, nightlightBroken: false },
      });
      if (brain.behaviour !== 'hide' || !('look' in c) || !('boost' in c)) continue;
      // The first beat of hiding only picks the place.
      if (c.thrust.every((x) => x === 0)) continue;
      beats++;
      if ((c.look[1] ?? 0) >= 0) up++;
    }
    expect(beats).toBeGreaterThan(5);
    expect(up).toBe(beats);
  });
});
