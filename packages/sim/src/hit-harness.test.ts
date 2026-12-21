/**
 * Hit detection harness (spec MVP-HIT, Gate 0). Runs the real hands, flight and hit systems in
 * the bedroom gray box, substep by substep, headless in Node.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CommandKind,
  SUBSTEPS_PER_TICK,
  SUBSTEP_SECONDS,
  SeededRng,
  createWorld,
  encodeCommand,
  segmentPointDistance,
  v3,
  vAdd,
  vClampLen,
  vDist,
  vFromArray,
  vLerp,
  vMad,
  vScale,
  vSub,
  type SimEvent,
  type FlySpecies,
  type V3,
  type WorldState,
} from '@hvf/core';
import { createFlightSystem, type FlightSystem } from '@hvf/flight';
import {
  CAPSULE_COUNT,
  CAPSULE_RADII,
  CAPSULE_STRIDE,
  DEFAULT_BODY_PARAMS,
  DEFAULT_HAND_PARAMS,
  createHandsSystem,
  fingerAxis,
  writeHandCapsules,
  type HandParams,
  type HandState,
  type HandsSystem,
} from '@hvf/hands';
import { createHitSystem, fingerGapAt, flyHitRadius, minEscapeGap, type HitSystem } from '@hvf/hit';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import { applyRageToHands } from './rage.ts';

const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
/** Human seated on the bed edge next to the left nightstand (top at y = 0.55). */
const HUMAN = v3(-0.75, 0.5, -1.3);
const TOP = 0.55;
const FLY_R = 0.004;
const R_EFF = flyHitRadius();

interface Rig {
  world: WorldState;
  hands: HandsSystem;
  flight: FlightSystem;
  hit: HitSystem;
  hand: HandState;
}

/**
 * The rule harnesses aim exactly where they mean to: a strike's random sideways error
 * (MVP-HAND-02) is tested on its own in hands.test.ts.
 */
const EXACT: HandParams = { ...DEFAULT_HAND_PARAMS, deviationAtFullPower: 0 };

/**
 * The same hands in the rage state (MVP-MATCH-05): the rules harnesses below run once with the
 * normal hands and once with these, and must pass every threshold in both.
 */
const RAGE_EXACT: HandParams = (() => {
  const p = { ...EXACT };
  applyRageToHands(p, EXACT, true);
  return p;
})();
let activeParams: HandParams = EXACT;

function rig(
  fly: V3,
  handParams: HandParams = activeParams,
  seed = 1,
  species: FlySpecies = 'housefly',
): Rig {
  const world = createWorld(seed, [
    { role: 'human', controller: 'ai', spawn: [HUMAN.x, HUMAN.y, HUMAN.z] },
    { role: 'fly', controller: 'ai', spawn: [fly.x, fly.y, fly.z], species },
  ]);
  const hands = createHandsSystem(boxes, handParams);
  const flight = createFlightSystem(boxes);
  const hit = createHitSystem(flight, hands, boxes);
  hands.init?.(world);
  flight.init?.(world);
  const hand = hands.get(0, 'left');
  if (!hand) throw new Error('no left hand');
  return { world, hands, flight, hit, hand };
}

/** Test fixture: put the hand where it would wait before striking at `aim`, already settled. */
function placeAtHover(r: Rig, aim: V3, onSurface: boolean, params = DEFAULT_HAND_PARAMS): void {
  const shoulder = vAdd(HUMAN, v3(...DEFAULT_BODY_PARAMS.shapes.sitting.leftShoulder));
  const raw = onSurface
    ? vMad(aim, v3(0, 1, 0), params.hoverHeight)
    : vMad(shoulder, vSub(aim, shoulder), params.hoverFraction);
  const h = r.hand;
  h.palm = vAdd(shoulder, vClampLen(vSub(raw, shoulder), params.reach));
  h.facing = onSurface ? v3(0, -1, 0) : vScale(vSub(aim, h.palm), 1 / vDist(aim, h.palm));
  h.fingers = onSurface ? v3(0, 0, -1) : h.fingers;
  writeHandCapsules(h.palm, h.facing, h.fingers, h.side, h.spread, h.caps);
  h.prevCaps.set(h.caps);
}

function strike(r: Rig, aim: V3, power: number, seq = 1): void {
  r.world.agents[0]?.command.set(
    encodeCommand({
      kind: CommandKind.Human,
      flags: 0,
      leftTarget: [aim.x - HUMAN.x, aim.y - HUMAN.y, aim.z - HUMAN.z],
      rightTarget: [0.2, 0.3, -0.4],
      leftPower: power,
      rightPower: 0,
      leftStrikeSeq: seq,
      rightStrikeSeq: 0,
    }),
  );
}

/** One substep in the sim's fixed order; `beforeHit` sees the swept poses the hit test will use. */
function substep(r: Rig, i: number, beforeHit?: () => void, afterHit?: () => void): void {
  const ctx = { dt: SUBSTEP_SECONDS, tick: r.world.tick, substep: i };
  r.hands.step(r.world, ctx);
  r.flight.step(r.world, ctx);
  beforeHit?.();
  r.hit.step(r.world, ctx);
  afterHit?.();
}

/** Runs until the strike is over; returns all events. */
function runStrike(
  r: Rig,
  maxTicks = 60,
  hooks: { beforeHit?: () => void; afterHit?: () => void; everyTick?: () => void } = {},
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < maxTicks; t++) {
    hooks.everyTick?.();
    for (let i = 0; i < SUBSTEPS_PER_TICK; i++) substep(r, i, hooks.beforeHit, hooks.afterHit);
    r.world.tick++;
    events.push(...r.world.events.drain());
    if (r.hand.strikeId > 0 && r.hand.phase !== 'strike') break;
  }
  return events;
}

const killed = (events: SimEvent[]): boolean => events.some((e) => e.type === 'HitConfirmed');
const flyPos = (r: Rig): V3 => vFromArray(r.world.agents[1]?.position ?? [0, 0, 0]);

describe('Chitin Armor', () => {
  it('absorbs one complete strike, including the hold, but a second one kills', () => {
    const aim = v3(-1.04, TOP, -1.64);
    const r = rig(v3(aim.x, TOP + FLY_R, aim.z), EXACT, 1, 'bluebottle');
    r.world.agents[1]?.command.set(
      encodeCommand({
        kind: CommandKind.Fly,
        thrust: [0, 0, 0],
        look: [0, 0, -1],
        boost: 0,
        flags: 0,
        skillSeq: 1,
      }),
    );
    placeAtHover(r, aim, true);
    strike(r, aim, 0);
    const first = runStrike(r);
    expect(first.filter((e) => e.type === 'FlyArmorBroken')).toHaveLength(1);
    expect(first.some((e) => e.type === 'FlyStunned' || e.type === 'HitConfirmed')).toBe(false);
    expect(r.flight.get(1)?.skillTicks).toBe(0);
    expect(r.flight.get(1)?.armorBreakTicks).toBeGreaterThan(0);
    for (let t = 0; t < 60; t++) {
      for (let i = 0; i < SUBSTEPS_PER_TICK; i++) substep(r, i);
      r.world.tick++;
    }
    expect(r.flight.get(1)?.mode).toBe('landed');
    placeAtHover(r, aim, true);
    strike(r, aim, 0, 2);
    expect(killed(runStrike(r))).toBe(true);
  });
});

describe.each([
  { name: 'normal', params: EXACT },
  { name: 'rage', params: RAGE_EXACT },
])('hands in $name state', ({ params }) => {
  beforeEach(() => {
    activeParams = params;
  });

  describe('MVP-HIT-01 strike pins the fly on a hard surface', () => {
    it('a palm pressing a landed fly on the nightstand at 3 m/s kills it in 500 of 500 cases', () => {
      const rng = new SeededRng(101);
      let kills = 0;
      for (let n = 0; n < 500; n++) {
        const fly = v3(-1.08 + rng.nextFloat() * 0.1, TOP + FLY_R, -1.68 + rng.nextFloat() * 0.08);
        const r = rig(fly);
        expect(r.flight.get(1)?.mode).toBe('landed');
        const aim = v3(
          fly.x + (rng.nextFloat() - 0.5) * 0.03,
          TOP,
          fly.z + (rng.nextFloat() - 0.5) * 0.03,
        );
        placeAtHover(r, aim, true);
        strike(r, aim, 0); // power 0 = 3 m/s peak
        const events = runStrike(r);
        const impact = events.find((e) => e.type === 'HandImpact');
        expect(impact?.type === 'HandImpact' ? impact.speed : 0).toBeCloseTo(
          activeParams.strikeSpeedMin,
          4,
        );
        if (killed(events)) kills++;
      }
      expect(kills).toBe(500);
    });
  });

  describe('MVP-HIT-02 soft surfaces and open air only stun', () => {
    it('0 kills in 500 strikes on a fly sitting on the blanket at 3 m/s', () => {
      const rng = new SeededRng(202);
      let kills = 0;
      let stunned = 0;
      for (let n = 0; n < 500; n++) {
        const fly = v3(-0.55 + rng.nextFloat() * 0.1, 0.54 + FLY_R, -0.95 + rng.nextFloat() * 0.1);
        const r = rig(fly);
        expect(r.flight.get(1)?.surfaceId).toBe('blanket');
        const aim = v3(
          fly.x + (rng.nextFloat() - 0.5) * 0.03,
          0.54,
          fly.z + (rng.nextFloat() - 0.5) * 0.03,
        );
        placeAtHover(r, aim, true);
        strike(r, aim, 0);
        const events = runStrike(r);
        if (killed(events)) kills++;
        if (events.some((e) => e.type === 'FlyStunned' && e.cause === 'soft')) stunned++;
      }
      expect(kills).toBe(0);
      expect(stunned).toBe(500);
    });

    it('0 kills in 500 strikes at full range of power on a fly hovering in open air', () => {
      const rng = new SeededRng(303);
      let kills = 0;
      let knocked = 0;
      for (let n = 0; n < 500; n++) {
        const fly = v3(
          -1.0 + rng.nextFloat() * 0.1,
          0.95 + rng.nextFloat() * 0.1,
          -1.05 + rng.nextFloat() * 0.1,
        );
        const r = rig(fly);
        expect(r.flight.get(1)?.mode).toBe('flying');
        placeAtHover(r, fly, false);
        strike(r, fly, rng.nextFloat());
        const events = runStrike(r);
        if (killed(events)) kills++;
        if (events.some((e) => e.type === 'FlyStunned' && e.cause === 'air')) knocked++;
        expect(events.some((e) => e.type === 'FlyStunned' && e.cause !== 'air')).toBe(false);
      }
      expect(kills).toBe(0);
      // Since M2 the air ahead of a slow hand blows some flies clear before contact (MVP-HIT-06).
      expect(knocked).toBeGreaterThan(400);
    });
  });

  describe('MVP-HIT-05 finger gaps', () => {
    it('500 slaps with the fly between two fingers: alive exactly when the gap is wider than 9 mm', () => {
      const rng = new SeededRng(505);
      const threshold = minEscapeGap();
      let alive = 0;
      let dead = 0;
      let checked = 0;
      while (checked < 500) {
        const power = rng.nextFloat();
        const aim = v3(
          -1.04 + (rng.nextFloat() - 0.5) * 0.02,
          TOP,
          -1.6 + (rng.nextFloat() - 0.5) * 0.02,
        );
        // Predict the final pose: palm flat on the nightstand, fingers toward -Z.
        const spread =
          activeParams.spreadAtRest +
          (activeParams.spreadAtFullPower - activeParams.spreadAtRest) * power;
        const pose = {
          palm: v3(aim.x, TOP + 0.012, aim.z),
          facing: v3(0, -1, 0),
          fingers: v3(0, 0, -1),
          side: 'left' as const,
          spread,
        };
        const pairs = [
          ['index', 'middle'],
          ['middle', 'ring'],
          ['ring', 'little'],
        ] as const;
        const pair = pairs[Math.floor(rng.nextFloat() * 3)] ?? pairs[0];
        const u = 0.053 + rng.nextFloat() * 0.06;
        const a = fingerAxis(pair[0], spread);
        const b = fingerAxis(pair[1], spread);
        const wa = a.w + ((u - a.u) / a.du) * a.dw;
        const wb = b.w + ((u - b.u) / b.du) * b.dw;
        // Put the fly in the open part of the gap: off-centre only as far as it still fits.
        const slack = Math.max(0, (wa - wb - 2 * 0.009 - threshold) / 2) * 0.8;
        const w = (wa + wb) / 2 + (rng.nextFloat() * 2 - 1) * slack;
        const fly = v3(pose.palm.x + w, TOP + FLY_R, pose.palm.z - u);
        const predicted = fingerGapAt(pose, fly);
        if (!predicted || Math.abs(predicted.gap - threshold) < 1e-4) continue;

        const r = rig(fly);
        placeAtHover(r, aim, true);
        strike(r, aim, power);
        const events = runStrike(r);
        // Expected result from the final hand pose, with the same data the hit system reads.
        const gap = fingerGapAt(r.hand, fly);
        if (!gap || Math.abs(gap.gap - threshold) < 1e-4) continue;
        checked++;
        const shouldLive = gap.gap > threshold;
        expect(killed(events), `gap ${(gap.gap * 1000).toFixed(2)} mm`).toBe(!shouldLive);
        if (shouldLive) alive++;
        else dead++;
      }
      expect(alive).toBeGreaterThan(50);
      expect(dead).toBeGreaterThan(50);
    });
  });
});

describe('Gate 0: no tunnelling', () => {
  /**
   * Reference contact test by dense sampling: true when some hand capsule overlaps the fly sphere
   * by more than 0.1 mm at any time in the substep.
   */
  function referenceContact(h: HandState, c0: V3, c1: V3): boolean {
    for (let c = 0; c < CAPSULE_COUNT; c++) {
      const o = c * CAPSULE_STRIDE;
      const a0 = vFromArray(h.prevCaps, o);
      const b0 = vFromArray(h.prevCaps, o + 3);
      const a1 = vFromArray(h.caps, o);
      const b1 = vFromArray(h.caps, o + 3);
      const R = (CAPSULE_RADII[c] as number) + R_EFF;
      const far =
        Math.min(segmentPointDistance(a0, b0, c0).dist, segmentPointDistance(a1, b1, c1).dist) -
        R -
        Math.max(vDist(a0, a1), vDist(b0, b1)) -
        vDist(c0, c1);
      if (far > 0) continue;
      const travel = Math.max(vDist(a0, a1), vDist(b0, b1)) + vDist(c0, c1);
      const n = Math.ceil(travel / 1e-4) + 1;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const d = segmentPointDistance(vLerp(a0, a1, t), vLerp(b0, b1, t), vLerp(c0, c1, t)).dist;
        if (d - R < -1e-4) return true;
      }
    }
    return false;
  }

  it(
    '0 pass-throughs in 10,000 random strikes, hand up to 15 m/s, input at 30 fps',
    { timeout: 300_000 },
    () => {
      const params = { ...EXACT, strikeSpeedMax: 15 };
      const rng = new SeededRng(2027);
      let tunnels = 0;
      let referenceContacts = 0;
      let peak = 0;
      for (let n = 0; n < 10_000; n++) {
        const kind = n % 3; // 0 landed, 1 hovering, 2 flying with random thrust
        const base = v3(
          -1.12 + rng.nextFloat() * 0.18,
          TOP + FLY_R,
          -1.72 + rng.nextFloat() * 0.14,
        );
        const fly = kind === 0 ? base : v3(base.x, TOP + 0.02 + rng.nextFloat() * 0.1, base.z);
        const r = rig(fly, params, n + 1);
        const onSurface = kind === 0;
        const aim = onSurface
          ? v3(fly.x + (rng.nextFloat() - 0.5) * 0.06, TOP, fly.z + (rng.nextFloat() - 0.5) * 0.06)
          : v3(
              fly.x + (rng.nextFloat() - 0.5) * 0.06,
              fly.y + (rng.nextFloat() - 0.5) * 0.06,
              fly.z + (rng.nextFloat() - 0.5) * 0.06,
            );
        placeAtHover(r, aim, onSurface, params);
        strike(r, aim, rng.nextFloat());
        let tickNo = 0;
        let refContact = false;
        runStrike(r, 60, {
          beforeHit: () => {
            const s = r.flight.get(1);
            refContact = !!s && s.mode !== 'dead' && referenceContact(r.hand, s.prev, flyPos(r));
          },
          afterHit: () => {
            if (!refContact) return;
            referenceContacts++;
            const found = r.hit.lastContacts().some((c) => c.fly === 1 && c.hand === 'left');
            if (!found) tunnels++;
          },
          everyTick: () => {
            // 30 fps client: a new Command every 4 ticks (120 Hz sim).
            if (kind === 2 && tickNo % 4 === 0) {
              const f = (): number => rng.nextFloat() * 2 - 1;
              r.world.agents[1]?.command.set(
                encodeCommand({
                  kind: CommandKind.Fly,
                  flags: 0,
                  thrust: [f(), f(), f()],
                  look: [f(), f(), f()],
                  boost: 0,
                }),
              );
            }
            tickNo++;
          },
        });
        peak = Math.max(peak, r.hand.strikePeak);
      }
      expect(tunnels).toBe(0);
      expect(referenceContacts).toBeGreaterThan(3000);
      expect(peak).toBeGreaterThan(14.9);
    },
  );
});
