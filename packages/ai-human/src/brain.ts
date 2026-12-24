import {
  AI_TICK_DIVISOR,
  CommandKind,
  HumanFlag,
  NONE_COMMAND,
  SIM_HZ,
  SeededRng,
  datan2,
  dcos,
  dsin,
  sweepSphere,
  v3,
  vAdd,
  vDist,
  vLen,
  vScale,
  vSub,
  type Command,
  type HumanCommand,
  type SimEvent,
  type StateHasher,
  type StaticBox,
  type V3,
} from '@hvf/core';
import {
  HAND_REACH,
  HEAD_HALF,
  SWITCH_REACH,
  type HumanSelf,
  type MapKnowledge,
  type PerceptionSnapshot,
} from '@hvf/perception';
import {
  EMOTION_PARAMS,
  annoyanceToLevel,
  levelIndex,
  type EmotionLevel,
  type EmotionParams,
} from './emotion.ts';
import { findPath, nearestNode } from './nav.ts';

/**
 * Human AI brain (MVP-AIH-02, 04, 06). It reads one PerceptionSnapshot per AI tick (20 Hz) and its
 * own annoyance, and answers with one Command. It never sees the fly's true state: what it
 * remembers (last sighting, favourite landing spots) it saw, heard or felt.
 */

/**
 * High-level states, in the order of the MVP-AIH-02 table. The brain only moves forward along
 * this chain (asleep to drowsy to light to sitting up to chasing), or to giving-up from anywhere.
 */
export const HUMAN_AI_STATES = [
  'asleep',
  'drowsy',
  'switching-light-on',
  'sitting-up',
  'chasing',
  'giving-up',
] as const;
export type HumanAiState = (typeof HUMAN_AI_STATES)[number];

/** True when going from `from` to `to` is a move the table allows. */
export function transitionAllowed(from: HumanAiState, to: HumanAiState): boolean {
  if (from === to) return true;
  if (to === 'giving-up') return from !== 'giving-up';
  const a = HUMAN_AI_STATES.indexOf(from);
  const b = HUMAN_AI_STATES.indexOf(to);
  return from !== 'giving-up' && b === a + 1;
}

/** Annoyance at which each state starts (MVP-AIH-02). */
export const STATE_ANNOYANCE: Readonly<
  Record<'drowsy' | 'switching-light-on' | 'chasing', number>
> = { drowsy: 20, 'switching-light-on': 40, chasing: 60 };

/** Difficulty numbers the brain needs (MVP-MATCH-04); the sim translates its Difficulty into this. */
export interface HumanAiParams {
  /** Median reaction time, milliseconds, and the floor it never goes below (Gate 1). */
  readonly reactionMs: number;
  readonly reactionFloorMs: number;
  /** Aim noise, metres. */
  readonly aimNoiseM: number;
  /** Aim noise factor while the rage clock runs (MVP-MATCH-05). */
  readonly rageAimNoise: number;
}

export const DEFAULT_HUMAN_AI_PARAMS: HumanAiParams = {
  reactionMs: 300,
  reactionFloorMs: 250,
  aimNoiseM: 0.03,
  rageAimNoise: 1.5,
};

export interface HumanBrainOptions {
  readonly knowledge: MapKnowledge;
  readonly params?: HumanAiParams;
  readonly seed: number;
}

/** Room a swinging hand needs beside the own head, metres. */
const HAND_GIRTH = 0.09;
/** Hand and eye trail a moving fly by this long: the aim error grows by speed times this, seconds. */
const TRACKING_LAG_SECONDS = 0.04;
/** Part of the pause between two strikes left in Rage, which also halves the wind-up (MVP-MATCH-05). */
const RAGE_PAUSE = 0.5;
/** A fly lower than this above the standing point is worth crouching for, metres. */
const STOOP_HEIGHT = 0.45;
/** How long the AI remembers a sighting, ticks (MVP-AIH-04: 20 s). */
export const MEMORY_TICKS = 20 * SIM_HZ;
const HEAT_CELL = 0.3;

export interface HeatCell {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Times the AI saw the fly rest here. */
  readonly count: number;
  readonly lastTick: number;
}

export interface SpotVisit {
  readonly tick: number;
  readonly spot: string;
  /** What led the AI there: a sighting, a sound, a touch or a favourite landing place. */
  readonly evidence: 'seen' | 'heard' | 'heat' | 'touch';
}

export interface StrikeLog {
  readonly tick: number;
  readonly hand: 'left' | 'right';
  readonly kind: 'strike' | 'grab' | 'clap' | 'squeeze' | 'throw';
  readonly power: number;
  /** Aim noise radius used, metres. */
  readonly noise: number;
  readonly level: EmotionLevel;
  readonly reactionMs: number;
}

export interface BrainLog {
  readonly transitions: { tick: number; from: HumanAiState; to: HumanAiState }[];
  readonly visits: SpotVisit[];
  readonly strikes: StrikeLog[];
}

/** A brain decides from perception alone. */
export interface HumanBrain {
  think(perception: PerceptionSnapshot, annoyance: number): Command;
  readonly state: HumanAiState;
  /** Eyes open (from the light-switching state on); asleep and drowsy see nothing. */
  readonly eyesOpen: boolean;
  /** The last visible-or-remembered fly position, or null. */
  readonly lastSeen: { readonly position: V3; readonly tick: number } | null;
  /** Heat map of the places the AI has actually seen the fly resting. */
  heat(): readonly HeatCell[];
  /** The place the brain is heading for or looking at, or null. */
  readonly goal: V3 | null;
  /** Gives up now (the match rules call it when the human forfeits, MVP-MATCH-02). */
  forfeit(): void;
  readonly log: BrainLog;
  /** Adds the brain state (state, counters, own random generator) to the world hash. */
  hashState(h: StateHasher): void;
}

interface Target {
  readonly position: V3;
  readonly velocity: V3;
  readonly visible: boolean;
}

interface Engagement {
  readonly hand: 'left' | 'right';
  readonly kind: 'strike' | 'grab' | 'clap';
  readonly fireAt: number;
  readonly reactionMs: number;
  /** Ticks the target has been missing during the wait. */
  lost: number;
}

const NOW_FLAGS = (v: boolean, flag: number): number => (v ? flag : 0);

/** One reaction time, ms: the median spread by -20..+20 percent, never below the floor (Gate 1). */
export function sampleReactionMs(rng: SeededRng, medianMs: number, floorMs: number): number {
  return Math.max(floorMs, medianMs * (0.8 + 0.4 * rng.nextFloat()));
}

export function createHumanBrain(opts: HumanBrainOptions): HumanBrain {
  const k = opts.knowledge;
  const base = opts.params ?? DEFAULT_HUMAN_AI_PARAMS;
  const rng = new SeededRng((opts.seed ^ 0x48756d) >>> 0);
  // Independent of the combat random stream. The same sleeper always turns at the same ticks.
  const turnInterval = new SeededRng(opts.seed ^ 0x736c6565).nextInt(25, 45) * SIM_HZ;
  const log: BrainLog = { transitions: [], visits: [], strikes: [] };

  let state: HumanAiState = 'asleep';
  let stateSince = 0;
  let tick = 0;
  let seqLeft = 0;
  let seqRight = 0;
  let clapSeq = 0;
  let lastSeen: { position: V3; velocity: V3; tick: number } | null = null;
  const heat = new Map<
    string,
    { x: number; y: number; z: number; count: number; lastTick: number }
  >();
  let heard: { position: V3; tick: number } | null = null;
  let touch: { position: V3; tick: number } | null = null;
  let engagement: Engagement | null = null;
  let coolUntil = 0;
  let holdSince = -1;
  let standUntil = 0;
  let interactUntil = 0;
  let waveUntil = 0;
  let waveCoolUntil = 0;
  let grabHand: 'left' | 'right' | null = null;
  let grabUntil = 0;
  let forfeited = false;
  let goal: V3 | null = null;
  let path: number[] = [];
  let pathGoalNode = -1;
  let pathIdx = 0;
  let patrolNext = -1;
  let dwellUntil = 0;
  const checkedUntil = new Map<string, number>();
  let checking: { spot: string; until: number } | null = null;
  let lastPos: V3 | null = null;
  let stuckTicks = 0;
  let unreachableTicks = 0;
  let sweep = 0;
  let lightTries = 0;
  let patrolPrev = -1;
  let sitPulse = 0;
  let ignoreUntil = 0;

  const brain: HumanBrain = {
    get state() {
      return state;
    },
    get eyesOpen() {
      return state !== 'asleep' && state !== 'drowsy' && state !== 'giving-up';
    },
    get lastSeen() {
      return lastSeen ? { position: lastSeen.position, tick: lastSeen.tick } : null;
    },
    get goal() {
      return goal;
    },
    log,
    heat() {
      return [...heat.values()];
    },
    forfeit() {
      forfeited = true;
      go('giving-up');
    },
    hashState(h) {
      h.u32(HUMAN_AI_STATES.indexOf(state)).u32(tick).u32(seqLeft).u32(seqRight).u32(clapSeq);
      for (const v of rng.getState()) h.u32(v);
      h.u32(engagement ? engagement.fireAt : 0).u32(heat.size);
    },
    think,
  };

  function go(to: HumanAiState): void {
    if (to === state) return;
    log.transitions.push({ tick, from: state, to });
    lightTries = 0;
    state = to;
    stateSince = tick;
    engagement = null;
    path = [];
    pathGoalNode = -1;
    goal = null;
    checking = null;
  }

  const cell = (p: V3): string =>
    `${Math.floor(p.x / HEAT_CELL)},${Math.floor(p.y / HEAT_CELL)},${Math.floor(p.z / HEAT_CELL)}`;

  /** Memory of what the senses gave this tick. */
  function remember(p: PerceptionSnapshot): void {
    let best: PerceptionSnapshot['seen'][number] | null = null;
    for (const c of p.seen)
      if (c.part === 'fly' && (!best || c.confidence > best.confidence)) best = c;
    if (best) {
      let vel = v3(0, 0, 0);
      let measured = false;
      if (lastSeen && tick - lastSeen.tick <= 3 * AI_TICK_DIVISOR) {
        measured = true;
        const dt = (tick - lastSeen.tick) / SIM_HZ;
        vel = vScale(vSub(best.position, lastSeen.position), 1 / dt);
        // Perception noise makes a raw difference jumpy: blend with the old estimate.
        vel = vAdd(vScale(vel, 0.5), vScale(lastSeen.velocity, 0.5));
        const sp = vLen(vel);
        if (sp > 3) vel = vScale(vel, 3 / sp);
      }
      lastSeen = { position: best.position, velocity: vel, tick };
      // The heat map only holds what was seen, and only a fly at rest counts as a favourite spot.
      // A single sighting says nothing about speed, so it does not count either.
      if (measured && vLen(vel) < 0.15) {
        const key = cell(best.position);
        const h = heat.get(key);
        if (h) {
          h.count += 1;
          h.lastTick = tick;
        } else
          heat.set(key, {
            x: best.position.x,
            y: best.position.y,
            z: best.position.z,
            count: 1,
            lastTick: tick,
          });
      }
    }
    const loud = p.heard.reduce<PerceptionSnapshot['heard'][number] | null>(
      (a, c) => (!a || c.loudness > a.loudness ? c : a),
      null,
    );
    const self = p.self as HumanSelf;
    if (loud) {
      const d = loud.distance < 0.5 ? 0.5 : loud.distance > 3 ? 3 : loud.distance;
      heard = { position: vAdd(self.head, vScale(loud.direction, d)), tick };
    }
    const t = p.touched[0];
    if (t) touch = { position: t.position, tick };
  }

  /** The fly as far as the AI can tell: what it sees now, or where it was a moment ago. */
  function currentTarget(): Target | null {
    if (!lastSeen) return null;
    const age = tick - lastSeen.tick;
    if (age === 0)
      return { position: lastSeen.position, velocity: lastSeen.velocity, visible: true };
    if (age <= SIM_HZ) {
      const dt = Math.min(age / SIM_HZ, 0.3);
      return {
        position: vAdd(lastSeen.position, vScale(lastSeen.velocity, dt)),
        velocity: lastSeen.velocity,
        visible: false,
      };
    }
    return null;
  }

  function shoulderFor(self: HumanSelf, point: V3): { hand: 'left' | 'right'; dist: number } {
    const l = vDist(self.leftShoulder, point);
    const r = vDist(self.rightShoulder, point);
    return l < r ? { hand: 'left', dist: l } : { hand: 'right', dist: r };
  }

  /** Hands rest low and ahead of the shoulders. */
  function rest(self: HumanSelf, side: 'left' | 'right'): V3 {
    const sh = side === 'left' ? self.leftShoulder : self.rightShoulder;
    if (self.posture === 'lying') return vAdd(sh, v3(0, -0.05, 0.35));
    const c = dcos(self.yaw);
    const s = dsin(self.yaw);
    // Forward at yaw: (sin, 0, -cos).
    return vAdd(sh, v3(s * 0.35, -0.3, -c * 0.35));
  }

  function noisePoint(radius: number): V3 {
    return v3(
      (rng.nextFloat() * 2 - 1) * radius,
      (rng.nextFloat() * 2 - 1) * radius,
      (rng.nextFloat() * 2 - 1) * radius,
    );
  }

  function reactionTicks(level: EmotionParams): { ticks: number; ms: number } {
    const ms = sampleReactionMs(rng, base.reactionMs * level.reactionFactor, base.reactionFloorMs);
    const raw = Math.ceil((ms / 1000) * SIM_HZ);
    // The AI acts on its own 20 Hz beat.
    return { ticks: Math.ceil(raw / AI_TICK_DIVISOR) * AI_TICK_DIVISOR, ms };
  }

  // ---- navigation ------------------------------------------------------------------------

  const notFace = (b: StaticBox): boolean => !b.id.startsWith('face:');

  /** The body is two spheres (feet height and chest); a straight walk is clear if both sweeps are. */
  function clearWalk(from: V3, to: V3): boolean {
    const d = vSub(to, from);
    for (const h of [0, 0.75]) {
      const o = v3(from.x, from.y + h, from.z);
      if (sweepSphere(k.obstacles(), o, v3(d.x, 0, d.z), 0.21, notFace)) return false;
    }
    return true;
  }

  interface Walk {
    move: [number, number];
    yaw: number;
    arrived: boolean;
  }

  /** One step of walking toward a floor point, through the declared nav nodes when not in a straight clear line. */
  function walkTo(self: HumanSelf, to: V3, stopAt: number): Walk {
    const pos = self.position;
    const flat = (a: V3, b: V3): number =>
      Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z));
    if (flat(pos, to) <= stopAt) return { move: [0, 0], yaw: self.yaw, arrived: true };
    let next = to;
    if (!clearWalk(pos, to)) {
      const goalNode = nearestNode(k.nav, to);
      if (goalNode !== pathGoalNode || path.length === 0) {
        const from = nearestNode(k.nav, pos);
        path = findPath(k.nav, from, goalNode) ?? [];
        pathGoalNode = goalNode;
        pathIdx = 0;
      }
      while (pathIdx < path.length - 1) {
        const n = k.nav.positions[path[pathIdx] as number] as V3;
        if (flat(pos, n) < 0.3) pathIdx++;
        else break;
      }
      const n = k.nav.positions[path[pathIdx] as number];
      if (n) next = n;
    } else {
      path = [];
      pathGoalNode = -1;
    }
    // Stuck: no progress for 1.5 s means the next node is skipped or the goal given up.
    if (lastPos && flat(lastPos, pos) < 0.003) stuckTicks += AI_TICK_DIVISOR;
    else stuckTicks = 0;
    lastPos = pos;
    if (stuckTicks > 1.5 * SIM_HZ) {
      stuckTicks = 0;
      if (pathIdx < path.length - 1) pathIdx++;
      else return { move: [0, 0], yaw: self.yaw, arrived: true };
    }
    const dx = next.x - pos.x;
    const dz = next.z - pos.z;
    const yaw = datan2(dx, -dz);
    const dist = flat(pos, next);
    const speed = Math.min(1, Math.max(0.25, dist / 0.4));
    return { move: [0, speed], yaw, arrived: false };
  }

  // ---- command assembly ------------------------------------------------------------------

  let aimLeft: V3 = v3(0, 0, 0);
  let aimRight: V3 = v3(0, 0, 0);
  let powerLeft = 0;
  let powerRight = 0;
  let flags = 0;
  let move: [number, number] = [0, 0];
  let yawOut = 0;
  /** What the eyes follow up and down; null looks straight ahead. */
  let watch: V3 | null = null;
  let stooping = false;

  function build(self: HumanSelf): Command {
    const rel = (p: V3): [number, number, number] => [
      p.x - self.position.x,
      p.y - self.position.y,
      p.z - self.position.z,
    ];
    const cmd: HumanCommand = {
      kind: CommandKind.Human,
      flags,
      leftTarget: rel(aimLeft),
      rightTarget: rel(aimRight),
      leftPower: powerLeft,
      rightPower: powerRight,
      leftStrikeSeq: seqLeft,
      rightStrikeSeq: seqRight,
      clapSeq,
      move,
      yaw: yawOut,
      ...(watch ? { pitch: pitchTo(self.eye, watch) } : {}),
    };
    return cmd;
  }

  function yawTo(self: HumanSelf, at: V3): number {
    return datan2(at.x - self.position.x, -(at.z - self.position.z));
  }

  function pitchTo(eye: V3, at: V3): number {
    const dx = at.x - eye.x;
    const dz = at.z - eye.z;
    return datan2(at.y - eye.y, Math.sqrt(dx * dx + dz * dz));
  }

  function fire(
    self: HumanSelf,
    eng: Engagement,
    aim: V3,
    level: EmotionLevel,
    params: EmotionParams,
    noiseR: number,
  ): void {
    const to = vAdd(aim, noisePoint(noiseR));
    if (eng.hand === 'left') aimLeft = to;
    else aimRight = to;
    if (eng.kind === 'clap') {
      aimLeft = aimRight = to;
      powerLeft = powerRight = params.power;
      clapSeq = (clapSeq + 1) & 0x7fff;
      flags |= HumanFlag.Clap;
    } else if (eng.kind === 'strike') {
      if (eng.hand === 'left') {
        seqLeft = (seqLeft + 1) & 0x7fff;
        powerLeft = params.power;
      } else {
        seqRight = (seqRight + 1) & 0x7fff;
        powerRight = params.power;
      }
    } else {
      grabHand = eng.hand;
      grabUntil = tick + 2 * AI_TICK_DIVISOR;
    }
    log.strikes.push({
      tick,
      hand: eng.hand,
      kind: eng.kind,
      power: params.power,
      noise: noiseR,
      level,
      reactionMs: eng.reactionMs,
    });
    void self;
  }

  // ---- thinking --------------------------------------------------------------------------

  function noiseRadius(self: HumanSelf, params: EmotionParams, eyesClosed: boolean): number {
    let r = base.aimNoiseM * params.accuracyFactor;
    if (self.rage) r *= base.rageAimNoise;
    if (eyesClosed) r *= 2;
    return r;
  }

  /**
   * Strike or grab at a target within reach: wait the reaction time, then fire once with noise.
   * Grab on soft surfaces, clap in open air, swat on hard surfaces and near the ears.
   */
  function combat(
    self: HumanSelf,
    target: Target | null,
    level: EmotionLevel,
    params: EmotionParams,
    eyesClosed: boolean,
  ): boolean {
    // Holding a fly: squeeze when annoyed or worse, throw when milder (MVP-HAND-04).
    if (self.left.holding || self.right.holding) {
      if (holdSince < 0) holdSince = tick;
      aimLeft = aimRight = vAdd(self.position, v3(0, 0.9, -0.4));
      if (tick - holdSince >= 0.4 * SIM_HZ) {
        holdSince = -1;
        if (levelIndex(level) >= 2) {
          seqLeft = (seqLeft + 1) & 0x7fff;
          log.strikes.push({
            tick,
            hand: 'left',
            kind: 'squeeze',
            power: 0,
            noise: 0,
            level,
            reactionMs: 0,
          });
        } else {
          seqRight = (seqRight + 1) & 0x7fff;
          log.strikes.push({
            tick,
            hand: 'right',
            kind: 'throw',
            power: 0,
            noise: 0,
            level,
            reactionMs: 0,
          });
        }
      }
      return true;
    }
    holdSince = -1;
    if (tick < coolUntil) return false;
    if (!target || (self.moving && self.posture !== 'standing')) {
      engagement = null;
      return false;
    }
    const pick = shoulderFor(self, target.position);
    const inReach = pick.dist <= HAND_REACH - 0.05;
    if (!inReach) {
      engagement = null;
      return false;
    }
    const speed = vLen(target.velocity);
    // Lead a moving fly by the time the swing takes.
    const lead = vScale(target.velocity, 0.05);
    const aim = vAdd(target.position, vLen(lead) > 0.15 ? vScale(lead, 0.15 / vLen(lead)) : lead);
    // The head is wider than the shoulders: a swing through it would only slap the own face.
    const onFace = touch !== null && tick - touch.tick < 0.5 * SIM_HZ;
    const reaching = onFace
      ? pick.hand
      : [pick.hand, pick.hand === 'left' ? ('right' as const) : ('left' as const)].find(
          (side) => !headInWay(self, self[side].palm, aim),
        );
    if (!engagement) {
      if (!target.visible) return false;
      // The shorter Rage wind-up makes a passing fly worth intercepting. Use the
      // active clock even if annoyance has already fallen below the Rage threshold.
      if (speed > (self.rage ? 2 : 0.6)) return false;
      const surface = k.hardnessAt(target.position);
      const clap =
        !eyesClosed &&
        !surface &&
        vDist(self.head, target.position) > HEAD_HALF[1] + 0.1 &&
        Math.max(
          vDist(self.leftShoulder, target.position),
          vDist(self.rightShoulder, target.position),
        ) <
          HAND_REACH - 0.06;
      const r = reactionTicks(params);
      engagement = {
        hand: reaching ?? pick.hand,
        kind: clap ? 'clap' : surface === 'soft' ? 'grab' : 'strike',
        fireAt: tick + r.ticks,
        reactionMs: r.ms,
        lost: 0,
      };
    }
    const e = engagement;
    // Wait with the hands apart. Moving straight to the fly before a clap would warn it.
    if (e.kind === 'clap') aimRest(self);
    else if (e.hand === 'left') aimLeft = aim;
    else aimRight = aim;
    flags |= NOW_FLAGS(e.hand === 'left' && e.kind === 'strike', HumanFlag.StrikeLeft);
    flags |= NOW_FLAGS(e.hand === 'right' && e.kind === 'strike', HumanFlag.StrikeRight);
    if (!target.visible) e.lost += AI_TICK_DIVISOR;
    else e.lost = 0;
    if (e.lost > 0.5 * SIM_HZ) {
      engagement = null;
      return true;
    }
    const used = e.kind === 'clap' ? (['left', 'right'] as const) : ([e.hand] as const);
    const noiseR = noiseRadius(self, params, eyesClosed);
    // The less steady the hand, the wider it has to pass the own head.
    const blocked = used.some((side) => headInWay(self, self[side].palm, aim, noiseR));
    if (tick >= e.fireAt && (onFace || !blocked)) {
      fire(self, e, aim, level, params, noiseR + speed * TRACKING_LAG_SECONDS);
      engagement = null;
      const pause = (0.5 + params.patienceSeconds * 0.1) * (self.rage ? RAGE_PAUSE : 1);
      coolUntil = tick + Math.ceil(pause * SIM_HZ);
    }
    return true;
  }

  /** The own head lies between a hand and the point it would strike. */
  function headInWay(self: HumanSelf, palm: V3, aim: V3, noiseR = 0): boolean {
    const { x, y, z } = self.head;
    const [hx, hy, hz] = HEAD_HALF;
    const head: StaticBox = {
      id: 'own-head',
      min: [x - hx, y - hy, z - hz],
      max: [x + hx, y + hy, z + hz],
      hardness: 'hard',
      landable: true,
    };
    return sweepSphere([head], palm, vSub(aim, palm), HAND_GIRTH + noiseR) !== null;
  }

  function lookAt(self: HumanSelf, point: V3): void {
    aimLeft = point;
    aimRight = point;
    void self;
  }

  function aimRest(self: HumanSelf): void {
    aimLeft = rest(self, 'left');
    aimRight = rest(self, 'right');
  }

  /** The point the AI would search next, with the evidence for it. */
  function searchGoal(self: HumanSelf): {
    point: V3;
    why: 'seen' | 'heard' | 'heat' | 'touch' | 'patrol';
  } {
    if (lastSeen && tick - lastSeen.tick <= MEMORY_TICKS)
      return { point: lastSeen.position, why: 'seen' };
    if (touch && tick - touch.tick <= 3 * SIM_HZ) return { point: touch.position, why: 'touch' };
    if (heard && tick - heard.tick <= 4 * SIM_HZ) return { point: heard.position, why: 'heard' };
    let hot: { x: number; y: number; z: number; w: number } | null = null;
    for (const h of heat.values()) {
      const age = tick - h.lastTick;
      if (age > MEMORY_TICKS) continue;
      const w = h.count * (1 - age / MEMORY_TICKS);
      if (w >= 1.5 && (!hot || w > hot.w)) hot = { x: h.x, y: h.y, z: h.z, w };
    }
    if (hot) return { point: v3(hot.x, hot.y, hot.z), why: 'heat' };
    // Nothing to go on: walk the room's route, node after node.
    if (patrolNext < 0) patrolNext = nearestNode(k.nav, self.position);
    const n = k.nav.positions[patrolNext] ?? self.position;
    return { point: n, why: 'patrol' };
  }

  function chase(
    self: HumanSelf,
    level: EmotionLevel,
    params: EmotionParams,
    target: Target | null,
  ): void {
    // 1. Put the ceiling light on first (the door switch): the room is easier to search lit.
    const flat = (a: V3, b: V3): number =>
      Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z));
    if (target) {
      const pick = shoulderFor(self, target.position);
      if (pick.dist > HAND_REACH - 0.15) {
        // Walk up to the fly, stopping short of it.
        const dx = self.position.x - target.position.x;
        const dz = self.position.z - target.position.z;
        const l = Math.sqrt(dx * dx + dz * dz) || 1;
        const stand = v3(
          target.position.x + (dx / l) * 0.5,
          self.position.y,
          target.position.z + (dz / l) * 0.5,
        );
        const w = walkTo(self, stand, 0.1);
        move = w.move;
        yawOut = w.yaw;
        // Standing over a fly on the floor: go down to it.
        if (w.arrived && target.position.y < self.position.y + STOOP_HEIGHT) stooping = true;
        // Standing right under a fly it cannot reach (the ceiling): give up on it after the patience of this mood.
        unreachableTicks += w.arrived ? AI_TICK_DIVISOR : 0;
        if (unreachableTicks > params.patienceSeconds * SIM_HZ) {
          unreachableTicks = 0;
          ignoreUntil = tick + 8 * SIM_HZ;
        }
        goal = target.position;
        lookAt(self, target.position);
        void params;
        void level;
        return;
      }
      unreachableTicks = 0;
      yawOut = yawTo(self, target.position);
      lookAt(self, target.position);
      return;
    }
    // 2. Lost it: search where the evidence points, the last sighting first.
    const g = searchGoal(self);
    goal = g.point;
    // Check a hiding place only when something leads there.
    const spot = k.hideSpots.find(
      (s) =>
        (g.why === 'seen' || g.why === 'heard' || g.why === 'touch' || g.why === 'heat') &&
        vDist(s.position, g.point) <= 0.9 &&
        (checkedUntil.get(s.id) ?? 0) < tick &&
        k.obstacles().some((b) => b.id === s.surface),
    );
    if (checking && tick >= checking.until) {
      checkedUntil.set(checking.spot, tick + MEMORY_TICKS);
      checking = null;
    }
    if (spot && g.why !== 'patrol') {
      const floorPoint = v3(spot.position.x, self.position.y, spot.position.z);
      const w = walkTo(self, floorPoint, 0.55);
      move = w.move;
      yawOut = w.yaw;
      lookAt(self, spot.position);
      if (w.arrived && !checking) {
        checking = { spot: spot.id, until: tick + 1.5 * SIM_HZ };
        log.visits.push({ tick, spot: spot.id, evidence: g.why });
      }
      return;
    }
    const stop = g.why === 'patrol' ? 0.3 : 0.5;
    const w = walkTo(self, v3(g.point.x, self.position.y, g.point.z), stop);
    move = w.move;
    yawOut = w.yaw;
    if (w.arrived) {
      // Look around for the patience of this mood, then go on to the next node or let the memory go.
      if (dwellUntil === 0) dwellUntil = tick + Math.ceil(params.patienceSeconds * SIM_HZ);
      sweep += 0.3;
      yawOut = self.yaw + (dsin(sweep) > 0 ? 0.6 : -0.6);
      move = [0, 0];
      if (tick >= dwellUntil) {
        dwellUntil = 0;
        if (g.why === 'patrol') {
          const here = nearestNode(k.nav, self.position);
          const nbr = (k.nav.neighbours[here] ?? []).filter((n) => n !== patrolPrev);
          patrolPrev = here;
          patrolNext =
            (nbr.length > 0
              ? nbr[rng.nextInt(0, nbr.length - 1)]
              : (k.nav.neighbours[here] ?? [0])[0]) ?? 0;
        } else if (g.why === 'seen' && lastSeen) {
          // Looked there and found nothing: forget the sighting.
          lastSeen = { ...lastSeen, tick: tick - MEMORY_TICKS - 1 };
        } else if (g.why === 'heard') heard = null;
        else if (g.why === 'touch') touch = null;
        else if (g.why === 'heat')
          for (const h of heat.values())
            if (flat(self.position, v3(h.x, h.y, h.z)) < 0.9) h.count = 0;
      }
    }
    lookAt(self, vAdd(self.position, v3(dsin(yawOut) * 1, 0.4, -dcos(yawOut) * 1)));
  }
  function think(p: PerceptionSnapshot, annoyance: number): Command {
    const self = p.self;
    if (!self || self.role !== 'human') return NONE_COMMAND;
    tick = p.tick;
    flags = 0;
    move = [0, 0];
    yawOut = self.yaw;
    watch = null;
    powerLeft = 0;
    powerRight = 0;
    aimRest(self);
    remember(p);

    for (const e of p.events ?? []) absorb(e);

    const level = annoyanceToLevel(annoyance);
    const params = EMOTION_PARAMS[level];

    // State changes: one step at a time along the table, giving-up from anywhere.
    if (forfeited && state !== 'giving-up') go('giving-up');
    else if (state === 'asleep' && annoyance >= STATE_ANNOYANCE.drowsy) go('drowsy');
    else if (state === 'drowsy' && annoyance >= STATE_ANNOYANCE['switching-light-on'])
      go('switching-light-on');
    else if (state === 'switching-light-on' && lightDone(p)) go('sitting-up');
    else if (
      state === 'sitting-up' &&
      annoyance >= STATE_ANNOYANCE.chasing &&
      self.posture !== 'lying'
    )
      go('chasing');

    const target = tick < ignoreUntil ? null : currentTarget();
    switch (state) {
      case 'asleep':
        if (tick >= turnInterval && tick % turnInterval < 3 * SIM_HZ) flags |= HumanFlag.TurnOver;
        break;
      case 'drowsy': {
        // Swat at a touch on the face; wave a hand at a buzz close by.
        const t = touch && tick - touch.tick <= AI_TICK_DIVISOR ? touch : null;
        if (t) {
          combat(
            self,
            { position: t.position, velocity: v3(0, 0, 0), visible: true },
            level,
            params,
            true,
          );
        } else if (tick >= waveCoolUntil) {
          const near = p.heard.some((h) => h.distance < 0.6 && h.loudness > 0.1);
          if (near) {
            waveUntil = tick + Math.ceil(1.2 * SIM_HZ);
            waveCoolUntil = waveUntil + 2 * SIM_HZ;
          }
        }
        if (tick < waveUntil) flags |= HumanFlag.Wave;
        break;
      }
      case 'switching-light-on': {
        lightTries++;
        const sw = k.switches.find((s) => s.light === 'nightlight');
        if (sw) {
          const near = Math.min(
            vDist(self.leftShoulder, sw.position),
            vDist(self.rightShoulder, sw.position),
          );
          if (near <= SWITCH_REACH && lightTries % 2 === 1) interactUntil = tick + AI_TICK_DIVISOR;
        }
        break;
      }
      case 'sitting-up': {
        if (self.posture === 'lying' && !self.moving && tick >= standUntil) {
          standUntil = tick + 2 * SIM_HZ;
          sitPulse = tick + AI_TICK_DIVISOR;
        }
        // Sit on the bed edge and watch; strike what lands within reach, then wait out the patience.
        combat(self, target, level, params, false);
        break;
      }
      case 'chasing': {
        if (self.posture === 'sitting' && !self.moving && tick >= standUntil) {
          standUntil = tick + 2 * SIM_HZ;
          sitPulse = tick + AI_TICK_DIVISOR;
        } else if (self.posture === 'standing' || self.posture === 'crouching') {
          const lit = p.lights?.ceiling ?? true;
          const sw = k.switches.find((s2) => s2.light === 'ceiling');
          const busy = combat(self, target, level, params, false);
          if (!lit && sw && !busy) {
            // First the ceiling light, from the switch by the door.
            const w = walkTo(self, v3(sw.position.x, self.position.y, sw.position.z - 0.5), 0.1);
            move = w.move;
            yawOut = w.yaw;
            const near = Math.min(
              vDist(self.leftShoulder, sw.position),
              vDist(self.rightShoulder, sw.position),
            );
            if (near <= SWITCH_REACH - 0.05 && tick >= interactUntil + 2 * AI_TICK_DIVISOR)
              interactUntil = tick + AI_TICK_DIVISOR;
          } else if (!busy) chase(self, level, params, target);
          // Turn to the fly while the hand waits: beside the head the own head would be in the way.
          if (busy && target) yawOut = yawTo(self, target.position);
          // The eyes stay on the fly, or on the place it is looked for.
          watch = target?.position ?? goal;
          if (!target || target.position.y > self.position.y + STOOP_HEIGHT) stooping = false;
          if (stooping) flags |= HumanFlag.Crouch;
        }
        break;
      }
      case 'giving-up': {
        flags = HumanFlag.Cover;
        return build(self);
      }
    }
    if (tick < standUntil && tick < sitPulse) flags |= HumanFlag.Stand;
    if (tick < interactUntil) flags |= HumanFlag.Interact;
    if (grabHand && tick < grabUntil) {
      flags |= grabHand === 'left' ? HumanFlag.GrabLeft : HumanFlag.GrabRight;
    }
    return build(self);
  }

  function lightDone(p: PerceptionSnapshot): boolean {
    const l = p.lights;
    if (!l) return false;
    if (l.ceiling || (l.nightlight && !l.nightlightBroken)) return true;
    // The lamp is broken, or the switch could not be reached for 4 s: go on without the light.
    return l.nightlightBroken || tick - stateSince > 4 * SIM_HZ;
  }

  function absorb(e: SimEvent): void {
    if (e.type === 'MatchEnded' && e.reason === 'forfeit') forfeited = true;
    if (e.type === 'RageEnded' && e.outcome === 'exhausted') forfeited = true;
  }

  return brain;
}
