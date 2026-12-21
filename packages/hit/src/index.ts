import {
  ARMOR_BREAK_SECONDS,
  SIM_HZ,
  CommandKind,
  FlyFlag,
  decodeCommand,
  dcos,
  vAdd,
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
  graspPoint,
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
  /** Swept contact is reported within this distance, metres. */
  readonly contactEpsilon: number;
  /** Both palms together close faster than this to kill in a clap, m/s (MVP-HIT-03). */
  readonly clapKillSpeed: number;
  /** A fly this far outside the palms in a clap is pushed away instead, metres. */
  readonly clapPushMargin: number;
  /** A clap only catches a fly this close to the plane the palms meet in, metres. */
  readonly clapSlabHalf: number;
  /** Speed a clap's air throws a fly outward, m/s. */
  readonly clapPushSpeed: number;
  /** Radius of the space inside a closing hand that holds a fly, metres (MVP-HIT-04). */
  readonly graspRadius: number;
  /** Speed a thrown fly leaves the hand, m/s (MVP-HAND-04). */
  readonly throwSpeed: number;
  /** Air ahead of a moving palm reaches this far, metres (MVP-HIT-06). */
  readonly windRadius: number;
  /** Inside this distance of the palm the air moves at the hand's full speed, metres. */
  readonly windCore: number;
  /** A hand slower than this moves no air worth counting, m/s. */
  readonly windMinHandSpeed: number;
  /** Wave: reach of the gust cone, its half angle (cosine) and its speed at the palm (MVP-HAND-05). */
  readonly waveReach: number;
  readonly waveConeCos: number;
  readonly waveWindSpeed: number;
}

export const DEFAULT_HIT_PARAMS: HitParams = {
  strikeSpeedThreshold: 2.5,
  gapSafetyMargin: 0.001,
  grabEscapeWindow: 0.3,
  nearMissDistance: 0.008,
  nearMissMinHandSpeed: 2,
  flyRadius: DEFAULT_FLY_PARAMS.radius,
  pinTolerance: 0.002,
  contactEpsilon: 5e-5,
  clapKillSpeed: 2.5,
  clapPushMargin: 0.04,
  clapSlabHalf: 0.03,
  clapPushSpeed: 1.5,
  graspRadius: 0.04,
  throwSpeed: 3,
  windRadius: 0.15,
  windCore: 0.06,
  windMinHandSpeed: 0.3,
  waveReach: 0.45,
  waveConeCos: 0.5,
  waveWindSpeed: 3,
};

/** Clap footprint of a palm in its own frame: along the fingers (u) and across (w), metres. */
export const CLAP_FOOTPRINT = {
  uMin: -PALM_HALF_EXTENTS[2],
  uMax: PALM_HALF_EXTENTS[2] + 0.075,
  wHalf: PALM_HALF_EXTENTS[0],
} as const;

/**
 * Air velocity a moving hand makes at a point (MVP-HIT-06): strongest at the palm, gone at
 * windRadius, only ahead of the motion. A wave (MVP-HAND-05) also blows outward along its cone.
 */
export function handWind(
  h: Pick<HandState, 'palm' | 'vel' | 'phase' | 'fingers' | 'holding'>,
  at: V3,
  p: HitParams = DEFAULT_HIT_PARAMS,
): V3 {
  let wind = v3(0, 0, 0);
  if (h.holding >= 0) return wind;
  const rel = vSub(at, h.palm);
  const d = vLen(rel);
  const speed = vLen(h.vel);
  if (speed >= p.windMinHandSpeed && d < p.windRadius) {
    const along = vDot(rel, h.vel) / speed;
    if (along > -0.02) {
      const f = d <= p.windCore ? 1 : (p.windRadius - d) / (p.windRadius - p.windCore);
      wind = vScale(h.vel, f);
    }
  }
  if (h.phase === 'wave' && d < p.waveReach && d > 1e-6) {
    const cos = vDot(rel, h.fingers) / d;
    if (cos >= p.waveConeCos) {
      const f = 1 - d / p.waveReach;
      wind = vMad(wind, vScale(rel, 1 / d), p.waveWindSpeed * f);
    }
  }
  return wind;
}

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

export type ContactOutcome =
  | 'blocked'
  | 'killed'
  | 'stunned-soft'
  | 'stunned-air'
  | 'stunned-weak'
  | 'stunned-air-push'
  | 'caught'
  | 'thrown'
  | 'escaped';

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
  /** Strike id of each hand's last strike that touched a fly. */
  const touchedStrike = new Map<number, number>();
  // A single impact can be detected by many capsules and again throughout the hold.
  // Suppress that strike only; the other hand or a new strike can still hit this fly.
  const blocked = new Map<string, number>();
  const blockKey = (h: HandState, fly: FlyState): string => `${h.human}:${h.side}:${fly.agent}`;
  /** Humans whose palms were together at the end of the last substep (clap). */
  const clapClosed = new Set<AgentId>();
  /** Hand index and fly that was inside the closing hand last substep (grab). */
  const inGrasp = new Set<string>();

  function pinSurface(at: V3, push: V3): { box: StaticBox; normal: V3 } | null {
    const sweep = sweepSphere(boxes, at, vScale(push, params.pinTolerance), params.flyRadius);
    if (sweep) return { box: sweep.box, normal: sweep.normal };
    const rest = restingFace(boxes, at, params.flyRadius, params.pinTolerance);
    if (rest && vDot(push, rest.normal) < -0.5) return { box: rest.box, normal: rest.normal };
    return null;
  }

  function block(
    world: WorldState,
    fly: FlyState,
    h: HandState,
    at: V3,
    capsule: number,
    tick: number,
  ): boolean {
    if (fly.species !== 'bluebottle' || fly.skillTicks === 0) return false;
    fly.skillTicks = 0;
    fly.armorBreakTicks = Math.round(ARMOR_BREAK_SECONDS * SIM_HZ);
    fly.skillOrigin = at;
    blocked.set(blockKey(h, fly), h.strikeId);
    if (h.clapping) {
      const other = hands.get(h.human, h.side === 'left' ? 'right' : 'left');
      if (other) blocked.set(blockKey(other, fly), other.strikeId);
    }
    contacts.push({ fly: fly.agent, human: h.human, hand: h.side, capsule, outcome: 'blocked' });
    world.events.push({ type: 'FlyArmorBroken', tick, fly: fly.agent });
    return true;
  }

  function kill(
    world: WorldState,
    fly: FlyState,
    h: HandState,
    at: V3,
    capsule: number,
    rule: 'pinned' | 'finger-gap' | 'clap' | 'squeeze',
    tick: number,
  ): void {
    if (rule !== 'squeeze' && block(world, fly, h, at, capsule, tick)) return;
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
    cause: 'soft' | 'air' | 'weak' | 'air-push',
    tick: number,
  ): void {
    if (cause !== 'air-push' && block(world, fly, h, at, capsule, tick)) return;
    const wasStunned = fly.mode === 'stunned';
    flight.stun(world, fly.agent, at, velocity, cause);
    contacts.push({
      fly: fly.agent,
      human: h.human,
      hand: h.side,
      capsule,
      outcome: `stunned-${cause}`,
    });
    if (!wasStunned) world.events.push({ type: 'FlyStunned', tick, fly: fly.agent, cause });
  }

  const palmId = (h: HandState): string => `hand:${h.human}:${h.side}`;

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

    // MVP-FLY-03: only a deliberate slow approach to a resting palm can land.
    // Fingers, swings and the other hand still follow the ordinary hit rules.
    if (
      fly.mode === 'flying' &&
      h.phase === 'idle' &&
      best.c < 4 &&
      vLen(rel) <= flight.params.maxLandingSpeed &&
      vDot(rel, n) > 0 &&
      Math.abs(vDot(n, h.facing)) > 0.4
    ) {
      const agent = world.agents[fly.agent];
      const cmd = agent && decodeCommand(agent.command);
      if (cmd?.kind === CommandKind.Fly && (cmd.flags & FlyFlag.Land) !== 0) {
        flight.landOnPalm(
          world,
          fly,
          { id: palmId(h), hand: h, half: PALM_HALF_EXTENTS },
          at,
          R_FLY + 2 * params.contactEpsilon,
          ctx.tick,
        );
        return false;
      }
    }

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
      // A strike (not a clap) that ended without touching the fly is a miss (MVP-MATCH-03).
      if (!tr.touched && !h.clapping)
        world.events.push({ type: 'StrikeMissed', tick, human: h.human, hand: h.side });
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

  const flyPos = (world: WorldState, fly: FlyState): V3 =>
    vFromArray(world.agents[fly.agent]?.position ?? [0, 0, 0]);

  function record(fly: FlyState, h: HandState, outcome: ContactOutcome): void {
    contacts.push({ fly: fly.agent, human: h.human, hand: h.side, capsule: -1, outcome });
  }

  /**
   * MVP-HIT-03: on the substep the two palms meet, a fly inside the space between them dies; a
   * fly just outside it (up to clapPushMargin) is thrown away by the air and stunned.
   */
  function clapRule(world: WorldState, left: HandState, right: HandState, ctx: StepContext): void {
    const closed =
      left.clapping &&
      right.clapping &&
      vDist(left.palm, right.palm) <= hands.params.clapStopDistance + 1e-4;
    const was = clapClosed.has(left.human);
    if (closed) clapClosed.add(left.human);
    else clapClosed.delete(left.human);
    if (!closed || was) return;
    const mid = vLerp(left.palm, right.palm, 0.5);
    const axis = vNorm(vSub(right.palm, left.palm), left.facing);
    const across = thumbSide(left);
    const fast = left.strikeSpeed + right.strikeSpeed > params.clapKillSpeed;
    const m = params.clapPushMargin;
    for (const fly of flight.all()) {
      if (fly.mode === 'dead' || fly.mode === 'caught') continue;
      const at = flyPos(world, fly);
      const rel = vSub(at, mid);
      const along = vDot(rel, axis);
      if (along > params.clapSlabHalf + m || along < -params.clapSlabHalf - m) continue;
      const u = vDot(rel, left.fingers);
      const w = vDot(rel, across);
      const inU = u >= CLAP_FOOTPRINT.uMin && u <= CLAP_FOOTPRINT.uMax;
      const inW = w >= -CLAP_FOOTPRINT.wHalf && w <= CLAP_FOOTPRINT.wHalf;
      const inSlab = along <= params.clapSlabHalf && along >= -params.clapSlabHalf;
      if (inU && inW && inSlab) {
        if (fast) kill(world, fly, left, at, -1, 'clap', ctx.tick);
        else stun(world, fly, left, at, v3(0, 0, 0), -1, 'weak', ctx.tick);
        continue;
      }
      const nearU = u >= CLAP_FOOTPRINT.uMin - m && u <= CLAP_FOOTPRINT.uMax + m;
      const nearW = w >= -CLAP_FOOTPRINT.wHalf - m && w <= CLAP_FOOTPRINT.wHalf + m;
      if (!nearU || !nearW) continue;
      // Thrown outward, away from the palms, by the air they squeeze out.
      const out = vNorm(vMad(rel, axis, -along), across);
      stun(world, fly, left, at, vScale(out, params.clapPushSpeed), -1, 'air-push', ctx.tick);
    }
  }

  /**
   * MVP-HIT-04: a closing hand catches a fly inside its grasp. While the hand still closes, a fly
   * that leaves the grasp through the opening (the side the palm faces, narrowing as the fingers
   * curl) escapes; leaving any other way runs into the fingers and is caught.
   */
  function grabRule(world: WorldState, h: HandState, hi: number, ctx: StepContext): void {
    if (h.phase !== 'grab' || h.holding >= 0) {
      for (const k of [...inGrasp]) if (k.startsWith(`${hi}:`)) inGrasp.delete(k);
      return;
    }
    const g = graspPoint(h);
    for (const fly of flight.all()) {
      if (fly.mode === 'dead' || fly.mode === 'caught') continue;
      const key = `${hi}:${fly.agent}`;
      const at = flyPos(world, fly);
      const off = vSub(at, g);
      const inside = vLen(off) <= params.graspRadius;
      const was = inGrasp.has(key);
      if (inside) inGrasp.add(key);
      else inGrasp.delete(key);
      if (h.curl <= 0) continue;
      let caught = inside && h.curl >= 1;
      if (!caught && was && !inside) {
        // Half angle of the opening shrinks from 90 degrees (open) to 0 (closed).
        const cosOpen = dcos((Math.PI / 2) * (1 - h.curl));
        const out = vNorm(off, h.facing);
        if (vDot(out, h.facing) >= cosOpen) {
          record(fly, h, 'escaped');
          world.events.push({ type: 'FlyEscaped', tick: ctx.tick, fly: fly.agent });
        } else {
          caught = true;
        }
      }
      if (caught) {
        inGrasp.delete(key);
        h.holding = fly.agent;
        flight.hold(world, fly.agent, g);
        record(fly, h, 'caught');
        world.events.push({
          type: 'FlyCaught',
          tick: ctx.tick,
          fly: fly.agent,
          human: h.human,
          hand: h.side,
        });
        return;
      }
    }
  }

  /** MVP-HAND-04: a held fly moves with the hand; a left click squeezes it, a right click throws it. */
  function holdRule(world: WorldState, h: HandState, ctx: StepContext): void {
    if (h.holding < 0) return;
    const fly = flight.get(h.holding);
    if (!fly || fly.mode !== 'caught') {
      h.holding = -1;
      return;
    }
    const g = graspPoint(h);
    const left = hands.get(h.human, 'left');
    const right = hands.get(h.human, 'right');
    if (left?.clicked) {
      h.holding = -1;
      kill(world, fly, h, g, -1, 'squeeze', ctx.tick);
    } else if (right?.clicked) {
      h.holding = -1;
      flight.stun(
        world,
        fly.agent,
        vMad(g, h.facing, 0.03),
        vScale(h.facing, params.throwSpeed),
        'thrown',
      );
      record(fly, h, 'thrown');
      world.events.push({ type: 'FlyStunned', tick: ctx.tick, fly: fly.agent, cause: 'thrown' });
      world.events.push({ type: 'FlyThrown', tick: ctx.tick, fly: fly.agent });
    } else {
      flight.hold(world, fly.agent, g);
    }
  }

  /** MVP-HIT-06: hands push air; the fly feels the sum next substep. */
  function windRule(world: WorldState, allHands: readonly HandState[]): void {
    for (const fly of flight.all()) {
      let wind = v3(0, 0, 0);
      if (fly.mode !== 'dead' && fly.mode !== 'caught') {
        const at = flyPos(world, fly);
        for (const h of allHands) wind = vAdd(wind, handWind(h, at, params));
      }
      flight.setWind(fly.agent, wind);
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
      for (const h of allHands) holdRule(world, h, ctx);
      for (const left of allHands) {
        if (left.side !== 'left') continue;
        const right = hands.get(left.human, 'right');
        if (right) clapRule(world, left, right, ctx);
      }
      for (let hi = 0; hi < allHands.length; hi++)
        grabRule(world, allHands[hi] as HandState, hi, ctx);
      for (const fly of flight.all()) {
        for (let hi = 0; hi < allHands.length; hi++) {
          const h = allHands[hi] as HandState;
          if ((fly.mode === 'landed' || fly.mode === 'takeoff') && fly.surfaceId === palmId(h))
            continue;
          if (blocked.size > 0) {
            const key = blockKey(h, fly);
            const id = blocked.get(key);
            if (id !== undefined) {
              if (id === h.strikeId) {
                if (h.phase === 'idle' && clearance(h, flyPos(world, fly)) > params.gapSafetyMargin)
                  blocked.delete(key);
                // Even on separation the sweep starts inside the protected contact.
                continue;
              }
              blocked.delete(key);
            }
          }
          let touched = false;
          // Only strikes sweep: a clap, grab, wave or held fly is decided by its own rule above.
          const sweeps = !h.clapping && h.holding < 0 && h.phase !== 'grab' && h.phase !== 'wave';
          if (fly.mode !== 'dead' && fly.mode !== 'caught' && sweeps) {
            touched = sweepHand(world, h, fly, ctx);
            if (!touched) {
              const before = contacts.length;
              fingerGapRule(world, h, fly, ctx);
              touched = contacts.length > before;
            }
          }
          trackNearMiss(world, h, hi, fly, touched, ctx.tick);
          if (touched) touchedStrike.set(hi, h.strikeId);
        }
      }
      // MVP-HAND-06: a hard miss (no fly touched by this strike) on furniture hurts the hand.
      for (let hi = 0; hi < allHands.length; hi++) {
        const h = allHands[hi] as HandState;
        const im = h.impact;
        if (!im || im.box.hardness !== 'hard' || im.box.id.startsWith('face:')) continue;
        if (im.speed <= hands.params.handPainSpeed) continue;
        if (touchedStrike.get(hi) === h.strikeId) continue;
        hands.hurt(world, h, ctx.tick);
      }
      windRule(world, allHands);
    },
    hashState(hs) {
      for (const [key, id] of blocked) hs.string(key).u32(id);
      for (const human of [...clapClosed].sort((a, b) => a - b)) hs.u32(human);
      for (const key of [...inGrasp].sort()) hs.string(key);
      for (const [hi, id] of [...touchedStrike.entries()].sort((a, b) => a[0] - b[0]))
        hs.u32(hi).u32(id);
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
