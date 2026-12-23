import {
  AI_TICK_DIVISOR,
  CommandKind,
  FlyFlag,
  NONE_COMMAND,
  SIM_HZ,
  SeededRng,
  rotateTowards,
  sweepSphere,
  v3,
  vAdd,
  vCross,
  vDist,
  vDot,
  vLen,
  vNorm,
  vScale,
  vSub,
  type Command,
  type FlyCommand,
  type SimEvent,
  type StateHasher,
  type StaticBox,
  type SweepHit,
  type V3,
} from '@hvf/core';
import { HEAD_HALF } from '@hvf/perception';
import type {
  FlySelf,
  HumanObservation,
  MapKnowledge,
  PerceptionSnapshot,
  VisualContact,
} from '@hvf/perception';

/**
 * Fly AI (GDD 2.5, MVP-AIF-01 to 05): utility selection over needs (hunger, safety, stamina) and
 * what the fly perceives of the human. It reads only PerceptionSnapshot and the map it lives in,
 * and writes one Command per AI tick (20 Hz).
 */
export const FLY_BEHAVIOURS = ['forage', 'taunt', 'dodge', 'hide', 'rest'] as const;
export type FlyBehaviour = (typeof FLY_BEHAVIOURS)[number];

export interface FlyNeeds {
  /** Each need is 0..1. */
  readonly hunger: number;
  readonly safety: number;
  readonly stamina: number;
}

export function clampNeeds(n: FlyNeeds): FlyNeeds {
  const c = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  return { hunger: c(n.hunger), safety: c(n.safety), stamina: c(n.stamina) };
}

/** Picks the highest score; ties go to the earliest behaviour in FLY_BEHAVIOURS so the choice is deterministic. */
export function pickBehaviour(scores: Readonly<Record<FlyBehaviour, number>>): FlyBehaviour {
  let best: FlyBehaviour = FLY_BEHAVIOURS[0];
  for (const b of FLY_BEHAVIOURS) if (scores[b] > scores[best]) best = b;
  return best;
}

/** Difficulty numbers the fly needs (MVP-MATCH-04); the sim translates its Difficulty into this. */
export interface FlyAiParams {
  /** Dodge reaction range, milliseconds [min, max]. */
  readonly reactionMs: readonly [number, number];
  /** How long it remembers which side the human strikes from, seconds; 0 never remembers. */
  readonly memorySeconds: number;
  readonly passChance?: number;
  readonly earOffset?: number;
  readonly shelterSeconds?: number;
}

export const DEFAULT_FLY_AI_PARAMS: FlyAiParams = { reactionMs: [90, 180], memorySeconds: 60 };

export interface FlyBrainOptions {
  readonly knowledge: MapKnowledge;
  readonly params?: FlyAiParams;
  readonly seed: number;
}

/** One dodge, for the reaction-time log (MVP-AIF-03). */
export interface DodgeLog {
  readonly detectedTick: number;
  readonly executedTick: number;
  /** Delay the brain drew from the difficulty range, milliseconds. */
  readonly sampledMs: number;
  /** Time from the first sight of the looming hand to the dodge, milliseconds. */
  readonly actualMs: number;
  readonly hand: 'left' | 'right';
}

export interface HideLog {
  readonly startTick: number;
  readonly spot: string;
  /** Tick it settled on the spot, or -1 while it has not. */
  arrivedTick: number;
}

export interface FlyBrainLog {
  readonly dodges: DodgeLog[];
  readonly hides: HideLog[];
  readonly behaviours: { tick: number; behaviour: FlyBehaviour }[];
  /** Side of the human each approach was made from (MVP-AIF-05). */
  readonly approaches: { tick: number; side: 'left' | 'right' }[];
}

export interface FlyBrain {
  think(perception: PerceptionSnapshot): Command;
  readonly behaviour: FlyBehaviour;
  /** Needs as the brain sees them now. */
  readonly needs: FlyNeeds;
  /** 0..1 estimate of how dangerous the human looks now. */
  readonly threat: number;
  /** Draws the side of the human to approach from, avoiding the side it keeps getting struck from. */
  chooseApproachSide(): 'left' | 'right';
  readonly log: FlyBrainLog;
  hashState(h: StateHasher): void;
}

/** Looming: how fast the angular size of a hand must grow (rad/s) and how close it must be (m). */
export const LOOMING_RATE = 1.0;
export const LOOMING_RANGE = 0.9;

const UP = v3(0, 1, 0);
const AI_SECONDS = AI_TICK_DIVISOR / SIM_HZ;

interface HandTrack {
  angular: number;
  distance: number;
  tick: number;
  at: V3;
  still: boolean;
}

interface Dodge {
  readonly detectedTick: number;
  readonly executeAt: number;
  readonly sampledMs: number;
  readonly hand: 'left' | 'right';
  readonly away: V3;
}

export function createFlyBrain(opts: FlyBrainOptions): FlyBrain {
  const k = opts.knowledge;
  const params = opts.params ?? DEFAULT_FLY_AI_PARAMS;
  const rng = new SeededRng((opts.seed ^ 0x466c79) >>> 0);
  const log: FlyBrainLog = { dodges: [], hides: [], behaviours: [], approaches: [] };

  let tick = 0;
  let behaviour: FlyBehaviour = 'taunt';
  let behaviourSince = 0;
  let lastMeal = 0;
  let hungerBase = 0.7;
  let obs: (HumanObservation & { seenTick: number }) | null = null;
  let threatNow = 0;
  /** Threat from what the human looks like now, before recent swings are added (so they cannot feed back). */
  let baseThreat = 0;
  const tracks = new Map<string, HandTrack>();
  const strikes: { tick: number; side: 'left' | 'right' }[] = [];
  let dodge: Dodge | null = null;
  let dodgeUntil = 0;
  let skillSeq = 0;
  let dodgeAway: V3 = UP;
  let lastDodgeAt = -1e9;
  let hoverUntil = 0;
  let needsNow: FlyNeeds = { hunger: 0.35, safety: 1, stamina: 1 };

  // Plans of the behaviours.
  let sortieUntil = 0;
  let nextPass = 0;
  let passUntil = 0;
  let tauntSide: 'left' | 'right' = 'right';
  let tauntPhase: 'ear' | 'skin' = 'ear';
  let visitedFace = false;
  let palm: { side: 'left' | 'right'; at: V3; seen: number; until: number } | null = null;
  let tauntUntil = 0;
  let faceUntil = 0;
  let sideChosenAt = -1e9;
  let committed = false;
  let commitSince = 0;
  let eatWait = 0;
  let hideSpot = '';
  let hideStep = 0;
  let hideArrived = false;
  let hideSince = 0;
  let restTarget: V3 | null = null;

  const brain: FlyBrain = {
    get behaviour() {
      return behaviour;
    },
    get needs() {
      return needsNow;
    },
    get threat() {
      return threatNow;
    },
    chooseApproachSide,
    log,
    think,
    hashState(h) {
      h.u32(skillSeq);
      h.u32(FLY_BEHAVIOURS.indexOf(behaviour)).u32(tick).u32(log.dodges.length).u32(strikes.length);
      h.u32(sortieUntil).u32(nextPass).u32(passUntil);
      h.u32(visitedFace ? 1 : 0);
      if (palm)
        h.string(palm.side)
          .u32(palm.seen)
          .u32(palm.until)
          .f64(palm.at.x)
          .f64(palm.at.y)
          .f64(palm.at.z);
      for (const v of rng.getState()) h.u32(v);
    },
  };

  const ticksOf = (seconds: number): number => Math.ceil(seconds * SIM_HZ);

  // ---- memory and estimates ---------------------------------------------------------------

  function chooseApproachSide(): 'left' | 'right' {
    const horizon = params.memorySeconds * SIM_HZ;
    let nr = 0;
    let nl = 0;
    if (horizon > 0)
      for (const s of strikes)
        if (tick - s.tick <= horizon) {
          if (s.side === 'right') nr++;
          else nl++;
        }
    const wr = 1 - Math.min(0.85, 0.2 * nr);
    const wl = 1 - Math.min(0.85, 0.2 * nl);
    const side: 'left' | 'right' = rng.nextFloat() < wr / (wr + wl) ? 'right' : 'left';
    log.approaches.push({ tick, side });
    return side;
  }

  function absorb(e: SimEvent): void {
    if (e.type === 'FlyLanded' && e.surfaceId.startsWith('face:')) visitedFace = true;
    if (e.type === 'FlyAte') {
      lastMeal = tick;
      hungerBase = 0;
    }
  }

  function updateHuman(p: PerceptionSnapshot): void {
    if (p.human) obs = { ...p.human, seenTick: tick };
    else if (obs && tick - obs.seenTick > 3 * SIM_HZ) {
      // Out of sight for a while: the human is probably where it was, but no longer a known danger by posture.
    }
  }

  /** How dangerous the human looks: its posture, the light, and the swings it has made lately. */
  function estimateThreat(p: PerceptionSnapshot): number {
    let t = 0;
    const seenRecently = obs !== null && tick - obs.seenTick <= 3 * SIM_HZ;
    if (obs && seenRecently) {
      switch (obs.posture) {
        case 'standing':
        case 'crouching':
          t = 0.9;
          break;
        case 'sitting':
          t = obs.eyesOpen ? 0.35 : 0.2;
          break;
        case 'lying':
          t = obs.eyesOpen ? 0.2 : 0;
          break;
      }
    } else if (obs) {
      // Not seen for 3 s: keep the last reading but let it fade.
      t = baseThreat * 0.97;
    }
    // The ceiling light is a cue the fly needs no sight of the human for: someone awake switched it on.
    if (p.lights?.ceiling) t = Math.max(t, 0.8);
    baseThreat = t;
    let recent = 0;
    for (const s of strikes) if (tick - s.tick <= 15 * SIM_HZ) recent++;
    t += Math.min(0.3, 0.1 * recent);
    return t > 1 ? 1 : t < 0 ? 0 : t;
  }

  /** Looming hands (MVP-AIF-03): the angular size of a hand growing fast and close means a swing. */
  function detectLooming(p: PerceptionSnapshot, self: FlySelf): void {
    for (const c of p.seen) {
      if (c.part !== 'hand' || !c.hand) continue;
      const d = vDist(c.position, self.position);
      if (d < 1e-3) continue;
      const angular = c.size / d;
      const prev = tracks.get(c.hand);
      const still =
        prev !== undefined &&
        tick - prev.tick === AI_TICK_DIVISOR &&
        vDist(prev.at, c.position) < 0.015;
      tracks.set(c.hand, { angular, distance: d, tick, at: c.position, still });
      if (!prev || tick - prev.tick > 2 * AI_TICK_DIVISOR) continue;
      const rate = (angular - prev.angular) / ((tick - prev.tick) / SIM_HZ);
      // Subtract our own approach so flying toward a still palm is not a swing.
      const closing =
        prev.distance -
        d -
        vDot(self.velocity, vNorm(vSub(c.position, self.position))) * AI_SECONDS;
      if (rate >= LOOMING_RATE && d <= LOOMING_RANGE && closing > 0.03) {
        strikes.push({ tick, side: c.hand });
        if (strikes.length > 64) strikes.shift();
        if (!dodge && tick - lastDodgeAt > 0.3 * SIM_HZ) scheduleDodge(c, self);
      }
    }
  }

  function scheduleDodge(c: VisualContact, self: FlySelf): void {
    const lo = params.reactionMs[0];
    const hi = params.reactionMs[1];
    // The brain acts on its 20 Hz beat: pick uniformly among the beats inside the range.
    const beatMs = AI_SECONDS * 1000;
    const first = Math.ceil(lo / beatMs - 1e-9);
    const last = Math.floor(hi / beatMs + 1e-9);
    const beats = last >= first ? first + rng.nextInt(0, last - first) : first;
    const sampledMs = beats * beatMs;
    const away = vNorm(vAdd(vNorm(vSub(self.position, c.position), UP), v3(0, 0.35, 0)), UP);
    dodge = {
      detectedTick: tick,
      executeAt: tick + beats * AI_TICK_DIVISOR,
      sampledMs,
      hand: c.hand ?? 'right',
      away,
    };
  }

  // ---- flying -----------------------------------------------------------------------------

  /** Body forward as the flight system will have it after turning for half an AI beat. */
  function localThrust(self: FlySelf, dir: V3, magnitude: number): FlyCommand['thrust'] {
    const d = vNorm(dir, self.forward);
    const f = rotateTowards(self.forward, d, 20 * AI_SECONDS * 0.5);
    let right = vCross(f, UP);
    right = vLen(right) < 1e-6 ? v3(1, 0, 0) : vNorm(right);
    return [vDot(d, right) * magnitude, d.y * magnitude, vDot(d, f) * magnitude];
  }

  function cmd(flags: number, thrust: FlyCommand['thrust'], look: V3, boost = 0): FlyCommand {
    return {
      kind: CommandKind.Fly,
      skillSeq,
      flags,
      thrust,
      look: [look.x, look.y, look.z],
      boost,
    };
  }

  function hover(self: FlySelf, flags = 0): FlyCommand {
    return cmd(flags, [0, 0, 0], self.forward);
  }

  type BoxFilter = (box: StaticBox) => boolean;

  /**
   * First obstacle on a flight, with `r` of clearance. A sweep skips a box it already touches, so a
   * fly resting against the mattress would see straight through it; the thin second sweep does not.
   */
  function blockedBy(from: V3, delta: V3, r: number, filter: BoxFilter): SweepHit | null {
    return (
      sweepSphere(k.obstacles(), from, delta, r, filter) ??
      sweepSphere(k.obstacles(), from, delta, 0, filter)
    );
  }

  const ignoreOf = (ids: readonly string[]) => (b: { id: string }) => !ids.includes(b.id);

  /** Direction to fly toward `to`, bent around anything in the way (look-ahead of 0.5 m). */
  function steer(self: FlySelf, to: V3, ignore: readonly string[], avoid = true): V3 {
    const toTarget = vSub(to, self.position);
    const dist = vLen(toTarget);
    const dir = dist > 1e-6 ? vScale(toTarget, 1 / dist) : self.forward;
    if (!avoid || dist < 0.12) return dir;
    const ahead = Math.min(dist, 0.5);
    const filter = ignoreOf(ignore);
    let hit = blockedBy(self.position, vScale(dir, ahead), 0.015, filter);
    if (!hit) return dir;
    let n = hit.normal;
    let slide = vSub(dir, vScale(n, vDot(dir, n)));
    if (vLen(slide) < 0.25) {
      // Head on: go around, up first, otherwise sideways.
      slide = Math.abs(n.y) > 0.9 ? v3(1, 0, 0) : UP;
    }
    let alt = vNorm(vAdd(vNorm(slide), vScale(n, 0.5)), UP);
    hit = blockedBy(self.position, vScale(alt, 0.3), 0.015, filter);
    if (hit) {
      n = hit.normal;
      alt = vNorm(vAdd(UP, vScale(n, 0.5)), UP);
    }
    return alt;
  }

  /** Thrust size for a flight to a point: full far away, easing in, none on arrival. */
  function throttle(dist: number, radius: number): number {
    if (dist <= radius) return 0;
    const t = (dist - radius) / 0.15;
    return t > 1 ? 1 : t < 0.08 ? 0.08 : t;
  }

  // ---- routing around furniture ----------------------------------------------------------

  /** Air nodes the fly routes through when the straight line is blocked: the declared hide entries and the room's walking nodes at three heights. */
  let airNodes: V3[] | null = null;
  let airLinks: number[][] = [];

  const clearLine = (a: V3, b: V3, ignore: readonly string[] = []): boolean =>
    blockedBy(
      a,
      vSub(b, a),
      0.02,
      (box) => !box.id.startsWith('face:') && !ignore.includes(box.id),
    ) === null;

  function buildAirNodes(): void {
    const nodes: V3[] = [];
    for (const h of k.hideSpots) for (const e of h.entry) nodes.push(e);
    for (const n of k.nav.positions) for (const y of [0.1, 0.9, 1.6]) nodes.push(v3(n.x, y, n.z));
    airNodes = nodes;
    airLinks = nodes.map(() => []);
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++)
        if (clearLine(nodes[i] as V3, nodes[j] as V3)) {
          (airLinks[i] as number[]).push(j);
          (airLinks[j] as number[]).push(i);
        }
  }

  /** Next point to fly toward: the target itself when the line is clear, otherwise the first node of the shortest clear route. */
  function route(from: V3, to: V3, ignore: readonly string[]): V3 {
    if (clearLine(from, to, ignore)) return to;
    if (!airNodes) buildAirNodes();
    const nodes = airNodes as V3[];
    const dist = nodes.map(() => Infinity);
    const first = nodes.map(() => -1);
    const done = nodes.map(() => false);
    nodes.forEach((n, i) => {
      if (clearLine(from, n)) {
        dist[i] = vDist(from, n);
        first[i] = i;
      }
    });
    let best = Infinity;
    let bestFirst = -1;
    for (;;) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++)
        if (
          !done[i] &&
          (dist[i] as number) < Infinity &&
          (u < 0 || (dist[i] as number) < (dist[u] as number))
        )
          u = i;
      if (u < 0 || (dist[u] as number) >= best) break;
      done[u] = true;
      if (clearLine(nodes[u] as V3, to, ignore)) {
        const total = (dist[u] as number) + vDist(nodes[u] as V3, to);
        if (total < best) {
          best = total;
          bestFirst = first[u] as number;
        }
      }
      for (const v of airLinks[u] as number[]) {
        const d = (dist[u] as number) + vDist(nodes[u] as V3, nodes[v] as V3);
        if (d < (dist[v] as number)) {
          dist[v] = d;
          first[v] = first[u] as number;
        }
      }
    }
    return bestFirst >= 0 ? (nodes[bestFirst] as V3) : to;
  }

  function flyTo(
    self: FlySelf,
    to: V3,
    radius: number,
    ignore: readonly string[] = [],
    extraFlags = 0,
    avoid = true,
  ): { command: FlyCommand; arrived: boolean } {
    const dist = vDist(self.position, to);
    const arrived = dist <= radius;
    if (arrived) return { command: hover(self, extraFlags), arrived };
    const via = avoid && dist > 0.12 ? route(self.position, to, ignore) : to;
    const dir = steer(self, via, ignore, avoid);
    const level = via === to ? throttle(dist, radius) : 1;
    return {
      command: cmd(extraFlags, localThrust(self, dir, level), dir),
      arrived,
    };
  }

  /** Final approach onto a surface: slow, with the land key held, straight into the face. */
  function descend(self: FlySelf, at: V3): FlyCommand {
    const dir = vNorm(vSub(at, self.position), UP);
    return cmd(FlyFlag.Land, localThrust(self, dir, 0.35), dir);
  }

  /** Lifts off a surface; the next beat holds still so the launch speed cannot carry it into the next surface. */
  function takeOff(self: FlySelf): FlyCommand {
    hoverUntil = tick + 2 * AI_TICK_DIVISOR;
    return hover(self, FlyFlag.TakeOff);
  }

  // ---- behaviours -------------------------------------------------------------------------

  function foodTarget(self: FlySelf): { id: string; position: V3 } | null {
    let best: { id: string; position: V3 } | null = null;
    let bestD = Infinity;
    for (const f of k.food()) {
      const d = vDist(f.position, self.position);
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    return best;
  }

  /** The human is awake and looking toward a point (within about 25 degrees). */
  function humanLooksAt(point: V3): boolean {
    if (!obs || tick - obs.seenTick > 2 * SIM_HZ || !obs.eyesOpen) return false;
    const to = vNorm(vSub(point, obs.head), obs.gaze);
    return vDot(to, obs.gaze) >= 0.9;
  }

  function forage(self: FlySelf): FlyCommand {
    const f = foodTarget(self);
    if (!f) return hover(self);
    const spot = v3(f.position.x, f.position.y + 0.004, f.position.z);
    const onFood = self.mode === 'landed' && vDist(self.position, f.position) < 0.07;
    if (onFood) {
      eatWait += AI_TICK_DIVISOR;
      // Sit until the meal is done (2 s) or it clearly is not coming (the wait ran long).
      if (eatWait > 3.5 * SIM_HZ) {
        eatWait = 0;
        return takeOff(self);
      }
      return hover(self);
    }
    eatWait = 0;
    if (self.mode === 'landed') return takeOff(self);
    const approach = vAdd(spot, v3(0, 0.12, 0));
    if (!committed && vDist(self.position, approach) < 0.06) {
      committed = true;
      commitSince = tick;
    }
    if (committed && tick - commitSince > 2 * SIM_HZ) committed = false;
    if (committed) return descend(self, spot);
    return flyTo(self, approach, 0.05, [], 0).command;
  }

  /** Where the human's head is, from the last sighting or from the map (the sleeper's face). */
  function headPoint(): V3 {
    return obs ? obs.head : k.humanFace;
  }

  function taunt(self: FlySelf, seen: readonly VisualContact[]): FlyCommand {
    if (tick - sideChosenAt > 8 * SIM_HZ) {
      tauntSide = chooseApproachSide();
      sideChosenAt = tick;
    }
    const head = headPoint();
    const right = obs ? obs.right : v3(1, 0, 0);
    const sign = tauntSide === 'right' ? 1 : -1;
    const upright = obs && obs.posture !== 'lying' ? obs : null;
    const ear = vAdd(
      vAdd(head, vScale(right, (HEAD_HALF[0] + 0.045) * sign)),
      upright ? vScale(upright.gaze, params.earOffset ?? 0.112) : v3(0, 0.02, 0),
    );
    if (upright && self.mode !== 'landed') {
      if (tick >= nextPass && vDist(self.position, ear) < 0.45) {
        nextPass = tick + ticksOf(4);
        if (rng.nextFloat() < (params.passChance ?? 0.4)) passUntil = tick + ticksOf(1.5);
      }
      if (tick < passUntil) {
        const front = vAdd(head, vScale(upright.gaze, HEAD_HALF[2] + 0.25));
        return flyTo(self, front, 0.03, [], self.buzzReady ? FlyFlag.Buzz : 0).command;
      }
    }
    const asleep = obs !== null && obs.posture === 'lying' && !obs.eyesOpen;
    if (tauntPhase === 'skin') {
      const top = obs ? obs.faceTop : vAdd(head, v3(0, HEAD_HALF[1], 0));
      if (self.mode === 'landed') {
        palm = null;
        // Stay a moment, then lift off again: a landing on skin is worth +8 and a risk.
        if (faceUntil === 0) faceUntil = tick + ticksOf(0.7 + rng.nextFloat() * 0.6);
        if (tick >= faceUntil) {
          faceUntil = 0;
          tauntPhase = 'ear';
          tauntUntil = tick + ticksOf(6 + rng.nextFloat() * 4);
          return takeOff(self);
        }
        return hover(self);
      }
      if (!asleep || threatNow > 0.25) {
        palm = null;
        tauntPhase = 'ear';
        return hover(self);
      }
      if (palm) {
        // Follow only observed positions. A lost or unreachable hand ends this attempt.
        const sight = seen.find((c) => c.part === 'hand' && c.hand === palm?.side);
        if (sight) {
          palm.at = sight.position;
          palm.seen = tick;
        }
        if (tick < palm.until && tick - palm.seen < ticksOf(0.4))
          return flyTo(self, palm.at, 0, [], FlyFlag.Land).command;
        palm = null;
      }
      const approach = vAdd(top, v3(0, 0.1, 0));
      if (vDist(self.position, approach) > 0.06 && vDist(self.position, top) > 0.14)
        return flyTo(self, approach, 0.04, [], 0).command;
      faceUntil = 0;
      return descend(self, top);
    }
    if (self.mode === 'landed') return takeOff(self);
    const flags = self.buzzReady && vDist(self.position, ear) < 0.5 ? FlyFlag.Buzz : 0;
    const r = flyTo(self, ear, 0.04, [], flags);
    if (r.arrived && asleep && tick >= tauntUntil && threatNow < 0.2) {
      tauntPhase = 'skin';
      // Two successive sightings of a nearby, still hand before risking a landing.
      const hand = seen.find(
        (c) =>
          c.part === 'hand' &&
          c.hand &&
          tracks.get(c.hand)?.still &&
          vDist(c.position, self.position) < 0.5,
      );
      if (visitedFace && hand?.hand) {
        visitedFace = false;
        palm = { side: hand.hand, at: hand.position, seen: tick, until: tick + ticksOf(3) };
      }
    }
    if (tauntUntil === 0) tauntUntil = tick + ticksOf(6 + rng.nextFloat() * 4);
    return r.command;
  }

  function chooseHideSpot(self: FlySelf): string {
    let best = '';
    let bestScore = -Infinity;
    const surfaces = new Set(k.obstacles().map((b) => b.id));
    const head = headPoint();
    for (const s of k.hideSpots) {
      if (!surfaces.has(s.surface)) continue;
      const far = Math.min(1, vDist(s.position, head) / 3);
      const travel = Math.min(1, vDist(s.position, self.position) / 4);
      const score = (1 - s.light) * 1.0 + 0.4 * far - 0.3 * travel + rng.nextFloat() * 0.05;
      if (score > bestScore) {
        bestScore = score;
        best = s.id;
      }
    }
    return best;
  }

  function hide(self: FlySelf): FlyCommand {
    const spot = k.hideSpots.find((s) => s.id === hideSpot);
    if (!spot || !k.obstacles().some((b) => b.id === spot.surface)) {
      hideSpot = chooseHideSpot(self);
      hideStep = 0;
      hideArrived = false;
      if (hideSpot) log.hides.push({ startTick: tick, spot: hideSpot, arrivedTick: -1 });
      return hover(self);
    }
    const last = log.hides[log.hides.length - 1];
    if (hideArrived) {
      // Settled: stay while the danger lasts.
      if (self.mode !== 'landed') {
        hideArrived = false;
        hideStep = Math.max(0, spot.entry.length - 1);
        return hover(self);
      }
      return hover(self);
    }
    if (self.mode === 'landed' && vDist(self.position, spot.position) < 0.05) {
      hideArrived = true;
      hideSince = tick;
      if (last && last.spot === spot.id && last.arrivedTick < 0) last.arrivedTick = tick;
      return hover(self);
    }
    if (self.mode === 'landed') return takeOff(self);
    // Through the declared entry points in order, then the last approach onto the face.
    if (hideStep < spot.entry.length) {
      const wp = spot.entry[hideStep] as V3;
      const r = flyTo(self, wp, 0.05, [], 0, hideStep === 0 ? true : false);
      if (r.arrived) hideStep++;
      return r.command;
    }
    return descend(self, spot.position);
  }

  function rest(self: FlySelf): FlyCommand {
    if (self.mode === 'landed') return hover(self);
    if (!restTarget) {
      const hit = sweepSphere(k.obstacles(), self.position, v3(0, -3, 0), 0.01);
      restTarget = hit ? v3(self.position.x, self.position.y - 3 * hit.t, self.position.z) : null;
    }
    if (!restTarget) return hover(self);
    const above = vAdd(restTarget, v3(0, 0.1, 0));
    if (vDist(self.position, above) > 0.06 && self.position.y > restTarget.y + 0.12)
      return flyTo(self, above, 0.05, [], 0).command;
    return descend(self, restTarget);
  }

  // ---- thinking ---------------------------------------------------------------------------

  function scores(self: FlySelf): Record<FlyBehaviour, number> {
    const hunger = Math.min(1, hungerBase + (tick - lastMeal) / (90 * SIM_HZ));
    const stamina = self.stamina;
    needsNow = clampNeeds({ hunger, safety: 1 - threatNow, stamina });
    const food = foodTarget(self);
    const watched = food ? humanLooksAt(food.position) : false;
    return {
      forage: food && self.eatReady ? hunger * 1.2 * (1 - threatNow) * (watched ? 0.15 : 1) : 0,
      taunt: stamina > 0.2 ? (tick < sortieUntil ? 1.2 : 0.5 * (1 - 0.6 * threatNow)) : 0,
      dodge: 0,
      hide: threatNow >= 0.75 ? 0.6 + 0.4 * threatNow : threatNow * 0.2,
      rest: stamina < 0.35 && threatNow < 0.5 ? (1 - stamina) * 0.9 : 0.05,
    };
  }

  function enter(b: FlyBehaviour): void {
    if (b === behaviour) return;
    behaviour = b;
    behaviourSince = tick;
    log.behaviours.push({ tick, behaviour: b });
    committed = false;
    eatWait = 0;
    hideSpot = '';
    hideArrived = false;
    restTarget = null;
    palm = null;
    tauntPhase = 'ear';
    tauntUntil = 0;
  }

  function think(p: PerceptionSnapshot): Command {
    const self = p.self;
    if (!self || self.role !== 'fly') return NONE_COMMAND;
    tick = p.tick;
    for (const e of p.events ?? []) absorb(e);
    updateHuman(p);
    detectLooming(p, self);
    threatNow = estimateThreat(p);

    // Out of control: stunned, held or dead. Nothing to command.
    if (self.mode === 'stunned' || self.mode === 'caught' || self.mode === 'dead')
      return hover(self);

    // Dodge: act on the beat the drawn delay ends.
    if (dodge && tick >= dodge.executeAt) {
      const d = dodge;
      dodge = null;
      lastDodgeAt = tick;
      dodgeAway = d.away;
      dodgeUntil = tick + ticksOf(0.6);
      // Spend the same press as a player only after the ordinary looming reaction delay.
      if (self.skillReady) skillSeq = (skillSeq + 1) & 0x7fff;
      log.dodges.push({
        detectedTick: d.detectedTick,
        executedTick: tick,
        sampledMs: d.sampledMs,
        actualMs: ((tick - d.detectedTick) / SIM_HZ) * 1000,
        hand: d.hand,
      });
      if (self.mode === 'landed') {
        return cmd(FlyFlag.TakeOff | FlyFlag.Boost, [0, 0, 0], d.away, 1);
      }
    }
    if (tick < dodgeUntil) {
      const away = steer(self, vAdd(self.position, vScale(dodgeAway, 1)), []);
      return cmd(
        self.stamina > 0.05 ? FlyFlag.Boost : 0,
        localThrust(self, away, 1),
        away,
        self.stamina > 0.05 ? 1 : 0,
      );
    }
    if (self.mode === 'takeoff') return hover(self);
    if (tick < hoverUntil && self.mode !== 'landed') return hover(self);

    const s = scores(self);
    const wanted = pickBehaviour(s);
    // Keep a plan for a moment, except when the danger is real.
    const settled = tick - behaviourSince >= ticksOf(1.5);
    const midMeal = behaviour === 'forage' && self.mode === 'landed' && eatWait > 0;
    const emergency = threatNow >= 0.75 && behaviour !== 'hide';
    if (
      wanted !== behaviour &&
      !midMeal &&
      (settled || emergency) &&
      s[wanted] > s[behaviour] + 0.05
    )
      enter(wanted);
    // A standing human or a ceiling light can persist for the whole match.
    // After a sheltered rest, risk a short trip out, still reacting to looming hands.
    if (
      behaviour === 'hide' &&
      hideArrived &&
      tick - hideSince > ticksOf(params.shelterSeconds ?? 4)
    ) {
      sortieUntil = tick + ticksOf(10);
      enter('taunt');
    }
    // Hiding ends when the danger has been gone for a while.
    let recentSwings = 0;
    for (const sw of strikes) if (tick - sw.tick <= 30 * SIM_HZ) recentSwings++;
    if (
      behaviour === 'hide' &&
      hideArrived &&
      threatNow < 0.4 &&
      tick - hideSince > ticksOf(3 + recentSwings)
    )
      enter(wanted === 'hide' ? 'taunt' : wanted);

    switch (behaviour) {
      case 'forage':
        return forage(self);
      case 'taunt':
        return taunt(self, p.seen);
      case 'hide':
        return hide(self);
      case 'rest':
        return rest(self);
      default:
        return hover(self);
    }
  }

  return brain;
}
