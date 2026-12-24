import { describe, expect, it } from 'vitest';
import {
  AI_TICK_DIVISOR,
  CommandKind,
  HumanFlag,
  SIM_HZ,
  SeededRng,
  StateHasher,
  createWorld,
  decodeCommand,
  encodeCommand,
  v3,
  vAdd,
  type AgentId,
  type SimEvent,
  type V3,
  type WorldState,
} from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  buildKnowledge,
  type FlyView,
  type HumanSelf,
  type HumanView,
  type PerceptionSnapshot,
  type PerceptionSources,
  type VisualContact,
} from '@hvf/perception';
import {
  ANNOYANCE_EVENTS,
  EMOTION_LEVELS,
  EMOTION_PARAMS,
  EMOTION_THRESHOLDS,
  HUMAN_AI_STATES,
  MEMORY_TICKS,
  annoyanceToLevel,
  createEmotionSystem,
  createHumanBrain,
  findPath,
  nearestNode,
  sampleReactionMs,
  transitionAllowed,
  type HumanAiState,
} from '@hvf/ai-human';

const map = BEDROOM_GRAYBOX;
const boxes = toStaticBoxes(map);
const knowledge = buildKnowledge(map, { obstacles: () => boxes });
const HUMAN: AgentId = 0;
const FLY: AgentId = 1;

describe('annoyanceToLevel', () => {
  it('follows the GDD 2.4 bands, including the edges', () => {
    const cases: [number, string][] = [
      [0, 'calm'],
      [19, 'calm'],
      [20, 'irritated'],
      [39.9, 'irritated'],
      [40, 'annoyed'],
      [59, 'annoyed'],
      [60, 'angry'],
      [79, 'angry'],
      [80, 'rage'],
      [100, 'rage'],
    ];
    for (const [a, level] of cases) expect(annoyanceToLevel(a), `annoyance ${a}`).toBe(level);
  });

  it('clamps values outside 0..100', () => {
    expect(annoyanceToLevel(-5)).toBe('calm');
    expect(annoyanceToLevel(250)).toBe('rage');
  });
});

describe('MVP-AIH-02 state table', () => {
  it('allows only the next state of the chain, or giving up from anywhere', () => {
    for (const from of HUMAN_AI_STATES)
      for (const to of HUMAN_AI_STATES) {
        const a = HUMAN_AI_STATES.indexOf(from);
        const b = HUMAN_AI_STATES.indexOf(to);
        const expected =
          from === to || (to === 'giving-up' ? true : from !== 'giving-up' && b === a + 1);
        expect(transitionAllowed(from, to), `${from} -> ${to}`).toBe(expected);
      }
    expect(transitionAllowed('asleep', 'chasing')).toBe(false);
    expect(transitionAllowed('chasing', 'sitting-up')).toBe(false);
    expect(transitionAllowed('giving-up', 'asleep')).toBe(false);
  });
});

// ---- emotion fixtures ---------------------------------------------------------------------------

function humanView(over: Partial<HumanView> = {}): HumanView {
  return {
    agent: HUMAN,
    position: v3(0.75, 0.5, -1.3),
    posture: 'sitting',
    moving: false,
    yaw: 0,
    eye: v3(0.75, 1.22, -1.28),
    gaze: v3(0, 0, -1),
    eyesOpen: true,
    head: v3(0.35, 0.72, -1.68),
    ears: [v3(0.27, 0.72, -1.68), v3(0.43, 0.72, -1.68)],
    right: v3(1, 0, 0),
    faceTop: v3(0.35, 0.81, -1.68),
    leftShoulder: v3(0.56, 1.05, -1.3),
    rightShoulder: v3(0.94, 1.05, -1.3),
    hands: [],
    rage: false,
    faceBox: `face:${HUMAN}`,
    ...over,
  };
}

function flyView(at: V3, loudness = 0): FlyView {
  return {
    agent: FLY,
    position: at,
    velocity: v3(0, 0, 0),
    forward: v3(0, 0, -1),
    up: v3(0, 1, 0),
    normal: v3(0, 1, 0),
    mode: 'flying',
    surfaceId: '',
    loudness,
    stamina: 100,
    exhausted: false,
    buzzReady: true,
    eatReady: true,
    eats: 0,
  };
}

interface EmotionRig {
  world: WorldState;
  step(events?: SimEvent[]): SimEvent[];
  annoyance(): number;
  system: ReturnType<typeof createEmotionSystem>;
}

function emotionRig(flyAt: V3, loudness: number, gain = 1): EmotionRig {
  const world = createWorld(1, [
    { role: 'human', controller: 'ai', spawn: map.humanStart },
    { role: 'fly', controller: 'ai', spawn: [0, 2, 0] },
  ]);
  const sources: PerceptionSources = {
    humans: () => [humanView()],
    flies: () => [flyView(flyAt, loudness)],
    lights: () => ({ ceiling: false, nightlight: false, nightlightBroken: false }),
  };
  const system = createEmotionSystem({ sources, knowledge, gain });
  system.init?.(world);
  return {
    world,
    system,
    step(events = []) {
      for (const e of events) world.events.push(e);
      system.step(world, { dt: 1 / SIM_HZ, tick: world.tick, substep: 0 });
      world.tick++;
      return world.events.drain();
    },
    annoyance: () => system.annoyance(HUMAN),
  };
}

const FAR = v3(-1, 2, 1);

describe('MVP-AIH-05 annoyance events', () => {
  const cases: { name: string; event: (tick: number) => SimEvent; delta: number }[] = [
    {
      name: 'a fly landing on the face',
      event: (tick) => ({ type: 'FlyLanded', tick, fly: FLY, surfaceId: `face:${HUMAN}` }),
      delta: ANNOYANCE_EVENTS.flyOnFace,
    },
    {
      name: 'a fly landing on the glass',
      event: (tick) => ({
        type: 'FlyLanded',
        tick,
        fly: FLY,
        surfaceId: [...knowledge.glassSurfaces][0] ?? 'glass',
      }),
      delta: ANNOYANCE_EVENTS.flyOnGlass,
    },
    {
      name: 'a missed strike',
      event: (tick) => ({ type: 'StrikeMissed', tick, human: HUMAN, hand: 'left' }),
      delta: ANNOYANCE_EVENTS.missedStrike,
    },
    {
      name: 'a self slap',
      event: (tick) => ({ type: 'SelfSlap', tick, human: HUMAN, hand: 'right', speed: 3 }),
      delta: ANNOYANCE_EVENTS.selfSlap,
    },
    {
      name: 'hand pain',
      event: (tick) => ({ type: 'HandPain', tick, human: HUMAN, hand: 'left' }),
      delta: ANNOYANCE_EVENTS.handPain,
    },
    {
      name: 'a broken prop',
      event: (tick) => ({ type: 'PropBroken', tick, prop: 'glass', damage: 10 }),
      delta: ANNOYANCE_EVENTS.propBroken,
    },
  ];

  it('uses the M7 event and cooling values', () => {
    expect(ANNOYANCE_EVENTS.buzzNearEarPerSecond).toBe(2);
    expect(ANNOYANCE_EVENTS.earRadius).toBe(0.15);
    expect(ANNOYANCE_EVENTS.flyOnFace).toBe(8);
    expect(ANNOYANCE_EVENTS.flyOnGlass).toBe(3);
    expect(ANNOYANCE_EVENTS.missedStrike).toBe(11);
    expect(ANNOYANCE_EVENTS.selfSlap).toBe(16);
    expect(ANNOYANCE_EVENTS.handPain).toBe(6);
    expect(ANNOYANCE_EVENTS.propBroken).toBe(8);
    expect(ANNOYANCE_EVENTS.decayPerSecond).toBe(0.5);
    expect(ANNOYANCE_EVENTS.quietSeconds).toBe(10);
  });

  for (const c of cases)
    it(`${c.name} raises annoyance by ${c.delta} and announces it`, () => {
      const rig = emotionRig(FAR, 0);
      const out = rig.step([c.event(0)]);
      expect(rig.annoyance()).toBeCloseTo(c.delta, 9);
      const e = out.find((x) => x.type === 'AnnoyanceChanged');
      expect(e).toBeDefined();
      if (e?.type === 'AnnoyanceChanged') {
        expect(e.human).toBe(HUMAN);
        expect(e.delta).toBeCloseTo(c.delta, 9);
        expect(e.total).toBeCloseTo(c.delta, 9);
      }
    });

  it('events about someone else do not count', () => {
    const rig = emotionRig(FAR, 0);
    rig.step([{ type: 'StrikeMissed', tick: 0, human: 7, hand: 'left' }]);
    rig.step([{ type: 'FlyLanded', tick: 1, fly: FLY, surfaceId: 'nightstand-left' }]);
    expect(rig.annoyance()).toBe(0);
  });

  it('a buzz within 15 cm of an ear adds 2 a second; further away or silent adds nothing', () => {
    const near = emotionRig(v3(0.27, 0.72, -1.55), 1);
    for (let i = 0; i < SIM_HZ * 3; i++) near.step();
    expect(near.annoyance()).toBeCloseTo(6, 1);
    const far = emotionRig(v3(0.27, 0.72, -1.3), 1);
    for (let i = 0; i < SIM_HZ * 3; i++) far.step();
    expect(far.annoyance()).toBe(0);
    const silent = emotionRig(v3(0.27, 0.72, -1.6), 0);
    for (let i = 0; i < SIM_HZ * 3; i++) silent.step();
    expect(silent.annoyance()).toBe(0);
  });

  it('falls by 0.5 a second once 10 seconds pass with no event', () => {
    const rig = emotionRig(FAR, 0);
    rig.step([{ type: 'SelfSlap', tick: 0, human: HUMAN, hand: 'left', speed: 3 }]);
    for (let i = 0; i < SIM_HZ * 10 - 2; i++) rig.step();
    expect(rig.annoyance()).toBeCloseTo(16, 6);
    for (let i = 0; i < SIM_HZ * 2 + 2; i++) rig.step();
    expect(rig.annoyance()).toBeCloseTo(15, 1);
    for (let i = 0; i < SIM_HZ * 31; i++) rig.step();
    expect(rig.annoyance()).toBe(0);
  });

  it('the difficulty gain multiplies the rises only, never the decay (MVP-MATCH-04)', () => {
    const hard = emotionRig(FAR, 0, 1.2);
    hard.step([{ type: 'StrikeMissed', tick: 0, human: HUMAN, hand: 'left' }]);
    expect(hard.annoyance()).toBeCloseTo(13.2, 9);
    const easy = emotionRig(FAR, 0, 0.8);
    easy.step([{ type: 'StrikeMissed', tick: 0, human: HUMAN, hand: 'left' }]);
    expect(easy.annoyance()).toBeCloseTo(8.8, 9);
    for (const r of [hard, easy]) {
      const before = r.annoyance();
      for (let i = 0; i < SIM_HZ * 11; i++) r.step();
      // One second of decay at either difficulty.
      expect(before - r.annoyance()).toBeCloseTo(0.5, 1);
    }
  });

  it('stays within 0..100 and raises RageEntered exactly once at 80', () => {
    const rig = emotionRig(FAR, 0);
    const seen: SimEvent[] = [];
    for (let i = 0; i < 12; i++)
      seen.push(...rig.step([{ type: 'SelfSlap', tick: i, human: HUMAN, hand: 'left', speed: 3 }]));
    expect(rig.annoyance()).toBe(100);
    expect(seen.filter((e) => e.type === 'RageEntered')).toHaveLength(1);
    expect(rig.system.level(HUMAN)).toBe('rage');
  });
});

describe('MVP-AIH-03 five levels', () => {
  it('every level changes every measured parameter', () => {
    const fields = Object.keys(EMOTION_PARAMS.calm) as (keyof typeof EMOTION_PARAMS.calm)[];
    for (const f of fields) {
      const values = EMOTION_LEVELS.map((l) => EMOTION_PARAMS[l][f]);
      expect(new Set(values).size, f).toBe(EMOTION_LEVELS.length);
    }
  });

  it('they get faster, harder and less patient as the human gets angrier', () => {
    const p = EMOTION_LEVELS.map((l) => EMOTION_PARAMS[l]);
    for (let i = 1; i < p.length; i++) {
      expect((p[i] as (typeof p)[number]).reactionFactor).toBeLessThan(
        (p[i - 1] as (typeof p)[number]).reactionFactor,
      );
      expect((p[i] as (typeof p)[number]).power).toBeGreaterThan(
        (p[i - 1] as (typeof p)[number]).power,
      );
      expect((p[i] as (typeof p)[number]).patienceSeconds).toBeLessThan(
        (p[i - 1] as (typeof p)[number]).patienceSeconds,
      );
    }
    expect(EMOTION_THRESHOLDS.rage).toBe(80);
  });

  it('the log records each level change with its parameters', () => {
    const rig = emotionRig(FAR, 0);
    for (let i = 0; i < 9; i++)
      rig.step([{ type: 'SelfSlap', tick: i, human: HUMAN, hand: 'left', speed: 3 }]);
    const to = rig.system.log.map((e) => e.to);
    expect(to).toEqual(['irritated', 'annoyed', 'angry', 'rage']);
    for (const e of rig.system.log) expect(e.params).toEqual(EMOTION_PARAMS[e.to]);
  });
});

describe('reaction time floors (Gate 1)', () => {
  it('never goes below the floor and its median stays at or above it', () => {
    for (const [median, floor] of [
      [300, 250],
      [220, 180],
      [450, 250],
    ] as const) {
      const rng = new SeededRng(7);
      const xs = Array.from({ length: 4000 }, () => sampleReactionMs(rng, median, floor)).sort(
        (a, b) => a - b,
      );
      expect(xs[0]).toBeGreaterThanOrEqual(floor);
      expect(xs[xs.length >> 1] as number).toBeGreaterThanOrEqual(floor);
    }
  });

  it('a rage factor cannot push the median under the floor', () => {
    const rng = new SeededRng(3);
    const xs = Array.from({ length: 2000 }, () =>
      sampleReactionMs(rng, 220 * EMOTION_PARAMS.rage.reactionFactor, 180),
    ).sort((a, b) => a - b);
    expect(xs[0]).toBeGreaterThanOrEqual(180);
  });
});

describe('navigation graph', () => {
  const nav = knowledge.nav;
  it('finds a path between any two nodes along declared edges', () => {
    for (let a = 0; a < nav.positions.length; a++)
      for (let b = 0; b < nav.positions.length; b++) {
        const path = findPath(nav, a, b) ?? [];
        expect(path.length).toBeGreaterThan(0);
        expect(path[0]).toBe(a);
        expect(path[path.length - 1]).toBe(b);
        for (let i = 1; i < path.length; i++)
          expect(
            (nav.neighbours[path[i - 1] as number] as readonly number[]).includes(
              path[i] as number,
            ),
          ).toBe(true);
      }
  });

  it('nearestNode picks the closest node', () => {
    const i = nearestNode(nav, v3(-1.28, 0, -0.9));
    expect(nav.ids[i]).toBe('left-head');
  });
});

// ---- brain fixtures -----------------------------------------------------------------------------

function selfFor(state: HumanAiState): HumanSelf {
  const lying = state === 'asleep' || state === 'drowsy' || state === 'giving-up';
  const standing = state === 'chasing';
  const pos = standing ? v3(-0.2, 0, 1.3) : v3(0.75, 0.5, -1.3);
  const hand = { palm: v3(pos.x, pos.y + 0.5, pos.z), phase: 'idle', holding: false, pain: false };
  return {
    role: 'human',
    position: pos,
    posture: lying ? 'lying' : standing ? 'standing' : 'sitting',
    moving: false,
    yaw: 0,
    eye: v3(pos.x, pos.y + (standing ? 1.6 : 0.7), pos.z),
    head: v3(pos.x, pos.y + (standing ? 1.65 : 0.7), pos.z),
    leftShoulder: v3(pos.x - 0.19, pos.y + (standing ? 1.4 : 0.55), pos.z),
    rightShoulder: v3(pos.x + 0.19, pos.y + (standing ? 1.4 : 0.55), pos.z),
    left: hand,
    right: hand,
    rage: false,
  };
}

function snapshot(
  tick: number,
  state: HumanAiState,
  seen: VisualContact[] = [],
  heard: PerceptionSnapshot['heard'] = [],
): PerceptionSnapshot {
  return {
    observer: HUMAN,
    tick,
    seen,
    heard,
    touched: [],
    self: selfFor(state),
    lights: { ceiling: false, nightlight: false, nightlightBroken: false },
    events: [],
  };
}

const flyContact = (tick: number, at: V3): VisualContact => ({
  target: FLY,
  part: 'fly',
  position: at,
  size: 0.01,
  confidence: 0.9,
  tick,
});

function newBrain(seed = 5) {
  return createHumanBrain({ knowledge, seed });
}

/** Feeds `beats` AI beats; the posture in the snapshot follows the brain's own state. */
function drive(
  brain: ReturnType<typeof newBrain>,
  from: number,
  beats: number,
  annoyance: number,
  seen?: (tick: number) => VisualContact[],
): number {
  let tick = from;
  for (let i = 0; i < beats; i++) {
    tick += AI_TICK_DIVISOR;
    brain.think(snapshot(tick, brain.state, seen ? seen(tick) : []), annoyance);
  }
  return tick;
}

describe('human brain', () => {
  it('sleeps through five quiet minutes: it never wakes by itself', () => {
    const brain = newBrain();
    drive(brain, 0, 5 * 60 * 20, 0);
    expect(brain.state).toBe('asleep');
    expect(brain.log.transitions).toHaveLength(0);
    expect(brain.eyesOpen).toBe(false);
  });

  it('walks the table in order as annoyance rises, and only along allowed moves', () => {
    const brain = newBrain();
    let tick = drive(brain, 0, 20, 25);
    expect(brain.state).toBe('drowsy');
    tick = drive(brain, tick, 200, 45);
    expect(['switching-light-on', 'sitting-up']).toContain(brain.state);
    tick = drive(brain, tick, 400, 70);
    expect(brain.state).toBe('chasing');
    for (const t of brain.log.transitions)
      expect(transitionAllowed(t.from, t.to), `${t.from} -> ${t.to}`).toBe(true);
    expect(brain.log.transitions.map((t) => t.to)).toEqual([
      'drowsy',
      'switching-light-on',
      'sitting-up',
      'chasing',
    ]);
    expect(tick).toBeGreaterThan(0);
  });

  it('waits out the reaction time before clapping at a visible airborne target', () => {
    const brain = newBrain();
    let tick = drive(brain, 0, 120, 45);
    const start = tick;
    const at = v3(0.75, 1.15, -1.8);
    for (let beat = 0; beat < 12; beat++) {
      tick += AI_TICK_DIVISOR;
      const command = decodeCommand(
        encodeCommand(brain.think(snapshot(tick, brain.state, [flyContact(tick, at)]), 45)),
      );
      if (command.kind === CommandKind.Human && command.flags & HumanFlag.Clap) {
        expect(command.clapSeq).toBe(1);
        expect(command.leftTarget).toEqual(command.rightTarget);
        expect(tick - start - AI_TICK_DIVISOR).toBeGreaterThanOrEqual(0.25 * SIM_HZ);
        expect(brain.log.strikes[0]?.kind).toBe('clap');
        return;
      }
    }
    throw new Error('No clap');
  });

  it('only commits to a fast pass during active Rage and still waits for the reaction floor', () => {
    function intercept(rage: boolean, distance: number) {
      const brain = newBrain();
      let tick = drive(brain, 0, 120, 45);
      const at = tick + 2 * AI_TICK_DIVISOR;
      for (let beat = 0; beat < 11; beat++) {
        tick += AI_TICK_DIVISOR;
        // First sighting outside reach, then a single chance to initiate a clap.
        const contacts =
          beat < 2 ? [flyContact(tick, v3(0.75, 1.15, -2.3 + (beat === 0 ? 0 : distance)))] : [];
        brain.think(
          { ...snapshot(tick, brain.state, contacts), self: { ...selfFor(brain.state), rage } },
          45,
        );
      }
      const first = brain.log.strikes[0];
      return first ? first.tick - at : null;
    }
    // 16 cm in one 50 ms beat, blended with zero velocity, gives 1.6 m/s.
    expect(intercept(false, 0.16)).toBeNull();
    expect(intercept(true, 0.16)).toBeGreaterThanOrEqual(0.25 * SIM_HZ);
    expect(intercept(true, 0.26)).toBeNull();
  });

  it('never swings through its own head, but slaps a fly it feels on the face', () => {
    const swings = (felt: boolean): number => {
      const brain = newBrain();
      let tick = drive(brain, 0, 120, 45);
      for (let beat = 0; beat < 40; beat++) {
        tick += AI_TICK_DIVISOR;
        const snap = snapshot(tick, brain.state);
        const self = selfFor(brain.state);
        // The hands wait in front of the head; the fly is behind it.
        const at = vAdd(self.head, v3(0, 0, 0.4));
        const hand = { ...self.left, palm: vAdd(self.head, v3(0, -0.1, -0.5)) };
        brain.think(
          {
            ...snap,
            self: { ...self, left: hand, right: hand },
            seen: [flyContact(tick, at)],
            touched: felt ? [{ target: FLY, position: at, tick }] : [],
          },
          45,
        );
      }
      return brain.log.strikes.length;
    };
    expect(swings(false)).toBe(0);
    expect(swings(true)).toBeGreaterThan(0);
  });

  /** A standing, chasing brain that keeps seeing the fly at one place; returns its last Commands. */
  function chasing(at: V3, beats: number, seed = 5) {
    const brain = newBrain(seed);
    let tick = drive(brain, 0, 120, 45);
    const out = [];
    for (let beat = 0; beat < beats; beat++) {
      tick += AI_TICK_DIVISOR;
      const command = decodeCommand(
        encodeCommand(
          brain.think(
            {
              ...snapshot(tick, brain.state, [flyContact(tick, at)]),
              lights: { ceiling: true, nightlight: true, nightlightBroken: false },
            },
            65,
          ),
        ),
      );
      if (command.kind === CommandKind.Human && brain.state === 'chasing') out.push(command);
    }
    return { brain, commands: out };
  }

  it('looks down at a fly on the floor and crouches over it, but not for one at head height', () => {
    const low = chasing(v3(-0.2, 0.01, 0.8), 20).commands.at(-1);
    expect(low?.pitch).toBeLessThan(-1);
    expect((low?.flags ?? 0) & HumanFlag.Crouch).not.toBe(0);
    const high = chasing(v3(-0.2, 1.8, -0.4), 20).commands.at(-1);
    expect(high?.pitch).toBeGreaterThan(0);
    expect((high?.flags ?? 0) & HumanFlag.Crouch).toBe(0);
  });

  it('turns to a fly within reach also while its hand waits to strike', () => {
    // Beside the right ear: without turning the own head stays between the left hand and the fly.
    const { commands } = chasing(v3(0.35, 1.6, 1.3), 6);
    // The first beat of the chase still comes from the sitting body, which cannot turn.
    expect(commands.length).toBeGreaterThan(2);
    for (const c of commands.slice(1)) expect(c.yaw).toBeCloseTo(Math.PI / 2, 2);
  });

  it('aims worse at a flying fly than at one that keeps still', () => {
    const noise = (step: number): number => {
      const brain = newBrain();
      let tick = drive(brain, 0, 120, 45);
      for (let beat = 0; beat < 12 && brain.log.strikes.length === 0; beat++) {
        tick += AI_TICK_DIVISOR;
        const at = v3(0.75 + step * beat, 1.15, -1.8);
        brain.think(
          {
            ...snapshot(tick, brain.state, [flyContact(tick, at)]),
            self: { ...selfFor(brain.state), rage: true },
          },
          45,
        );
      }
      return brain.log.strikes[0]?.noise ?? NaN;
    };
    // 3 cm in a 50 ms beat is 0.6 m/s; the hand trails it by 0.04 s.
    expect(noise(0.03) - noise(0)).toBeGreaterThan(0.6 * 0.04 * 0.8);
    expect(noise(0.03) - noise(0)).toBeLessThan(0.6 * 0.04 * 1.2);
  });

  it('strikes again sooner while the Rage clock runs', () => {
    const strikesIn = (rage: boolean): number => {
      const brain = newBrain();
      let tick = drive(brain, 0, 120, 45);
      const before = brain.log.strikes.length;
      for (let beat = 0; beat < 20 * 20; beat++) {
        tick += AI_TICK_DIVISOR;
        brain.think(
          {
            ...snapshot(tick, brain.state, [flyContact(tick, v3(0.75, 1.15, -1.8))]),
            self: { ...selfFor(brain.state), rage },
          },
          45,
        );
      }
      return brain.log.strikes.length - before;
    };
    expect(strikesIn(true)).toBeGreaterThan(strikesIn(false) * 1.2);
  });

  it('gives up when the match rules say so, from any state', () => {
    const brain = newBrain();
    drive(brain, 0, 20, 25);
    brain.forfeit();
    drive(brain, 200, 10, 25);
    expect(brain.state).toBe('giving-up');
    expect(brain.eyesOpen).toBe(false);
  });

  it('remembers where it last saw the fly, and nothing it did not perceive', () => {
    const brain = newBrain();
    let tick = drive(brain, 0, 20, 25);
    tick = drive(brain, tick, 200, 45);
    const at = v3(0.3, 1.1, -0.8);
    tick += AI_TICK_DIVISOR;
    brain.think(snapshot(tick, brain.state, [flyContact(tick, at)]), 45);
    expect(brain.lastSeen?.position).toEqual(at);
    // Lost sight: the last sighting is still the one it knows.
    tick = drive(brain, tick, 10, 45);
    expect(brain.lastSeen?.position).toEqual(at);
    expect(brain.lastSeen?.tick).toBeLessThan(tick);
    expect(MEMORY_TICKS).toBe(20 * SIM_HZ);
  });

  it('the heat map holds only fly positions it actually saw at rest', () => {
    const brain = newBrain();
    let tick = drive(brain, 0, 20, 25);
    tick = drive(brain, tick, 200, 45);
    // A sound is not a sighting.
    tick += AI_TICK_DIVISOR;
    brain.think(
      snapshot(
        tick,
        brain.state,
        [],
        [{ target: FLY, direction: v3(0, 0, -1), distance: 1, loudness: 0.8, tick }],
      ),
      45,
    );
    expect(brain.heat()).toHaveLength(0);
    // A fly seen sitting still four times in the same place.
    const spot = v3(0.9, 0.58, -1.7);
    for (let i = 0; i < 4; i++) {
      tick += AI_TICK_DIVISOR;
      brain.think(snapshot(tick, brain.state, [flyContact(tick, spot)]), 45);
    }
    const heat = brain.heat();
    expect(heat).toHaveLength(1);
    expect(heat[0]?.count).toBeGreaterThanOrEqual(3);
    // A moving fly leaves no mark.
    const other = newBrain();
    let t2 = drive(other, 0, 20, 25);
    t2 = drive(other, t2, 200, 45);
    for (let i = 0; i < 4; i++) {
      t2 += AI_TICK_DIVISOR;
      other.think(snapshot(t2, other.state, [flyContact(t2, v3(0.2 + i * 0.5, 1.4, -0.5))]), 45);
    }
    expect(other.heat()).toHaveLength(0);
  });

  it('never checks a hiding place with nothing perceived to lead it there (MVP-AIH-06)', () => {
    const brain = newBrain();
    let tick = drive(brain, 0, 20, 25);
    tick = drive(brain, tick, 200, 45);
    tick = drive(brain, tick, 400, 70);
    expect(brain.state).toBe('chasing');
    drive(brain, tick, 20 * 90, 70);
    expect(brain.log.visits).toHaveLength(0);
  });

  it('is a pure function of its snapshots and seed', () => {
    const run = (): { cmds: number[][]; hash: number } => {
      const brain = newBrain(11);
      const cmds: number[][] = [];
      const buf = new Int16Array(16);
      let tick = 0;
      for (let i = 0; i < 600; i++) {
        tick += AI_TICK_DIVISOR;
        const seen = i % 40 === 20 ? [flyContact(tick, v3(0.3, 1.0, -0.9))] : [];
        const a = i < 100 ? 0 : i < 250 ? 30 : 70;
        cmds.push([...encodeCommand(brain.think(snapshot(tick, brain.state, seen), a), buf)]);
      }
      const h = new StateHasher();
      brain.hashState(h);
      return { cmds, hash: h.digest() };
    };
    const a = run();
    const b = run();
    expect(a.cmds).toEqual(b.cmds);
    expect(a.hash).toBe(b.hash);
    expect(decodeCommand(Int16Array.from(a.cmds[0] as number[])).kind).toBeDefined();
  });

  it('a different seed gives a different brain', () => {
    const drift = (seed: number): number => {
      const brain = createHumanBrain({ knowledge, seed });
      const h = new StateHasher();
      drive(brain, 0, 50, 0);
      brain.hashState(h);
      return h.digest();
    };
    expect(drift(1)).not.toBe(drift(2));
  });
});
