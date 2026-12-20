/**
 * M2 harness for strike error, Hand Pain, self-slap and walking (spec MVP-HAND-02, 06, 07, 09).
 * Real hands, flight and hit systems in the bedroom gray box, headless in Node.
 */
import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SeededRng,
  createWorld,
  encodeCommand,
  pointBoxDistance,
  segmentPointDistance,
  v3,
  vAdd,
  vDist,
  vMad,
  vSub,
  type HumanPosture,
  type SimEvent,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import { createFlightSystem, type FlightSystem } from '@hvf/flight';
import {
  DEFAULT_BODY_PARAMS,
  DEFAULT_HAND_PARAMS,
  bodyPointOffset,
  createHandsSystem,
  createHeadBoxes,
  type HandParams,
  type HandsSystem,
} from '@hvf/hands';
import { createHitSystem, type HitSystem } from '@hvf/hit';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';

const HUMAN = v3(-0.75, 0.5, -1.3);
const TOP = 0.55;
const FLY_R = 0.004;
const FAR_FLY = v3(1.4, 2.2, 1.6);

interface Rig {
  world: WorldState;
  boxes: StaticBox[];
  hands: HandsSystem;
  flight: FlightSystem;
  hit: HitSystem;
}

function rig(
  fly: V3 = FAR_FLY,
  params: HandParams = DEFAULT_HAND_PARAMS,
  human: V3 = HUMAN,
  posture: HumanPosture = 'sitting',
  seed = 1,
): Rig {
  const world = createWorld(seed, [
    { role: 'human', controller: 'ai', spawn: [human.x, human.y, human.z], posture },
    { role: 'fly', controller: 'ai', spawn: [fly.x, fly.y, fly.z] },
  ]);
  const boxes: StaticBox[] = toStaticBoxes(BEDROOM_GRAYBOX);
  const heads = createHeadBoxes(world);
  boxes.push(...heads);
  const hands = createHandsSystem(boxes, params, heads);
  const flight = createFlightSystem(boxes);
  const hit = createHitSystem(flight, hands, boxes);
  hands.init?.(world);
  flight.init?.(world);
  return { world, boxes, hands, flight, hit };
}

interface Cmd {
  left?: V3;
  flags?: number;
  seq?: number;
  power?: number;
  move?: [number, number];
  yaw?: number;
}

function command(r: Rig, c: Cmd): void {
  const a = r.world.agents[0];
  const at = v3(a?.position[0] ?? 0, a?.position[1] ?? 0, a?.position[2] ?? 0);
  const left = c.left ?? vAdd(at, v3(-0.2, 0.3, -0.4));
  a?.command.set(
    encodeCommand({
      kind: CommandKind.Human,
      flags: c.flags ?? 0,
      leftTarget: [left.x - at.x, left.y - at.y, left.z - at.z],
      rightTarget: [0.2, 0.3, -0.4],
      leftPower: c.power ?? 0,
      rightPower: 0,
      leftStrikeSeq: c.seq ?? 0,
      rightStrikeSeq: 0,
      ...(c.move ? { move: c.move } : {}),
      ...(c.yaw !== undefined ? { yaw: c.yaw } : {}),
    }),
  );
}

function run(r: Rig, ticks: number, each?: () => void, until?: () => boolean): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    for (let i = 0; i < SUBSTEPS_PER_TICK; i++) {
      const ctx = { dt: SUBSTEP_SECONDS, tick: r.world.tick, substep: i };
      r.hands.step(r.world, ctx);
      r.flight.step(r.world, ctx);
      r.hit.step(r.world, ctx);
    }
    r.world.tick++;
    each?.();
    events.push(...r.world.events.drain());
    if (until?.()) break;
  }
  return events;
}

/** Aims the left hand at `aim`, waits for it to settle, then strikes at `power`. */
function strikeAt(r: Rig, aim: V3, power: number, seq = 1): SimEvent[] {
  command(r, { left: aim, power, seq: seq - 1 });
  run(r, 60);
  command(r, { left: aim, power, seq });
  const hand = r.hands.get(0, 'left');
  return run(r, 120, undefined, () => hand?.phase === 'idle');
}

const has = (ev: SimEvent[], type: SimEvent['type']): boolean => ev.some((e) => e.type === type);

describe('MVP-HAND-02 a harder strike strays further', () => {
  /** Distance from the aim to the line the strike follows, over many strikes at one power. */
  function errors(power: number, n: number, pain = false): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = rig(FAR_FLY, DEFAULT_HAND_PARAMS, HUMAN, 'sitting', 100 + i);
      const hand = r.hands.get(0, 'left');
      if (!hand) throw new Error('no hand');
      if (pain) hand.painTimer = 1_000_000;
      const aim = v3(-0.85, 0.95, -1.7);
      command(r, { left: aim, power });
      run(r, 60);
      command(r, { left: aim, power, seq: 1 });
      run(r, 1);
      const from = hand.palm;
      out.push(segmentPointDistance(from, vMad(from, hand.strikeDir, 2), aim).dist);
    }
    return out;
  }

  it('no error at power 0; the error grows with power and never passes the limit', () => {
    const limit = DEFAULT_HAND_PARAMS.deviationAtFullPower;
    expect(Math.max(...errors(0, 20))).toBeLessThan(1e-9);
    const half = errors(0.5, 100);
    const full = errors(1, 100);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(full)).toBeGreaterThan(mean(half) * 1.5);
    expect(Math.max(...full)).toBeLessThanOrEqual(limit + 1e-9);
    expect(Math.max(...full)).toBeGreaterThan(limit * 0.8);
  });

  it('Hand Pain doubles the error (MVP-HAND-06)', () => {
    const limit = DEFAULT_HAND_PARAMS.deviationAtFullPower;
    const hurt = errors(1, 100, true);
    expect(Math.max(...hurt)).toBeLessThanOrEqual(2 * limit + 1e-9);
    expect(Math.max(...hurt)).toBeGreaterThan(limit * 1.6);
  });

  it('the same seed gives the same error (replay)', () => {
    expect(errors(1, 5)).toEqual(errors(1, 5));
  });
});

describe('MVP-HAND-06 Hand Pain', () => {
  const empty = (rng: SeededRng): V3 =>
    v3(-1.3 + rng.nextFloat() * 0.15, TOP, -1.65 + rng.nextFloat() * 0.08);

  it('a hard miss on the nightstand above 6 m/s hurts the hand in 100 of 100 cases', () => {
    const rng = new SeededRng(61);
    for (let n = 0; n < 100; n++) {
      const r = rig();
      const ev = strikeAt(r, empty(rng), 0.5 + rng.nextFloat() * 0.5);
      const impact = ev.find((e) => e.type === 'HandImpact');
      expect(impact?.type === 'HandImpact' && impact.speed > 6).toBe(true);
      expect(has(ev, 'HandPain')).toBe(true);
      const hand = r.hands.get(0, 'left');
      // 3 s of pain, counted down since the impact.
      expect(hand?.painTimer).toBeGreaterThan(3 * 480 - 120 * 4);
    }
  });

  it('while it hurts, the hand strikes at 60% of its speed', () => {
    const rng = new SeededRng(62);
    const r = rig();
    strikeAt(r, empty(rng), 1, 1);
    const hand = r.hands.get(0, 'left');
    expect(hand?.painTimer).toBeGreaterThan(0);
    command(r, { left: empty(rng), power: 1, seq: 2 });
    run(r, 1);
    expect(hand?.strikePeak).toBeCloseTo(12 * 0.6, 9);
  });

  it('no pain below 6 m/s, on the soft blanket, or when the strike kills the fly', () => {
    const rng = new SeededRng(63);
    for (let n = 0; n < 100; n++) {
      // Slow: power 0.3 = 5.7 m/s.
      expect(has(strikeAt(rig(), empty(rng), 0.3), 'HandPain')).toBe(false);
      // Soft: the blanket at full power.
      const blanket = v3(-0.6 + rng.nextFloat() * 0.1, 0.54, -0.95 + rng.nextFloat() * 0.1);
      const soft = strikeAt(rig(), blanket, 1);
      expect(has(soft, 'HandImpact')).toBe(true);
      expect(has(soft, 'HandPain')).toBe(false);
    }
    for (let n = 0; n < 20; n++) {
      const fly = v3(-1.08 + rng.nextFloat() * 0.1, TOP + FLY_R, -1.68 + rng.nextFloat() * 0.08);
      const ev = strikeAt(rig(fly, { ...DEFAULT_HAND_PARAMS, deviationAtFullPower: 0 }), fly, 1);
      expect(has(ev, 'HitConfirmed')).toBe(true);
      expect(has(ev, 'HandPain')).toBe(false);
    }
  });
});

describe('MVP-HAND-07 self-slap', () => {
  const face = (r: Rig): StaticBox | undefined => r.boxes.find((b) => b.id === 'face:0');
  /** The left cheek: the side of the head box facing the left hand. */
  const faceAim = (r: Rig): V3 => {
    const f = face(r);
    return v3(
      f?.min[0] ?? 0,
      ((f?.min[1] ?? 0) + (f?.max[1] ?? 0)) / 2,
      ((f?.min[2] ?? 0) + (f?.max[2] ?? 0)) / 2,
    );
  };

  it('a hand on the own face above 2.5 m/s is a self-slap; slower is not', () => {
    const r = rig();
    const fast = strikeAt(r, faceAim(r), 0);
    expect(fast.find((e) => e.type === 'HandImpact')).toMatchObject({ surfaceId: 'face:0' });
    expect(fast.find((e) => e.type === 'SelfSlap')).toMatchObject({ human: 0, hand: 'left' });
    const slow = rig(FAR_FLY, { ...DEFAULT_HAND_PARAMS, strikeSpeedMin: 2, strikeSpeedMax: 2 });
    const ev = strikeAt(slow, faceAim(slow), 0);
    expect(has(ev, 'HandImpact')).toBe(true);
    expect(has(ev, 'SelfSlap')).toBe(false);
  });

  it('a fly on the face is pinned and dies under the slap (the face is hard)', () => {
    const probe = rig();
    const f = face(probe);
    if (!f) throw new Error('no face');
    const fly = v3(f.min[0] - FLY_R, (f.min[1] + f.max[1]) / 2, (f.min[2] + f.max[2]) / 2);
    const r = rig(fly, { ...DEFAULT_HAND_PARAMS, deviationAtFullPower: 0 });
    expect(r.flight.get(1)?.surfaceId).toBe('face:0');
    const ev = strikeAt(r, fly, 0.5);
    expect(ev.find((e) => e.type === 'HitConfirmed')).toMatchObject({ rule: 'pinned' });
    expect(has(ev, 'SelfSlap')).toBe(true);
  });
});

describe('MVP-HAND-09 moving the body', () => {
  it('lying: Space sits up; sitting: Space stands up beside the bed', () => {
    const r = rig(FAR_FLY, DEFAULT_HAND_PARAMS, v3(0.75, 0.5, -1.3), 'lying');
    command(r, { flags: HumanFlag.Stand });
    const ev = run(
      r,
      200,
      undefined,
      () => r.hands.body(0)?.posture === 'sitting' && r.hands.body(0)?.transition === 0,
    );
    expect(ev.find((e) => e.type === 'HumanPosture')).toMatchObject({ posture: 'sitting' });
    command(r, {});
    run(r, 2);
    command(r, { flags: HumanFlag.Stand });
    const up = run(
      r,
      200,
      undefined,
      () => r.hands.body(0)?.transition === 0 && r.hands.body(0)?.posture === 'standing',
    );
    expect(up.find((e) => e.type === 'HumanPosture')).toMatchObject({ posture: 'standing' });
    expect(r.world.agents[0]?.position[0]).toBeCloseTo(1.15, 9);
  });

  it(
    'never walks into a wall, the bed or the wardrobe; never faster than 1.2 m/s (0.6 crouched)',
    { timeout: 300_000 },
    () => {
      const rng = new SeededRng(91);
      const p = DEFAULT_BODY_PARAMS;
      const solid = toStaticBoxes(BEDROOM_GRAYBOX);
      for (let run2 = 0; run2 < 10; run2++) {
        const r = rig(FAR_FLY, DEFAULT_HAND_PARAMS, v3(1.15, 0.5, -1.3), 'standing', run2);
        const a = r.world.agents[0];
        let prev = v3(a?.position[0] ?? 0, 0, a?.position[2] ?? 0);
        let crouched = false;
        for (let leg = 0; leg < 60; leg++) {
          crouched = rng.nextFloat() < 0.3;
          const yaw = (rng.nextFloat() - 0.5) * 2 * Math.PI;
          command(r, {
            flags: crouched ? HumanFlag.Crouch : 0,
            move: [rng.nextFloat() * 2 - 1, rng.nextFloat() * 2 - 1],
            yaw,
          });
          run(r, 60, () => {
            const at = v3(a?.position[0] ?? 0, a?.position[1] ?? 0, a?.position[2] ?? 0);
            for (const h of p.bodySphereHeights) {
              const c = vAdd(at, v3(0, h, 0));
              for (const b of solid)
                expect(pointBoxDistance(b, c)).toBeGreaterThan(p.bodyRadius - 1e-6);
            }
            const flat = v3(at.x, 0, at.z);
            const limit = (crouched ? p.crouchWalkSpeed : p.walkSpeed) / 120;
            // While switching between crouched and standing the old speed may still apply for a tick.
            expect(vDist(flat, prev)).toBeLessThanOrEqual(p.walkSpeed / 120 + 1e-9);
            if (r.hands.body(0)?.posture === 'crouching' && r.hands.body(0)?.transition === 0)
              expect(vDist(flat, prev)).toBeLessThanOrEqual(limit + 1e-9);
            prev = flat;
          });
        }
      }
    },
  );

  it('the shoulders move with the body (the hands follow it around the room)', () => {
    const r = rig(FAR_FLY, DEFAULT_HAND_PARAMS, v3(1.15, 0.5, -1.0), 'standing');
    command(r, { move: [0, 1], yaw: Math.PI / 2 });
    run(r, 120);
    const a = r.world.agents[0];
    const at = v3(a?.position[0] ?? 0, a?.position[1] ?? 0, a?.position[2] ?? 0);
    const body = r.hands.body(0);
    if (!body) throw new Error('no body');
    const shoulder = vAdd(
      at,
      bodyPointOffset(
        DEFAULT_BODY_PARAMS,
        { from: 'standing', to: 'standing', progress: 1, yaw: body.yaw },
        'leftShoulder',
      ),
    );
    const hand = r.hands.get(0, 'left');
    expect(vDist(hand?.palm ?? v3(0, 0, 0), shoulder)).toBeLessThanOrEqual(
      DEFAULT_HAND_PARAMS.reach + 1e-6,
    );
    expect(vSub(at, v3(1.15, 0.5, -1.0)).x).not.toBe(0);
  });
});
