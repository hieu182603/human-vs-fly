/**
 * M2 harness for the two-hand and air rules (spec MVP-HAND-03..05, MVP-HIT-03, 04, 06). Runs the
 * real hands, flight and hit systems in the bedroom gray box, substep by substep, headless in Node.
 */
import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SeededRng,
  createWorld,
  dcos,
  dsin,
  encodeCommand,
  v3,
  vAdd,
  vDist,
  vFromArray,
  vMad,
  vScale,
  type FlySpecies,
  type SimEvent,
  type V3,
  type WorldState,
} from '@hvf/core';
import { createFlightSystem, type FlightSystem } from '@hvf/flight';
import {
  DEFAULT_HAND_PARAMS,
  createHandsSystem,
  graspPoint,
  thumbSide,
  writeHandCapsules,
  type HandParams,
  type HandsSystem,
} from '@hvf/hands';
import {
  CLAP_FOOTPRINT,
  DEFAULT_HIT_PARAMS,
  createHitSystem,
  handWind,
  type HitSystem,
} from '@hvf/hit';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';

const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
/** Human seated on the bed edge next to the left nightstand (top at y = 0.55). */
const HUMAN = v3(-0.75, 0.5, -1.3);
const TOP = 0.55;
const FLY_R = 0.004;
/** Long harnesses (thousands of cases) get more time than the default on slow CI machines. */
const HARNESS_TIMEOUT = 300_000;
const EXACT: HandParams = { ...DEFAULT_HAND_PARAMS, deviationAtFullPower: 0 };

interface Rig {
  world: WorldState;
  hands: HandsSystem;
  flight: FlightSystem;
  hit: HitSystem;
}

function rig(fly: V3, handParams: HandParams = EXACT, species: FlySpecies = 'housefly'): Rig {
  const world = createWorld(1, [
    { role: 'human', controller: 'ai', spawn: [HUMAN.x, HUMAN.y, HUMAN.z] },
    { role: 'fly', controller: 'ai', spawn: [fly.x, fly.y, fly.z], species },
  ]);
  const hands = createHandsSystem(boxes, handParams);
  const flight = createFlightSystem(boxes);
  const hit = createHitSystem(flight, hands, boxes);
  hands.init?.(world);
  flight.init?.(world);
  return { world, hands, flight, hit };
}

interface Cmd {
  left?: V3;
  right?: V3;
  flags?: number;
  clapSeq?: number;
  leftSeq?: number;
  rightSeq?: number;
  power?: number;
}

const rel = (p: V3): [number, number, number] => [p.x - HUMAN.x, p.y - HUMAN.y, p.z - HUMAN.z];

function command(r: Rig, c: Cmd): void {
  const left = c.left ?? v3(HUMAN.x - 0.2, HUMAN.y + 0.3, HUMAN.z - 0.4);
  const right = c.right ?? v3(HUMAN.x + 0.2, HUMAN.y + 0.3, HUMAN.z - 0.4);
  r.world.agents[0]?.command.set(
    encodeCommand({
      kind: CommandKind.Human,
      flags: c.flags ?? 0,
      leftTarget: rel(left),
      rightTarget: rel(right),
      leftPower: c.power ?? 0,
      rightPower: c.power ?? 0,
      leftStrikeSeq: c.leftSeq ?? 0,
      rightStrikeSeq: c.rightSeq ?? 0,
      clapSeq: c.clapSeq ?? 0,
    }),
  );
}

function substep(r: Rig, i: number, beforeHit?: () => void): void {
  const ctx = { dt: SUBSTEP_SECONDS, tick: r.world.tick, substep: i };
  r.hands.step(r.world, ctx);
  r.flight.step(r.world, ctx);
  beforeHit?.();
  r.hit.step(r.world, ctx);
}

function run(r: Rig, ticks: number, beforeHit?: () => void, until?: () => boolean): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    for (let i = 0; i < SUBSTEPS_PER_TICK; i++) substep(r, i, beforeHit);
    r.world.tick++;
    events.push(...r.world.events.drain());
    if (until?.()) break;
  }
  return events;
}

const flyPos = (r: Rig): V3 => vFromArray(r.world.agents[1]?.position ?? [0, 0, 0]);
const setFly = (r: Rig, p: V3): void => {
  r.world.agents[1]?.position.set([p.x, p.y, p.z]);
};
const kills = (events: SimEvent[], rule?: string): number =>
  events.filter((e) => e.type === 'HitConfirmed' && (rule === undefined || e.rule === rule)).length;

/** Point in open air straight ahead of the seated human, between the two shoulders. */
const AHEAD = v3(HUMAN.x, HUMAN.y + 0.35, HUMAN.z - 0.35);

describe('MVP-HIT-03 clap', () => {
  /** Settles both hands on the clap aim, then claps; returns the events and the palm frame. */
  function clap(r: Rig, at: V3, power = 1): { events: SimEvent[]; frame: ClapFrame | null } {
    const fly = flyPos(r);
    command(r, { left: at, right: at, power });
    run(r, 60);
    // Fixture: the palms 15 cm either side of the aim, so they close straight along one axis
    // (hands sweeping in from elsewhere carry the air and flies in their path along).
    for (const [side, sign] of [
      ['left', -1],
      ['right', 1],
    ] as const) {
      const h = r.hands.get(0, side);
      if (!h) throw new Error('no hand');
      h.palm = vMad(at, v3(1, 0, 0), 0.15 * sign);
      h.facing = v3(-sign, 0, 0);
      h.fingers = v3(0, 0, -1);
      h.vel = v3(0, 0, 0);
      writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps);
      h.prevCaps.set(h.caps);
    }
    // The hands moving to their places pushed air; start the clap with the fly where it was put.
    setFly(r, fly);
    const s = r.flight.get(1);
    if (s) s.vel = v3(0, 0, 0);
    let frame: ClapFrame | null = null;
    command(r, { left: at, right: at, power, clapSeq: 1 });
    const left = r.hands.get(0, 'left');
    const right = r.hands.get(0, 'right');
    const events = run(
      r,
      60,
      () => {
        if (!frame && left && right && left.clapping && right.clapping)
          frame = { axis: left.facing, fingers: left.fingers, across: thumbSide(left) };
      },
      () => left?.phase === 'idle' && right?.phase === 'idle',
    );
    return { events, frame };
  }

  interface ClapFrame {
    axis: V3;
    fingers: V3;
    across: V3;
  }

  it('counts both palms of a clap as one hit against Chitin Armor', () => {
    const r = rig(AHEAD, EXACT, 'bluebottle');
    r.world.agents[1]?.command.set(
      encodeCommand({
        kind: CommandKind.Fly,
        flags: 0,
        thrust: [0, 0, 0],
        look: [0, 0, -1],
        boost: 0,
        skillSeq: 1,
      }),
    );
    const { events } = clap(r, AHEAD);
    expect(events.filter((e) => e.type === 'FlyArmorBroken')).toHaveLength(1);
    expect(events.some((e) => e.type === 'FlyStunned' || e.type === 'HitConfirmed')).toBe(false);
    expect(r.flight.get(1)?.skillTicks).toBe(0);
  });

  it(
    'a fly in the middle of the palms dies in 200 of 200 claps',
    { timeout: HARNESS_TIMEOUT },
    () => {
      const rng = new SeededRng(31);
      let dead = 0;
      for (let n = 0; n < 200; n++) {
        const off = v3(
          (rng.nextFloat() - 0.5) * 0.02,
          (rng.nextFloat() - 0.5) * 0.02,
          (rng.nextFloat() - 0.5) * 0.02,
        );
        const r = rig(vAdd(AHEAD, off));
        const { events } = clap(r, AHEAD, rng.nextFloat());
        expect(events.some((e) => e.type === 'Clap')).toBe(true);
        if (kills(events, 'clap') === 1) dead++;
      }
      expect(dead).toBe(200);
    },
  );

  it(
    'a fly 3 cm past the edge of the palms is thrown, never killed, in 200 of 200 claps',
    { timeout: HARNESS_TIMEOUT },
    () => {
      const rng = new SeededRng(32);
      // Frame of the clap from a dry run (the same hands always meet the same way here).
      const dry = rig(v3(HUMAN.x + 1.5, 1.5, 1.5));
      const frame = clap(dry, AHEAD).frame;
      if (!frame) throw new Error('no clap frame');
      let thrown = 0;
      let dead = 0;
      for (let n = 0; n < 200; n++) {
        const edge = n % 4;
        const t = rng.nextFloat();
        const u =
          edge === 0
            ? CLAP_FOOTPRINT.uMin - 0.03
            : edge === 1
              ? CLAP_FOOTPRINT.uMax + 0.03
              : CLAP_FOOTPRINT.uMin + t * (CLAP_FOOTPRINT.uMax - CLAP_FOOTPRINT.uMin);
        const w =
          edge === 2
            ? -CLAP_FOOTPRINT.wHalf - 0.03
            : edge === 3
              ? CLAP_FOOTPRINT.wHalf + 0.03
              : (t - 0.5) * 2 * CLAP_FOOTPRINT.wHalf;
        const fly = vMad(vMad(AHEAD, frame.fingers, u), frame.across, w);
        const r = rig(fly);
        const { events } = clap(r, AHEAD, rng.nextFloat());
        dead += kills(events);
        if (events.some((e) => e.type === 'FlyStunned' && e.cause === 'air-push')) {
          thrown++;
          expect(vDist(flyPos(r), fly)).toBeGreaterThan(0.01);
        }
      }
      expect(dead).toBe(0);
      expect(thrown).toBe(200);
    },
  );
});

describe('MVP-HIT-04 grab', () => {
  /** Settles the left hand over the aim, then grabs. */
  function grab(r: Rig, aim: V3, beforeHit?: () => void): SimEvent[] {
    command(r, { left: aim });
    run(r, 60);
    command(r, { left: aim, flags: HumanFlag.GrabLeft });
    const hand = r.hands.get(0, 'left');
    const events = run(r, 90, beforeHit, () => hand?.phase === 'idle' || hand?.phase === 'holding');
    command(r, { left: aim });
    return events;
  }

  it(
    'a fly inside the closed hand is caught in 200 of 200 grabs',
    { timeout: HARNESS_TIMEOUT },
    () => {
      const rng = new SeededRng(41);
      let caught = 0;
      for (let n = 0; n < 200; n++) {
        const fly = v3(-1.08 + rng.nextFloat() * 0.1, TOP + FLY_R, -1.68 + rng.nextFloat() * 0.08);
        const r = rig(fly);
        expect(r.flight.get(1)?.mode).toBe('landed');
        const aim = vAdd(
          fly,
          v3((rng.nextFloat() - 0.5) * 0.03, 0.01, (rng.nextFloat() - 0.5) * 0.03),
        );
        const events = grab(r, aim);
        if (events.some((e) => e.type === 'FlyCaught')) caught++;
        expect(kills(events)).toBe(0);
      }
      expect(caught).toBe(200);
    },
  );

  /** Moves the fly out of the grasp along dir from the moment the fingers pass startCurl. */
  function escapeRun(dirOf: (facing: V3, fingers: V3, across: V3) => V3, startCurl: number) {
    const r = rig(AHEAD);
    const hand = r.hands.get(0, 'left');
    if (!hand) throw new Error('no hand');
    let from: V3 | null = null;
    let dir = v3(0, 0, 0);
    let t = 0;
    const events = grab(r, AHEAD, () => {
      if (hand.phase === 'grab' && !from) {
        // Keep the fly in the middle of the hand until it breaks out.
        setFly(r, graspPoint(hand));
        if (hand.curl >= startCurl) {
          from = graspPoint(hand);
          dir = dirOf(hand.facing, hand.fingers, thumbSide(hand));
        }
      } else if (from && hand.holding < 0) {
        t += SUBSTEP_SECONDS;
        setFly(r, vMad(from, dir, 1.5 * t));
      }
    });
    return { r, events };
  }

  it('in the 0.3 s window, a fly flying out through the opening escapes', () => {
    for (const startCurl of [0.05, 0.2, 0.4, 0.6]) {
      const { r, events } = escapeRun((facing) => facing, startCurl);
      expect(events.some((e) => e.type === 'FlyEscaped')).toBe(true);
      expect(events.some((e) => e.type === 'FlyCaught')).toBe(false);
      expect(r.flight.get(1)?.mode).not.toBe('caught');
    }
  });

  it('a fly breaking out through the fingers or the palm is caught', () => {
    const dirs = [
      (_f: V3, fingers: V3) => fingers,
      (_f: V3, _g: V3, across: V3) => across,
      (facing: V3) => vScale(facing, -1),
    ];
    for (const d of dirs) {
      for (const startCurl of [0.2, 0.6]) {
        const { events } = escapeRun(d, startCurl);
        expect(events.some((e) => e.type === 'FlyCaught')).toBe(true);
        expect(events.some((e) => e.type === 'FlyEscaped')).toBe(false);
      }
    }
  });

  it('a held fly moves with the hand; a left click squeezes it, a right click throws it', () => {
    for (const action of ['squeeze', 'throw'] as const) {
      const fly = v3(-1.03, TOP + FLY_R, -1.64);
      const r = rig(fly);
      const aim = vAdd(fly, v3(0, 0.01, 0));
      command(r, { left: aim });
      run(r, 60);
      command(r, { left: aim, flags: HumanFlag.GrabLeft });
      const hand = r.hands.get(0, 'left');
      if (!hand) throw new Error('no hand');
      run(r, 90, undefined, () => hand.holding >= 0);
      expect(hand.holding).toBe(1);
      // Lift the hand: the fly comes along.
      const high = v3(HUMAN.x, HUMAN.y + 0.4, HUMAN.z - 0.4);
      command(r, { left: high });
      run(r, 60);
      expect(hand.phase).toBe('holding');
      expect(vDist(flyPos(r), graspPoint(hand))).toBeLessThan(1e-9);
      expect(r.flight.get(1)?.mode).toBe('caught');
      command(r, {
        left: high,
        leftSeq: action === 'squeeze' ? 1 : 0,
        rightSeq: action === 'throw' ? 1 : 0,
      });
      const events = run(r, 2);
      expect(hand.holding).toBe(-1);
      if (action === 'squeeze') {
        expect(kills(events, 'squeeze')).toBe(1);
        expect(r.flight.get(1)?.mode).toBe('dead');
      } else {
        expect(kills(events)).toBe(0);
        expect(events.some((e) => e.type === 'FlyThrown')).toBe(true);
        const s = r.flight.get(1);
        expect(s?.mode).toBe('stunned');
        expect(s?.stunCause).toBe('thrown');
        // Stunned for 4 s (MVP-HAND-04): thrown in the first substep, then 7 more substeps ran.
        expect(s?.timer).toBe(4 * 480 - 7);
      }
    }
  });
});

describe('MVP-HAND-05 wave', () => {
  const wave = (r: Rig, aim: V3): void => command(r, { right: aim, flags: HumanFlag.Wave });

  it(
    'never kills: 0 HitConfirmed in 10,000 waves near the fly',
    { timeout: HARNESS_TIMEOUT },
    () => {
      const rng = new SeededRng(51);
      let dead = 0;
      for (let n = 0; n < 10_000; n++) {
        // Flies in the air ahead or landed on the nightstand, all within reach of the wave.
        const landed = n % 2 === 0;
        const fly = landed
          ? v3(-1.08 + rng.nextFloat() * 0.1, TOP + FLY_R, -1.68 + rng.nextFloat() * 0.08)
          : vAdd(
              AHEAD,
              v3(
                (rng.nextFloat() - 0.5) * 0.5,
                (rng.nextFloat() - 0.5) * 0.2,
                (rng.nextFloat() - 0.5) * 0.3,
              ),
            );
        const r = rig(fly);
        const aim = landed ? vAdd(fly, v3(0, 0.1, 0.1)) : fly;
        wave(r, aim);
        const events = run(r, 30);
        dead += kills(events);
      }
      expect(dead).toBe(0);
    },
  );

  it(
    'a fly in the 30 cm air cone is pushed at least 10 cm in 200 of 200 cases',
    { timeout: HARNESS_TIMEOUT },
    () => {
      const rng = new SeededRng(52);
      let pushed = 0;
      for (let n = 0; n < 200; n++) {
        // Hover point of the right hand for an aim straight ahead, then the cone along the forward.
        const r0 = rig(v3(HUMAN.x + 1.5, 1.5, 1.5));
        command(r0, { right: AHEAD });
        run(r0, 60);
        const hand0 = r0.hands.get(0, 'right');
        if (!hand0) throw new Error('no hand');
        const apex = hand0.palm;
        const d = 0.05 + rng.nextFloat() * 0.25;
        const a = (rng.nextFloat() - 0.5) * 1.2;
        const forward = v3(0, 0, -1);
        const side = v3(1, 0, 0);
        const fly = vMad(vMad(apex, forward, d * dcos(a)), side, d * dsin(a));
        const r = rig(fly);
        command(r, { right: AHEAD });
        run(r, 60);
        setFly(r, fly);
        const s = r.flight.get(1);
        if (s) s.vel = v3(0, 0, 0);
        wave(r, AHEAD);
        run(r, 120);
        if (vDist(flyPos(r), fly) >= 0.1) pushed++;
      }
      expect(pushed).toBe(200);
    },
  );
});

describe('MVP-HIT-06 air ahead of the hand', () => {
  /** Strikes at a hovering fly with a hand whose top speed is exactly `speed`. */
  function touches(speed: number, cases: number, seed: number): number {
    const params: HandParams = { ...EXACT, strikeSpeedMin: speed, strikeSpeedMax: speed };
    const rng = new SeededRng(seed);
    let touched = 0;
    for (let n = 0; n < cases; n++) {
      const fly = v3(
        -1.0 + rng.nextFloat() * 0.1,
        0.95 + rng.nextFloat() * 0.1,
        -1.05 + rng.nextFloat() * 0.1,
      );
      const r = rig(fly, params);
      command(r, { left: fly });
      run(r, 60);
      setFly(r, fly);
      command(r, { left: fly, leftSeq: 1 });
      const hand = r.hands.get(0, 'left');
      const events = run(r, 120, undefined, () => hand?.phase !== 'strike');
      if (events.some((e) => e.type === 'FlyStunned' || e.type === 'HitConfirmed')) touched++;
    }
    return touched;
  }

  it(
    'a 1 m/s hand touches a hovering fly in under 5% of 1,000 cases',
    { timeout: HARNESS_TIMEOUT },
    () => {
      expect(touches(1, 1000, 61)).toBeLessThan(50);
    },
  );

  it(
    'an 8 m/s hand touches a hovering fly in at least 30% of 1,000 cases',
    { timeout: HARNESS_TIMEOUT },
    () => {
      expect(touches(8, 1000, 62)).toBeGreaterThanOrEqual(300);
    },
  );

  it('wind reaches no further than its radius and only ahead of the hand', () => {
    const p = DEFAULT_HIT_PARAMS;
    const h = {
      palm: v3(0, 1, 0),
      vel: v3(4, 0, 0),
      phase: 'strike' as const,
      fingers: v3(0, 0, -1),
      holding: -1,
    };
    expect(handWind(h, v3(0.05, 1, 0), p).x).toBeGreaterThan(1);
    expect(handWind(h, v3(p.windRadius + 0.001, 1, 0), p).x).toBe(0);
    expect(handWind(h, v3(-0.05, 1, 0), p).x).toBe(0);
    expect(handWind({ ...h, vel: v3(0.1, 0, 0) }, v3(0.05, 1, 0), p).x).toBe(0);
    expect(handWind({ ...h, holding: 1 }, v3(0.05, 1, 0), p).x).toBe(0);
  });
});
