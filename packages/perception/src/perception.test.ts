import { describe, expect, it } from 'vitest';
import { createWorld, v3, vLen, vSub, type V3 } from '@hvf/core';
import {
  DEFAULT_SENSE_PARAMS,
  buildKnowledge,
  createPerceptionSystem,
  emptyPerception,
  filterSeen,
  hearingDirectionError,
  heardLoudness,
  sightProbability,
  type FlyView,
  type HumanView,
  type LightsView,
  type MapKnowledge,
  type PerceptionSnapshot,
  type PerceptionSystem,
} from './index.ts';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';

const OFF: LightsView = { ceiling: false, nightlight: false, nightlightBroken: false };
const CEILING: LightsView = { ceiling: true, nightlight: false, nightlightBroken: false };

const FACE_BOX = 'face:0';

function human(over: Partial<HumanView> = {}): HumanView {
  const head = v3(0.35, 0.72, -1.68);
  return {
    agent: 0,
    position: v3(0.75, 0.5, -1.3),
    posture: 'sitting',
    moving: false,
    yaw: 0,
    eye: v3(0.75, 1.22, -1.28),
    gaze: v3(0, 0, 1),
    eyesOpen: true,
    head,
    ears: [v3(0.27, 0.72, -1.68), v3(0.43, 0.72, -1.68)],
    right: v3(1, 0, 0),
    faceTop: v3(0.35, 0.81, -1.68),
    leftShoulder: v3(0.56, 1.05, -1.3),
    rightShoulder: v3(0.94, 1.05, -1.3),
    hands: [],
    rage: false,
    faceBox: FACE_BOX,
    ...over,
  };
}

function fly(at: V3, over: Partial<FlyView> = {}): FlyView {
  return {
    agent: 1,
    position: at,
    velocity: v3(0, 0, 0),
    forward: v3(0, 0, -1),
    up: v3(0, 1, 0),
    normal: v3(0, 1, 0),
    mode: 'flying',
    surfaceId: '',
    loudness: 0,
    stamina: 100,
    exhausted: false,
    buzzReady: true,
    eatReady: true,
    eats: 0,
    ...over,
  };
}

interface Rig {
  readonly sys: PerceptionSystem;
  readonly knowledge: MapKnowledge;
  /** Runs ticks and returns every snapshot of the observer. */
  run(observer: number, ticks: number): PerceptionSnapshot[];
}

function rig(humans: HumanView[], flies: FlyView[], lights: LightsView, seed = 1): Rig {
  const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
  const knowledge = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => boxes });
  const world = createWorld(seed, [
    { role: 'human', controller: 'ai', spawn: [0, 0, 0] },
    { role: 'fly', controller: 'ai', spawn: [0, 1, 0] },
  ]);
  const sys = createPerceptionSystem({
    sources: { humans: () => humans, flies: () => flies, lights: () => lights },
    knowledge,
  });
  sys.init?.(world);
  return {
    sys,
    knowledge,
    run(observer, ticks) {
      const out: PerceptionSnapshot[] = [];
      for (let t = 0; t < ticks; t++) {
        world.tick = t;
        sys.step(world, { dt: 1 / 120, tick: t, substep: 0 });
        if ((t + 1) % 6 === 0) {
          const s = sys.snapshot(observer);
          if (s) out.push(s);
        }
      }
      return out;
    },
  };
}

const seenRate = (snaps: PerceptionSnapshot[]): number =>
  snaps.filter((s) => s.seen.length > 0).length / snaps.length;

describe('perception snapshot helpers', () => {
  it('starts empty for an observer', () => {
    const p = emptyPerception(3, 120);
    expect(p).toEqual({ observer: 3, tick: 120, seen: [], heard: [], touched: [] });
  });

  it('drops low-confidence sightings without touching hearing or touch', () => {
    const base = emptyPerception(0, 10);
    const contact = {
      target: 1,
      part: 'fly',
      position: v3(0, 1, 0),
      size: 0.01,
      tick: 10,
    } as const;
    const p: PerceptionSnapshot = {
      ...base,
      seen: [
        { ...contact, confidence: 0.2 },
        { ...contact, confidence: 0.9 },
      ],
      heard: [{ target: 1, direction: v3(1, 0, 0), distance: 1, loudness: 0.5, tick: 10 }],
    };
    const f = filterSeen(p, 0.5);
    expect(f.seen).toHaveLength(1);
    expect(f.heard).toHaveLength(1);
  });
});

describe('MVP-AIH-01 sight', () => {
  const base = { distance: 1.5, speed: 0, contrast: 0.8, light: 1, axisCos: 1 };

  it('a still fly in the dark is noticed at under 30% of the rate with the ceiling light on', () => {
    // The room with the lights off is 10% as bright as with the ceiling light.
    const knowledge = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => [] });
    const spots: V3[] = [v3(0, 1.2, 0.5), v3(0.4, 1.0, 1.0), v3(-0.5, 1.5, 0.8), v3(1, 0.9, 0.2)];
    for (const at of spots) {
      const lit = sightProbability(DEFAULT_SENSE_PARAMS, {
        ...base,
        light: knowledge.lightAt(at, CEILING),
      });
      const dark = sightProbability(DEFAULT_SENSE_PARAMS, {
        ...base,
        light: knowledge.lightAt(at, OFF),
      });
      expect(dark / lit).toBeLessThan(0.3);
    }
  });

  it('grows with size, motion and contrast, and falls toward the edge of the view', () => {
    const p = (o: Partial<typeof base>): number =>
      sightProbability(DEFAULT_SENSE_PARAMS, { ...base, ...o });
    expect(p({ distance: 0.5 })).toBeGreaterThan(p({ distance: 3 }));
    expect(p({ speed: 1 })).toBeGreaterThan(p({ speed: 0 }));
    expect(p({ contrast: 1 })).toBeGreaterThan(p({ contrast: 0.3 }));
    expect(p({ axisCos: 0.2 })).toBeLessThan(p({ axisCos: 1 }));
    for (const d of [0.1, 1, 10]) expect(p({ distance: d })).toBeLessThanOrEqual(1);
  });

  it('measured over many ticks: the fly in the dark is seen far less than in the light', () => {
    const at = v3(0.5, 1.4, -0.3);
    const lit = rig([human()], [fly(at)], CEILING).run(0, 6000);
    const dark = rig([human()], [fly(at)], OFF).run(0, 6000);
    expect(seenRate(lit)).toBeGreaterThan(0.05);
    expect(seenRate(dark)).toBeLessThan(0.3 * seenRate(lit));
  });

  it('sees nothing with the eyes closed, but still hears the buzz and feels the face', () => {
    const buzzing = fly(v3(0.35, 0.95, -1.6), { loudness: 1, velocity: v3(0.2, 0, 0) });
    const snaps = rig([human({ eyesOpen: false })], [buzzing], CEILING).run(0, 600);
    expect(snaps.every((s) => s.seen.length === 0)).toBe(true);
    expect(snaps.every((s) => s.heard.length > 0)).toBe(true);
    const onFace = fly(v3(0.35, 0.814, -1.68), { mode: 'landed', surfaceId: FACE_BOX });
    const touched = rig([human({ eyesOpen: false })], [onFace], OFF).run(0, 60);
    expect(touched.every((s) => s.touched.length === 1)).toBe(true);
  });

  it('does not see a fly outside its view cone or behind a surface', () => {
    // Gaze toward +Z; the fly behind the head.
    const behind = rig([human()], [fly(v3(0.75, 1.2, -1.9))], CEILING).run(0, 1200);
    expect(seenRate(behind)).toBe(0);
    // Under the bed, seen from the bed edge: the mattress is in the way.
    const under = rig(
      [human({ eye: v3(1.15, 1.6, -0.5), gaze: v3(-0.7, -0.7, 0) })],
      [fly(v3(0.1, 0.196, -0.9), { mode: 'landed', surfaceId: 'mattress' })],
      CEILING,
    ).run(0, 1200);
    expect(seenRate(under)).toBe(0);
  });

  it('puts the perceived position near the true one, never exactly on it', () => {
    const at = v3(0.4, 1.3, 0);
    const snaps = rig([human()], [fly(at, { velocity: v3(0.5, 0, 0) })], CEILING).run(0, 1200);
    const contacts = snaps.flatMap((s) => s.seen);
    expect(contacts.length).toBeGreaterThan(20);
    for (const c of contacts) expect(vLen(vSub(c.position, at))).toBeLessThan(0.1);
    expect(contacts.some((c) => vLen(vSub(c.position, at)) > 0)).toBe(true);
  });
});

describe('fly skill perception', () => {
  const moving = v3(0.6, 0, 0);
  const near = v3(0.75, 1.22, -0.78);

  it('camouflage leaves a faint visible shimmer without muting the buzz or touch', () => {
    const plain = fly(near, { velocity: moving, loudness: 1 });
    const normal = rig([human()], [plain], CEILING).run(0, 6000);
    const cloaked = rig([human()], [{ ...plain, camouflaged: true }], CEILING).run(0, 6000);
    expect(seenRate(cloaked)).toBeGreaterThan(0);
    expect(seenRate(cloaked)).toBeLessThan(0.05 * seenRate(normal));
    expect(cloaked.every((s) => s.heard.length === 1)).toBe(true);
    const onFace = fly(human().faceTop, {
      mode: 'landed',
      surfaceId: FACE_BOX,
      camouflaged: true,
    });
    expect(rig([human()], [onFace], OFF).run(0, 6)[0]?.touched).toHaveLength(1);
  });

  it('offers a moving phantom as a noisy target even when the caster is out of view', () => {
    const caster = fly(v3(0.75, 1.22, -1.8), {
      clones: [near, v3(0.75, 1.22, -1.6), v3(0.5, 0.1, -0.28)],
      cloneVelocities: [moving, moving, moving],
    });
    const snaps = rig([human()], [caster], CEILING).run(0, 600);
    const contacts = snaps.flatMap((s) => s.seen);
    expect(contacts.length).toBeGreaterThan(50);
    for (const c of contacts) {
      expect(c.target).toBe(caster.agent);
      expect(c.part).toBe('fly');
      expect(vLen(vSub(c.position, near))).toBeGreaterThan(0);
      expect(vLen(vSub(c.position, near))).toBeLessThan(0.025);
    }
    expect(snaps.every((s) => s.heard.length === 0 && s.touched.length === 0)).toBe(true);
    const asleep = rig([human({ eyesOpen: false })], [caster], CEILING).run(0, 60);
    expect(seenRate(asleep)).toBe(0);
  });

  it('gives all four equally visible flies a chance to be targeted first, with one buzz', () => {
    const clones = [0.61, 0.68, 0.87].map((x) => v3(x, near.y, near.z));
    const caster = fly(near, {
      velocity: moving,
      loudness: 1,
      clones,
      cloneVelocities: [moving, moving, moving],
    });
    const snaps = rig([human()], [caster], CEILING).run(0, 1200);
    const all = snaps.filter((s) => s.seen.length === 4);
    for (const at of [near, ...clones]) {
      expect(all.some((s) => s.seen[0] && vLen(vSub(s.seen[0].position, at)) < 0.025)).toBe(true);
    }
    expect(snaps.every((s) => s.heard.length === 1)).toBe(true);
  });

  it('exposes the skill cooldown only to its owner', () => {
    for (const skillReady of [false, true]) {
      const senses = rig([human()], [fly(near, { skillReady })], CEILING);
      senses.run(1, 6);
      expect(senses.sys.snapshot(1)?.self).toHaveProperty('skillReady', skillReady);
      expect(senses.sys.snapshot(0)?.self).not.toHaveProperty('skillReady');
    }
  });
});

describe('MVP-MAP-06 light zones in perception', () => {
  it('a broken nightlight makes its surroundings darker', () => {
    const k = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => [] });
    const lamp = k.lampPosition;
    expect(lamp).not.toBeNull();
    const near = v3(1.2, 1.1, -1.5);
    const on: LightsView = { ceiling: false, nightlight: true, nightlightBroken: false };
    const broken: LightsView = { ceiling: false, nightlight: true, nightlightBroken: true };
    expect(k.lightAt(near, on)).toBeGreaterThan(k.lightAt(near, OFF) * 3);
    expect(k.lightAt(near, broken)).toBe(k.lightAt(near, OFF));
    expect(k.lightAt(near, CEILING)).toBe(1);
  });

  it('the dark zone under the bed is darker than the room at any setting', () => {
    const k = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => [] });
    const under = v3(0, 0.1, -0.5);
    const room = v3(0, 1.1, 1);
    for (const l of [OFF, CEILING]) expect(k.lightAt(under, l)).toBeLessThan(k.lightAt(room, l));
  });
});

describe('MVP-AIH-01 hearing', () => {
  it('the heard direction is closer to the truth the nearer the fly is', () => {
    const err = (d: number): number => {
      const f = fly(v3(0.35 + d, 0.72, -1.68), { loudness: 1 });
      const snaps = rig([human()], [f], CEILING, 5).run(0, 3000);
      const dirs = snaps.flatMap((s) => s.heard.map((h) => h.direction));
      expect(dirs.length).toBeGreaterThan(10);
      let sum = 0;
      for (const v of dirs) sum += Math.sqrt((v.x - 1) ** 2 + v.y * v.y + v.z * v.z);
      return sum / dirs.length;
    };
    expect(err(0.3)).toBeLessThan(err(2.5));
    expect(hearingDirectionError(0.3)).toBeLessThan(hearingDirectionError(3));
  });

  it('a louder or nearer buzz is heard louder, and a sleeper hears less', () => {
    expect(heardLoudness(DEFAULT_SENSE_PARAMS, 1, 0.2)).toBeGreaterThan(
      heardLoudness(DEFAULT_SENSE_PARAMS, 1, 2),
    );
    const far = fly(v3(0.35 + 2.6, 0.72, -1.68), { loudness: 0.25 });
    const awake = rig([human()], [far], OFF).run(0, 120);
    const asleep = rig([human({ eyesOpen: false })], [far], OFF).run(0, 120);
    expect(awake.every((s) => s.heard.length > 0)).toBe(false);
    expect(asleep.every((s) => s.heard.length === 0)).toBe(true);
  });
});

describe('MVP-AIF-03 the fly sees hands only in its field of view', () => {
  const palm = v3(0.4, 1.0, -1.0);
  const hands = [
    { side: 'right' as const, palm, vel: v3(0, 0, 0), phase: 'idle', holding: false, pain: false },
  ];
  it('MVP-AIH-01: a sleeper feels only their own hand being touched', () => {
    const sleeper = human({ hands, eyesOpen: false });
    const feel = (surfaceId: string) =>
      rig([sleeper], [fly(palm, { mode: 'landed', surfaceId })], OFF).run(0, 6)[0]?.touched;
    expect(feel('hand:0:right')).toEqual([{ target: 1, position: palm, tick: 5 }]);
    expect(feel('hand:1:right')).toEqual([]);
  });

  it('sees a hand in front, not one behind it', () => {
    const front = rig(
      [human({ hands })],
      [fly(v3(0.4, 1.0, -1.6), { forward: v3(0, 0, 1) })],
      CEILING,
    );
    const back = rig(
      [human({ hands })],
      [fly(v3(0.4, 1.0, -1.6), { forward: v3(0, 0, -1) })],
      CEILING,
    );
    const f = front.run(1, 600).flatMap((s) => s.seen.filter((c) => c.part === 'hand'));
    const b = back.run(1, 600).flatMap((s) => s.seen.filter((c) => c.part === 'hand'));
    expect(f.length).toBeGreaterThan(50);
    expect(b.length).toBe(0);
  });

  it('never carries the opponent true state: only noisy contacts and observed posture', () => {
    const snaps = rig(
      [human({ hands })],
      [fly(v3(0.4, 1.0, -1.6), { forward: v3(0, 0, 1) })],
      CEILING,
    ).run(1, 600);
    const last = snaps[snaps.length - 1];
    expect(last?.self?.role).toBe('fly');
    const obs = snaps.find((s) => s.human)?.human;
    expect(obs?.posture).toBe('sitting');
    expect(JSON.stringify(last)).not.toContain('faceBox');
  });
});

describe('events reach only the agent they concern', () => {
  it('landing and skill events reach only the fly, while a self-slap reaches the human', () => {
    const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
    const knowledge = buildKnowledge(BEDROOM_GRAYBOX, { obstacles: () => boxes });
    const world = createWorld(1, [
      { role: 'human', controller: 'ai', spawn: [0, 0, 0] },
      { role: 'fly', controller: 'ai', spawn: [0, 1, 0] },
    ]);
    const sys = createPerceptionSystem({
      sources: { humans: () => [human()], flies: () => [fly(v3(0, 1, 0))], lights: () => OFF },
      knowledge,
    });
    sys.init?.(world);
    for (let t = 0; t < 6; t++) {
      world.tick = t;
      if (t === 2) {
        world.events.push({ type: 'FlyLanded', tick: t, fly: 1, surfaceId: 'floor' });
        world.events.push({ type: 'FlySkillUsed', tick: t, fly: 1, species: 'bluebottle' });
        world.events.push({ type: 'FlyArmorBroken', tick: t, fly: 1 });
        world.events.push({ type: 'SelfSlap', tick: t, human: 0, hand: 'left', speed: 3 });
      }
      sys.step(world, { dt: 1 / 120, tick: t, substep: 0 });
      world.events.drain();
    }
    expect(sys.snapshot(0)?.events?.map((e) => e.type)).toEqual(['SelfSlap']);
    expect(sys.snapshot(1)?.events?.map((e) => e.type)).toEqual([
      'FlyLanded',
      'FlySkillUsed',
      'FlyArmorBroken',
    ]);
  });
});
