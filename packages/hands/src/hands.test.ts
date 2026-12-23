import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  POSE_HAND_CAPSULES,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SeededRng,
  createWorld,
  encodeCommand,
  pointBoxDistance,
  v3,
  vDist,
  vFromArray,
  vLen,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import {
  CAPSULE_COUNT,
  CAPSULE_RADII,
  CAPSULE_STRIDE,
  DEFAULT_HAND_PARAMS,
  HAND_CAPSULES,
  createHandsSystem,
  createHeadBoxes,
  DEFAULT_BODY_PARAMS,
  bodyPointOffset,
  type HandParams,
  type HandsSystem,
} from './index.ts';

/** A hard table top in front of a human sitting at the origin (body frame = world). */
const TABLE: StaticBox = {
  id: 'table',
  min: [-0.3, 0, -0.75],
  max: [0.5, 0.05, -0.25],
  hardness: 'hard',
  landable: true,
};

function setup(
  boxes: StaticBox[],
  params: HandParams = DEFAULT_HAND_PARAMS,
): {
  world: WorldState;
  hands: HandsSystem;
} {
  const world = createWorld(1, [{ role: 'human', controller: 'ai', spawn: [0, 0, 0] }]);
  const hands = createHandsSystem(boxes, params);
  hands.init?.(world);
  return { world, hands };
}

function command(world: WorldState, target: V3, seq: number, power: number, held = false): void {
  world.agents[0]?.command.set(
    encodeCommand({
      kind: CommandKind.Human,
      flags: held ? HumanFlag.StrikeRight : 0,
      leftTarget: [-0.2, 0.3, -0.4],
      rightTarget: [target.x, target.y, target.z],
      leftPower: 0,
      rightPower: power,
      leftStrikeSeq: 0,
      rightStrikeSeq: seq,
    }),
  );
}

function tick(world: WorldState, hands: HandsSystem, onSubstep?: () => void): void {
  for (let i = 0; i < SUBSTEPS_PER_TICK; i++) {
    hands.step(world, { dt: SUBSTEP_SECONDS, tick: world.tick, substep: i });
    onSubstep?.();
  }
  world.tick++;
  world.events.drain();
}

describe('hand skeleton', () => {
  it('has 15 finger capsules with unique ids and positive sizes, plus 4 palm capsules', () => {
    expect(HAND_CAPSULES).toHaveLength(15);
    expect(new Set(HAND_CAPSULES.map((c) => c.id)).size).toBe(15);
    for (const c of HAND_CAPSULES) {
      expect(c.length).toBeGreaterThan(0);
      expect(c.radius).toBeGreaterThan(0);
    }
    expect(CAPSULE_COUNT).toBe(19);
  });

  it('spreads fingers more at full power than at rest', () => {
    expect(DEFAULT_HAND_PARAMS.spreadAtFullPower).toBeGreaterThan(DEFAULT_HAND_PARAMS.spreadAtRest);
  });
});

describe('MVP-HAND-01 aiming', () => {
  it('keeps the palm within reach when the target is far away', () => {
    const { world, hands } = setup([]);
    const h = hands.get(0, 'right');
    if (!h) throw new Error('no hand');
    const shoulder = v3(...DEFAULT_BODY_PARAMS.shapes.sitting.rightShoulder);
    command(world, v3(3, 0.5, -4), 0, 0);
    let maxReach = 0;
    for (let t = 0; t < 240; t++)
      tick(world, hands, () => (maxReach = Math.max(maxReach, vDist(h.palm, shoulder))));
    command(world, v3(3, 0.5, -4), 1, 1); // strike at the far target
    for (let t = 0; t < 120; t++)
      tick(world, hands, () => (maxReach = Math.max(maxReach, vDist(h.palm, shoulder))));
    expect(h.strikeId).toBe(1);
    expect(maxReach).toBeLessThanOrEqual(
      DEFAULT_HAND_PARAMS.reach + DEFAULT_HAND_PARAMS.strikeOvershoot + 1e-9,
    );
  });
});

describe('MVP-HAND-02 single-hand strike', () => {
  /** Peak palm speed of a strike in open air at the given power. */
  function peakSpeed(power: number): number {
    const { world, hands } = setup([]);
    const h = hands.get(0, 'right');
    if (!h) throw new Error('no hand');
    const target = v3(0.25, 0.3, -0.6);
    command(world, target, 0, power);
    for (let t = 0; t < 240; t++) tick(world, hands);
    command(world, target, 1, power);
    let peak = 0;
    for (let t = 0; t < 120; t++) tick(world, hands, () => (peak = Math.max(peak, vLen(h.vel))));
    return peak;
  }

  it('peak speed rises with power from 3 m/s to 12 m/s', () => {
    let last = 0;
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const s = peakSpeed(p);
      expect(s).toBeGreaterThan(last);
      expect(s).toBeCloseTo(3 + 9 * p, 2);
      last = s;
    }
  });

  it('spreads the fingers wider the harder it strikes', () => {
    const spreadAt = (power: number): number => {
      const { world, hands } = setup([]);
      const h = hands.get(0, 'right');
      if (!h) throw new Error('no hand');
      command(world, v3(0.25, 0.3, -0.6), 1, power);
      tick(world, hands);
      return h.spread;
    };
    expect(spreadAt(1)).toBeGreaterThan(spreadAt(0.5));
    expect(spreadAt(0.5)).toBeGreaterThan(spreadAt(0));
    expect(spreadAt(1)).toBeCloseTo(DEFAULT_HAND_PARAMS.spreadAtFullPower, 9);
  });

  it('lands palm-flat on the aimed surface and reports the impact speed', () => {
    const { world, hands } = setup([TABLE]);
    const h = hands.get(0, 'right');
    if (!h) throw new Error('no hand');
    const target = v3(0.2, 0.05, -0.5);
    command(world, target, 0, 0);
    for (let t = 0; t < 240; t++) tick(world, hands);
    expect(h.facing.y).toBeCloseTo(-1, 6); // palm faces the table while waiting
    command(world, target, 1, 0);
    let impact = 0;
    let palmY = 0;
    for (let t = 0; t < 60 && impact === 0; t++) {
      for (let i = 0; i < SUBSTEPS_PER_TICK && impact === 0; i++) {
        hands.step(world, { dt: SUBSTEP_SECONDS, tick: world.tick, substep: i });
        for (const e of world.events.drain()) if (e.type === 'HandImpact') impact = e.speed;
        palmY = h.palm.y;
      }
      world.tick++;
    }
    expect(impact).toBeCloseTo(3, 6);
    // The palm capsules (radius 12 mm) rest on the table top.
    expect(palmY).toBeCloseTo(0.05 + 0.012, 5);
    expect(h.facing.y).toBeCloseTo(-1, 6);
  });
});

describe('hands never pass through surfaces', () => {
  it('no capsule enters the table in 1,000 random strikes up to 15 m/s', () => {
    const params = { ...DEFAULT_HAND_PARAMS, strikeSpeedMax: 15 };
    const rng = new SeededRng(99);
    let deepest = Infinity;
    for (let n = 0; n < 1000; n++) {
      const { world, hands } = setup([TABLE], params);
      const h = hands.get(0, 'right');
      if (!h) throw new Error('no hand');
      const target = v3(-0.1 + rng.nextFloat() * 0.5, 0.05, -0.7 + rng.nextFloat() * 0.4);
      const power = rng.nextFloat();
      command(world, target, 0, power);
      for (let t = 0; t < 30; t++) tick(world, hands);
      command(world, target, 1, power);
      for (let t = 0; t < 40; t++) {
        tick(world, hands, () => {
          for (let c = 0; c < CAPSULE_COUNT; c++) {
            const r = CAPSULE_RADII[c] as number;
            for (let e = 0; e < 2; e++) {
              const p = vFromArray(h.caps, c * CAPSULE_STRIDE + e * 3);
              deepest = Math.min(deepest, pointBoxDistance(TABLE, p) - r);
            }
          }
        });
      }
    }
    expect(deepest).toBeGreaterThan(-1e-6);
    // About 11 s alone; a busy machine needs several times that.
  }, 120_000);
});

describe('M1 body posture', () => {
  it('pose buffer capsule count matches the hand skeleton', () => {
    expect(CAPSULE_COUNT).toBe(POSE_HAND_CAPSULES);
  });

  it('a lying human keeps both hands within reach of the lying shoulders; sitting up moves them', () => {
    const world = createWorld(1, [
      { role: 'human', controller: 'ai', spawn: [0, 0, 0], posture: 'lying' },
    ]);
    const hands = createHandsSystem([]);
    hands.init?.(world);
    const body = hands.body(0);
    expect(body).toMatchObject({ posture: 'lying', transition: 0 });
    const lying = { from: 'lying', to: 'lying', progress: 1, yaw: 0 } as const;
    for (const h of hands.all()) {
      const point = h.side === 'left' ? 'leftShoulder' : 'rightShoulder';
      const shoulder = bodyPointOffset(DEFAULT_BODY_PARAMS, lying, point);
      expect(vDist(h.palm, shoulder)).toBeLessThanOrEqual(DEFAULT_HAND_PARAMS.reach + 1e-9);
    }
    world.agents[0]?.command.set(
      encodeCommand({
        kind: CommandKind.Human,
        flags: HumanFlag.Stand,
        leftTarget: [0, 0.5, -0.5],
        rightTarget: [0, 0.5, -0.5],
        leftPower: 0,
        rightPower: 0,
        leftStrikeSeq: 0,
        rightStrikeSeq: 0,
      }),
    );
    const substeps = Math.ceil(DEFAULT_BODY_PARAMS.sitUpSeconds / SUBSTEP_SECONDS);
    // One substep reads the Stand flag, then the move takes sitUpSeconds.
    for (let i = 0; i <= substeps; i++)
      hands.step(world, { dt: SUBSTEP_SECONDS, tick: 0, substep: i % SUBSTEPS_PER_TICK });
    expect(body).toMatchObject({ posture: 'sitting', transition: 0 });
    expect(world.events.drain().filter((e) => e.type === 'HumanPosture')).toHaveLength(1);
    const sitting = { from: 'sitting', to: 'sitting', progress: 1, yaw: 0 } as const;
    expect(bodyPointOffset(DEFAULT_BODY_PARAMS, sitting, 'eye')).toEqual(
      v3(...DEFAULT_BODY_PARAMS.shapes.sitting.eye),
    );
  });
});

describe('fingers', () => {
  it('never bend backwards: up for a palm facing ahead, ahead for a palm facing down', () => {
    const held = (boxes: Parameters<typeof setup>[0], aim: V3) => {
      const { world, hands } = setup(boxes);
      command(world, aim, 0, 0);
      for (let t = 0; t < 240; t++) tick(world, hands);
      const h = hands.get(0, 'right');
      if (!h) throw new Error('no hand');
      return h;
    };
    const s = DEFAULT_BODY_PARAMS.shapes.sitting.rightShoulder;
    expect(held([], v3(s[0], s[1], s[2] - 1)).fingers.y).toBeGreaterThan(0.9);
    expect(held([TABLE], v3(0.2, 0.05, -0.5)).fingers.z).toBeLessThan(-0.9);
  });
});

describe('the big head', () => {
  it('has the waiting hands beside it, not inside it, wherever they aim', () => {
    const world = createWorld(1, [{ role: 'human', controller: 'ai', spawn: [0, 0, 0] }]);
    const heads = createHeadBoxes(world);
    const head = heads[0];
    if (!head) throw new Error('no head');
    const hands = createHandsSystem(heads, DEFAULT_HAND_PARAMS, heads);
    hands.init?.(world);
    const rng = new SeededRng(5);
    for (let n = 0; n < 40; n++) {
      const aim = v3(rng.nextFloat() - 0.5, 0.6 + rng.nextFloat(), 0.4 - rng.nextFloat());
      command(world, aim, 0, 0);
      for (let t = 0; t < 120; t++) tick(world, hands);
      for (const h of hands.all()) expect(pointBoxDistance(head, h.palm)).toBeGreaterThan(0.01);
    }
  });
});
