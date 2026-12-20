import {
  dcos,
  pointBoxDistance,
  restingFace,
  segmentPointDistance,
  sweepSphere,
  v3,
  vDist,
  vDot,
  vFromArray,
  vLen,
  vLerp,
  vMad,
  vNorm,
  vScale,
  vSub,
  type AgentId,
  type SimSystem,
  type StaticBox,
  type StepContext,
  type V3,
  type WorldState,
} from '@hvf/core';
import { DEFAULT_FLY_PARAMS, type FlightSystem, type FlyState } from '@hvf/flight';
import {
  CAPSULE_COUNT,
  CAPSULE_RADII,
  CAPSULE_STRIDE,
  FINGER_RADIUS,
  PALM_CAPSULE_RADIUS,
  PALM_HALF_EXTENTS,
  fingerAngle,
  fingerAxis,
  thumbSide,
  type Finger,
  type HandState,
  type HandsSystem,
} from '@hvf/hands';

/**
 * Hit rules from GDD 2.3 and spec MVP-HIT. All checks are swept tests between two substeps, so a
 * fast hand never passes through the fly at any frame rate. Physics (Rapier) never decides a hit.
 */
export interface HitParams {
  /** A strike kills only above this speed into the pinning surface, m/s (MVP-HIT-01). */
  readonly strikeSpeedThreshold: number;
  /** Extra clearance added to the fly diameter when checking finger gaps, metres (MVP-HIT-05). */
  readonly gapSafetyMargin: number;
  /** Time the fly has to escape a hand that is closing, seconds (grab, M2). */
  readonly grabEscapeWindow: number;
  /** A miss closer than this while the hand moves fast counts as a Near Miss, metres. */
  readonly nearMissDistance: number;
  readonly nearMissMinHandSpeed: number;
  /** Fly collision radius, metres (shared with @hvf/flight). */
  readonly flyRadius: number;
  /** The fly counts as pinned when a surface is this close behind it, metres. */
  readonly pinTolerance: number;
  /** Stun after a hit with nothing behind the fly, or a slow press, seconds (MVP-FLY-06: 1.5 to 4). */
  readonly stunAirSeconds: number;
  /** Stun after a hit on a soft surface, seconds. */
  readonly stunSoftSeconds: number;
  /** Swept contact is reported within this distance, metres. */
  readonly contactEpsilon: number;
}

export const DEFAULT_HIT_PARAMS: HitParams = {
  strikeSpeedThreshold: 2.5,
  gapSafetyMargin: 0.001,
  grabEscapeWindow: 0.3,
  nearMissDistance: 0.008,
  nearMissMinHandSpeed: 2,
  flyRadius: DEFAULT_FLY_PARAMS.radius,
  pinTolerance: 0.002,
  stunAirSeconds: 1.5,
  stunSoftSeconds: 2,
  contactEpsilon: 5e-5,
};

/** Smallest finger gap (metres) the fly can slip through: its diameter plus the safety margin. */
export function minEscapeGap(p: HitParams = DEFAULT_HIT_PARAMS): number {
  return 2 * p.flyRadius + p.gapSafetyMargin;
}

/**
 * Radius the fly has in hit tests: half the escape gap, so a gap between two fingers lets the fly
 * through exactly when it is wider than minEscapeGap.
 */
export function flyHitRadius(p: HitParams = DEFAULT_HIT_PARAMS): number {
  return minEscapeGap(p) / 2;
}

export interface SweptContact {
  /** Fraction of the substep at first contact. */
  readonly t: number;
  /** Closest point parameter on the capsule axis. */
  readonly s: number;
}

/**
 * First time a capsule (segment A..B with radius folded into R) moving linearly from (A0, B0) to
 * (A1, B1) touches a point moving from C0 to C1, within eps. Conservative advancement: the
 * distance changes at most at rate L = max(|dA - dC|, |dB - dC|), so stepping by f/L never steps
 * over a contact. Returns null when there is no contact in the substep.
 */
export function sweptCapsulePoint(
  a0: V3,
  b0: V3,
  a1: V3,
  b1: V3,
  c0: V3,
  c1: V3,
  R: number,
  eps: number,
): SweptContact | null {
  const da = vSub(a1, a0);
  const db = vSub(b1, b0);
  const dc = vSub(c1, c0);
  const la = vLen(vSub(da, dc));
  const lb = vLen(vSub(db, dc));
  const L = la > lb ? la : lb;
  let t = 0;
  for (let i = 0; i < 4096; i++) {
    const a = vMad(a0, da, t);
    const b = vMad(b0, db, t);
    const c = vMad(c0, dc, t);
    const q = segmentPointDistance(a, b, c);
    const f = q.dist - R;
    if (f <= eps) return { t, s: q.s };
    if (L <= 0) return null;
    t += f / L;
    if (t > 1) return null;
  }
  return null;
}

/**
 * Gap between the two fingers a point lies between, measured across the fingers at that point
 * (MVP-HIT-05). Null when the point is not between two neighbouring non-thumb fingers.
 */
export function fingerGapAt(
  hand: Pick<HandState, 'palm' | 'facing' | 'fingers' | 'side' | 'spread'>,
  point: V3,
): { gap: number; between: readonly [Finger, Finger] } | null {
  const T = thumbSide(hand);
  const rel = vSub(point, hand.palm);
  const u = vDot(rel, hand.fingers);
  const w = vDot(rel, T);
  const pairs = [
    ['index', 'middle'],
    ['middle', 'ring'],
    ['ring', 'little'],
  ] as const;
  for (const [fa, fb] of pairs) {
    const a = fingerAxis(fa, hand.spread);
    const b = fingerAxis(fb, hand.spread);
    const la = (u - a.u) / a.du;
    const lb = (u - b.u) / b.du;
    if (la < 0 || lb < 0 || la > a.length || lb > b.length) continue;
    const wa = a.w + la * a.dw;
    const wb = b.w + lb * b.dw;
    if (w > wa || w < wb) continue;
    // Spacing of the two axes measured perpendicular to their bisector, minus both radii.
    const half = (fingerAngle(fa, hand.spread) + fingerAngle(fb, hand.spread)) / 2;
    return { gap: (wa - wb) * dcos(half) - 2 * FINGER_RADIUS, between: [fa, fb] };
  }
  return null;
}

export type ContactOutcome = 'killed' | 'stunned-soft' | 'stunned-air' | 'stunned-weak';

export interface ContactRecord {
  readonly fly: AgentId;
  readonly human: AgentId;
  readonly hand: 'left' | 'right';
  /** Capsule index (0-3 palm, then HAND_CAPSULES order), or -1 for the finger-gap rule. */
  readonly capsule: number;
  readonly outcome: ContactOutcome;
}

export interface HitSystem extends SimSystem {
  readonly params: HitParams;
  /** Contacts resolved in the most recent substep (for harnesses, cinematics and debugging). */
  lastContacts(): readonly ContactRecord[];
}

interface NearMissTrack {
  strikeId: number;
  minClear: number;
  touched: boolean;
  done: boolean;
}

/** Palm centre at the start of the substep: middle of the first palm capsule row pair. */
function palmFrom(caps: Float64Array): V3 {
  const a = vFromArray(caps, 6); // second palm row, endpoint A
  const b = vFromArray(caps, 15); // third palm row, endpoint B
  return vLerp(a, b, 0.5);
}

/**
 * Hit system (substep phase, after hands and flight). For each hand and fly it sweeps every hand
 * capsule against the moving fly sphere, then applies MVP-HIT-01 (kill when the fly is pinned
 * against a hard surface above 2.5 m/s), MVP-HIT-02 (soft surface or open air: stun, never kill),
 * MVP-HIT-05 (finger gaps) and the Near Miss event. Clap, grab and air push come in M2.
 */
export function createHitSystem(
  flight: FlightSystem,
  hands: HandsSystem,
  boxes: readonly StaticBox[] = [],
  params: HitParams = DEFAULT_HIT_PARAMS,
): HitSystem {
  const R_FLY = flyHitRadius(params);
  let contacts: ContactRecord[] = [];
  const tracks = new Map<string, NearMissTrack>();

  function pinSurface(at: V3, push: V3): { box: StaticBox; normal: V3 } | null {
    const sweep = sweepSphere(boxes, at, vScale(push, params.pinTolerance), params.flyRadius);
    if (sweep) return { box: sweep.box, normal: sweep.normal };
    const rest = restingFace(boxes, at, params.flyRadius, params.pinTolerance);
    if (rest && vDot(push, rest.normal) < -0.5) return { box: rest.box, normal: rest.normal };
    return null;
  }

  function kill(
    world: WorldState,
    fly: FlyState,
    h: HandState,
    at: V3,
    capsule: number,
    rule: 'pinned' | 'finger-gap',
    tick: number,
  ): void {
    flight.kill(world, fly.agent, at);
    contacts.push({ fly: fly.agent, human: h.human, hand: h.side, capsule, outcome: 'killed' });
    world.events.push({ type: 'HitConfirmed', tick, attacker: h.human, victim: fly.agent, rule });
  }

  function stun(
    world: WorldState,
    fly: FlyState,
    h: HandState,
    at: V3,
    velocity: V3,
    capsule: number,
    cause: 'soft' | 'air' | 'weak',
    tick: number,
  ): void {
    const wasStunned = fly.mode === 'stunned';
    const seconds = cause === 'soft' ? params.stunSoftSeconds : params.stunAirSeconds;
    flight.stun(world, fly.agent, at, velocity, seconds);
    contacts.push({
      fly: fly.agent,
      human: h.human,
      hand: h.side,
      capsule,
      outcome: `stunned-${cause}`,
    });
    if (!wasStunned) world.events.push({ type: 'FlyStunned', tick, fly: fly.agent, cause });
  }

  function sweepHand(world: WorldState, h: HandState, fly: FlyState, ctx: StepContext): boolean {
    const c0 = fly.prev;
    const c1 = vFromArray(world.agents[fly.agent]?.position ?? [0, 0, 0]);
    const p0 = palmFrom(h.prevCaps);
    const p1 = palmFrom(h.caps);
    // Broadphase: the whole hand lies within 0.17 m of the palm centre.
    const near = segmentPointDistance(p0, p1, c1).dist;
    if (near > 0.17 + vDist(c0, c1) + R_FLY) return false;

    let best: { t: number; s: number; c: number } | null = null;
    for (let c = 0; c < CAPSULE_COUNT; c++) {
      const o = c * CAPSULE_STRIDE;
      const hit = sweptCapsulePoint(
        vFromArray(h.prevCaps, o),
        vFromArray(h.prevCaps, o + 3),
        vFromArray(h.caps, o),
        vFromArray(h.caps, o + 3),
        c0,
        c1,
        (CAPSULE_RADII[c] as number) + R_FLY,
        params.contactEpsilon,
      );
      if (hit && (!best || hit.t < best.t)) best = { t: hit.t, s: hit.s, c };
    }
    if (!best) return false;

    const o = best.c * CAPSULE_STRIDE;
    const a0 = vFromArray(h.prevCaps, o);
    const b0 = vFromArray(h.prevCaps, o + 3);
    const a1 = vFromArray(h.caps, o);
    const b1 = vFromArray(h.caps, o + 3);
    const at = vLerp(c0, c1, best.t);
    const qa = vLerp(a0, a1, best.t);
    const qb = vLerp(b0, b1, best.t);
    const q = vLerp(qa, qb, best.s);
    // The hand covered its displacement in moveFraction of the substep (it may have stopped on a surface).
    const moveTime = ctx.dt * (h.moveFraction > 1e-6 ? h.moveFraction : 1);
    const handVel = vScale(vLerp(vSub(a1, a0), vSub(b1, b0), best.s), 1 / moveTime);
    const flyVel = vScale(vSub(c1, c0), 1 / ctx.dt);
    const rel = vSub(handVel, flyVel);
    const n = vNorm(vSub(at, q), vNorm(rel));
    const push = vLen(rel) > 1e-6 ? vNorm(rel) : n;

    const pin = pinSurface(at, push);
    if (pin && pin.box.hardness === 'hard') {
      const pressSpeed = -vDot(rel, pin.normal);
      if (pressSpeed > params.strikeSpeedThreshold) {
        kill(world, fly, h, at, best.c, 'pinned', ctx.tick);
      } else {
        stun(world, fly, h, at, v3(0, 0, 0), best.c, 'weak', ctx.tick);
      }
    } else if (pin) {
      stun(world, fly, h, at, v3(0, 0, 0), best.c, 'soft', ctx.tick);
    } else {
      // Knocked away in open air: the fly takes the hand's speed along the contact normal.
      const along = vDot(rel, n);
      const velocity = vMad(flyVel, n, along > 0 ? along : 0);
      stun(world, fly, h, vMad(at, n, 1e-4), velocity, best.c, 'air', ctx.tick);
    }
    return true;
  }

  /** MVP-HIT-05: a hand that lands on a hard surface over a fly kills it unless a finger gap is wide enough. */
  function fingerGapRule(world: WorldState, h: HandState, fly: FlyState, ctx: StepContext): void {
    const impact = h.impact;
    if (!impact || impact.box.hardness !== 'hard') return;
    if (impact.speed <= params.strikeSpeedThreshold) return;
    const at = vFromArray(world.agents[fly.agent]?.position ?? [0, 0, 0]);
    if (pointBoxDistance(impact.box, at) > params.flyRadius + params.pinTolerance) return;
    const rel = vSub(at, h.palm);
    // The fly must sit in the slab between the palm plane and the surface.
    const depth = vDot(rel, h.facing);
    if (depth < -0.005 || depth > PALM_CAPSULE_RADIUS + 2 * params.flyRadius + 0.005) return;
    const u = vDot(rel, h.fingers);
    const w = vDot(rel, thumbSide(h));
    if (Math.abs(u) <= PALM_HALF_EXTENTS[2] && Math.abs(w) <= PALM_HALF_EXTENTS[0]) {
      kill(world, fly, h, at, -1, 'pinned', ctx.tick);
      return;
    }
    const gap = fingerGapAt(h, at);
    if (gap && gap.gap < minEscapeGap(params)) kill(world, fly, h, at, -1, 'finger-gap', ctx.tick);
  }

  function clearance(h: HandState, p: V3): number {
    let min = Infinity;
    for (let c = 0; c < CAPSULE_COUNT; c++) {
      const o = c * CAPSULE_STRIDE;
      const d =
        segmentPointDistance(vFromArray(h.caps, o), vFromArray(h.caps, o + 3), p).dist -
        (CAPSULE_RADII[c] as number) -
        params.flyRadius;
      if (d < min) min = d;
    }
    return min;
  }

  function trackNearMiss(
    world: WorldState,
    h: HandState,
    hi: number,
    fly: FlyState,
    touched: boolean,
    tick: number,
  ): void {
    if (h.strikeId === 0) return;
    const key = `${hi}:${fly.agent}`;
    let tr = tracks.get(key);
    if (!tr || tr.strikeId !== h.strikeId) {
      tr = { strikeId: h.strikeId, minClear: Infinity, touched: false, done: false };
      tracks.set(key, tr);
    }
    if (tr.done) return;
    if (touched || fly.mode === 'dead') tr.touched = true;
    if (h.phase === 'strike' || h.impact) {
      const at = vFromArray(world.agents[fly.agent]?.position ?? [0, 0, 0]);
      const c = clearance(h, at);
      if (c < tr.minClear) tr.minClear = c;
    }
    if (h.phase !== 'strike') {
      tr.done = true;
      if (
        !tr.touched &&
        tr.minClear < params.nearMissDistance &&
        h.strikePeak >= params.nearMissMinHandSpeed
      ) {
        world.events.push({
          type: 'NearMiss',
          tick,
          fly: fly.agent,
          distanceM: tr.minClear < 0 ? 0 : tr.minClear,
        });
      }
    }
  }

  return {
    id: 'hit',
    phase: 'hit',
    tickDivisor: 1,
    params,
    step(world, ctx) {
      contacts = [];
      const allHands = hands.all();
      for (const fly of flight.all()) {
        for (let hi = 0; hi < allHands.length; hi++) {
          const h = allHands[hi] as HandState;
          let touched = false;
          if (fly.mode !== 'dead') {
            touched = sweepHand(world, h, fly, ctx);
            if (!touched) {
              const before = contacts.length;
              fingerGapRule(world, h, fly, ctx);
              touched = contacts.length > before;
            }
          }
          trackNearMiss(world, h, hi, fly, touched, ctx.tick);
        }
      }
    },
    hashState(hs) {
      for (const [key, tr] of [...tracks.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        hs.string(key)
          .u32(tr.strikeId)
          .f64(tr.minClear)
          .u32(tr.touched ? 1 : 0)
          .u32(tr.done ? 1 : 0);
      }
    },
    lastContacts: () => contacts,
  };
}
