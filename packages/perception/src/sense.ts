import {
  AI_TICK_DIVISOR,
  SeededRng,
  sweepSphere,
  v3,
  vAdd,
  vDot,
  vLen,
  vNorm,
  vScale,
  vSub,
  type AgentId,
  type HumanPosture,
  type SimEvent,
  type SimSystem,
  type StateHasher,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import type { MapKnowledge } from './knowledge.ts';
import type {
  AudioContact,
  FlySelf,
  FlySelfMode,
  HandSelf,
  HumanObservation,
  HumanSelf,
  LightsView,
  PerceptionSnapshot,
  TouchContact,
  VisualContact,
} from './types.ts';

/**
 * Senses (MVP-AIH-01, MVP-AIF-03). The sim describes the bodies in the room as plain views; this
 * package turns them into what an observer could notice, with chance and noise, and keeps the
 * result for the AI of that observer. The AI never sees a view, only the snapshot.
 */

export interface HandView {
  readonly side: 'left' | 'right';
  readonly palm: V3;
  readonly vel: V3;
  readonly phase: string;
  readonly holding: boolean;
  readonly pain: boolean;
}

export interface HumanView {
  readonly agent: AgentId;
  readonly position: V3;
  readonly posture: HumanPosture;
  readonly moving: boolean;
  readonly yaw: number;
  readonly eye: V3;
  /** Unit direction of the gaze. */
  readonly gaze: V3;
  /** False while asleep or drowsy: the eyes see nothing, ears and skin still work. */
  readonly eyesOpen: boolean;
  readonly head: V3;
  readonly ears: readonly [V3, V3];
  /** Unit vector from the left to the right shoulder. */
  readonly right: V3;
  readonly faceTop: V3;
  readonly leftShoulder: V3;
  readonly rightShoulder: V3;
  readonly hands: readonly HandView[];
  readonly rage: boolean;
  /** Id of the head box a fly can land on (MVP-FLY-03). */
  readonly faceBox: string;
}

/** Only the owner of the touched body part can feel a landing. */
export function onSkin(h: HumanView, surfaceId: string): boolean {
  return (
    surfaceId === h.faceBox || h.hands.some((hand) => surfaceId === `hand:${h.agent}:${hand.side}`)
  );
}

export interface FlyView {
  readonly agent: AgentId;
  readonly position: V3;
  readonly velocity: V3;
  readonly forward: V3;
  readonly up: V3;
  readonly normal: V3;
  readonly mode: FlySelfMode;
  readonly surfaceId: string;
  /** 0..1 */
  readonly loudness: number;
  readonly stamina: number;
  readonly exhausted: boolean;
  readonly buzzReady: boolean;
  readonly skillReady?: boolean;
  readonly camouflaged?: boolean;
  /** Visual projections only. Each velocity belongs to the position at the same index. */
  readonly clones?: readonly V3[];
  readonly cloneVelocities?: readonly V3[];
  readonly eatReady: boolean;
  readonly eats: number;
}

export interface PerceptionSources {
  humans(): readonly HumanView[];
  flies(): readonly FlyView[];
  lights(): LightsView;
}

/** Tuning of the senses. Starting values, tuned in M7. */
export interface SenseParams {
  /** Half angle of the human's field of view, as a cosine (80 degrees), and of its sharp centre (20 degrees). */
  readonly humanFovCos: number;
  readonly humanSharpCos: number;
  /** Fly: the field of view is everything but a blind cone behind it (150 degrees half angle). */
  readonly flyFovCos: number;
  /** Size of a fly body as the human sees it, metres. */
  readonly flyBodySize: number;
  /** Angular size (rad) at which a fly is easy to see in good light. */
  readonly angularFull: number;
  /** Palm and head sizes as the fly sees them, metres. */
  readonly handSize: number;
  readonly headSize: number;
  /** Hearing: distance (m) at which the buzz has lost half its loudness, and the quietest sound heard awake. */
  readonly hearingHalfDistance: number;
  readonly hearingThreshold: number;
  /** Eyes closed: the threshold is this many times higher. */
  readonly sleepHearingFactor: number;
}

export const DEFAULT_SENSE_PARAMS: SenseParams = {
  humanFovCos: 0.1736,
  humanSharpCos: 0.9397,
  flyFovCos: -0.866,
  flyBodySize: 0.01,
  angularFull: 0.015,
  handSize: 0.12,
  headSize: 0.2,
  hearingHalfDistance: 0.6,
  hearingThreshold: 0.04,
  sleepHearingFactor: 2.5,
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A faint shimmer can still be noticed, particularly close to the eye in bright light. */
const CAMOUFLAGE_CONTRAST = 0.02;

/**
 * Chance, per perception tick, that a human notices a fly (MVP-AIH-01): grows with the angular
 * size, with the fly's motion, with how well it stands out against what is behind it (contrast)
 * and with the light there; falls off outside the sharp centre of the view. Light is a straight
 * factor, so a still fly in the dark is noticed at `light` times the rate it is with every
 * light on.
 */
export function sightProbability(
  p: SenseParams,
  a: {
    distance: number;
    speed: number;
    contrast: number;
    light: number;
    /** Cosine of the angle between the gaze and the direction to the fly. */
    axisCos: number;
  },
): number {
  if (a.distance <= 0) return 1;
  const angular = clamp01(p.flyBodySize / a.distance / p.angularFull);
  const motion = 0.4 + 0.6 * clamp01(a.speed / 0.5);
  const edge =
    a.axisCos >= p.humanSharpCos
      ? 1
      : 0.4 + 0.6 * clamp01((a.axisCos - p.humanFovCos) / (p.humanSharpCos - p.humanFovCos));
  return clamp01(angular * motion * clamp01(a.contrast) * clamp01(a.light) * edge);
}

/** Loudness a listener at `distance` metres hears of a source of loudness 0..1. */
export function heardLoudness(p: SenseParams, loudness: number, distance: number): number {
  const r = distance / p.hearingHalfDistance;
  return loudness / (1 + r * r);
}

/** Error of the heard direction in radians-ish: it shrinks as the fly comes close. */
export function hearingDirectionError(distance: number): number {
  const k = distance / 3;
  return 0.04 + 0.35 * (k > 1 ? 1 : k);
}

const FLY_EVENTS: ReadonlySet<SimEvent['type']> = new Set([
  'FlyLanded',
  'FlyTookOff',
  'FlySkillUsed',
  'FlyArmorBroken',
  'FlyStunned',
  'FlyBuzzed',
  'FlyAte',
  'FlyCaught',
  'FlyEscaped',
  'FlyThrown',
  'NearMiss',
]);

/** What a human can know of an event: its own actions and what anyone in the room hears and sees. */
function humanKnows(e: SimEvent, human: AgentId): boolean {
  switch (e.type) {
    case 'HumanPosture':
    case 'SelfSlap':
    case 'HandPain':
    case 'Clap':
    case 'HandImpact':
    case 'StrikeMissed':
    case 'EpicFail':
      return e.human === human;
    case 'HitConfirmed':
      return e.attacker === human;
    case 'FlyCaught':
      return e.human === human;
    case 'FlyThrown':
    case 'PropBroken':
    case 'LightChanged':
    case 'MatchStarted':
    case 'MatchEnded':
    case 'RageStarted':
    case 'RageEnded':
      return true;
    default:
      return false;
  }
}

function flyKnows(e: SimEvent, fly: AgentId): boolean {
  if (FLY_EVENTS.has(e.type)) return (e as { fly?: AgentId }).fly === fly;
  switch (e.type) {
    case 'HitConfirmed':
      return e.victim === fly;
    case 'PropBroken':
    case 'LightChanged':
    case 'MatchStarted':
    case 'MatchEnded':
      return true;
    default:
      return false;
  }
}

export interface PerceptionSystem extends SimSystem {
  /** The latest snapshot of an agent, or undefined before the first one. */
  snapshot(agent: AgentId): PerceptionSnapshot | undefined;
}

export interface PerceptionOptions {
  readonly sources: PerceptionSources;
  readonly knowledge: MapKnowledge;
  readonly params?: SenseParams;
  /** Only these agents get snapshots (the ones an AI drives). Left out: every agent. */
  readonly observers?: ReadonlySet<AgentId>;
}

function noise(rng: SeededRng, scale: number): V3 {
  return v3(
    (rng.nextFloat() * 2 - 1) * scale,
    (rng.nextFloat() * 2 - 1) * scale,
    (rng.nextFloat() * 2 - 1) * scale,
  );
}

/**
 * Perception system (phase `perception`, after the hit test). Events are gathered every tick; the
 * senses are evaluated once per AI period, on the tick before the AI thinks, so the AI always
 * reads a snapshot that is at most one tick old.
 */
export function createPerceptionSystem(opts: PerceptionOptions): PerceptionSystem {
  const params = opts.params ?? DEFAULT_SENSE_PARAMS;
  const { sources, knowledge } = opts;
  let rng = new SeededRng(0);
  const snapshots = new Map<AgentId, PerceptionSnapshot>();
  const pending = new Map<AgentId, SimEvent[]>();
  const notFace = (b: StaticBox): boolean => !b.id.startsWith('face:');

  function blocked(from: V3, to: V3): boolean {
    const hit = sweepSphere(knowledge.obstacles(), from, vSub(to, from), 0, notFace);
    return hit !== null && hit.t < 0.999;
  }

  /** Contrast of the fly against what is behind it from the eye. */
  function contrastBehind(eye: V3, f: FlyView): number {
    if (f.mode === 'landed' || f.mode === 'dead') return knowledge.contrastOf(f.surfaceId);
    const dir = vNorm(vSub(f.position, eye));
    const hit = sweepSphere(knowledge.obstacles(), f.position, vScale(dir, 8), 0, notFace);
    return hit ? knowledge.contrastOf(hit.box.id) : 0.8;
  }

  function senseHuman(h: HumanView, world: WorldState, lights: LightsView): PerceptionSnapshot {
    const tick = world.tick;
    const seen: VisualContact[] = [];
    const heard: AudioContact[] = [];
    const touched: TouchContact[] = [];
    function seeFly(f: FlyView, first: number): void {
      const toFly = vSub(f.position, h.eye);
      const d = vLen(toFly);
      if (d <= 1e-6) return;
      const axisCos = vDot(vScale(toFly, 1 / d), h.gaze);
      if (axisCos < params.humanFovCos || blocked(h.eye, f.position)) return;
      const p = sightProbability(params, {
        distance: d,
        speed: vLen(f.velocity),
        contrast: contrastBehind(h.eye, f) * (f.camouflaged ? CAMOUFLAGE_CONTRAST : 1),
        light: knowledge.lightAt(f.position, lights),
        axisCos,
      });
      if (rng.nextFloat() >= p) return;
      const contact: VisualContact = {
        target: f.agent,
        part: 'fly',
        position: vAdd(f.position, noise(rng, 0.004 + 0.012 * d)),
        size: params.flyBodySize,
        confidence: p,
        tick,
      };
      // The brain picks the first of equally clear sightings. Never identify the caster by order.
      if (first === seen.length) seen.push(contact);
      else seen.splice(rng.nextInt(first, seen.length), 0, contact);
    }
    for (const f of sources.flies()) {
      if (h.eyesOpen) {
        const first = seen.length;
        seeFly(f, first);
        f.clones?.forEach((position, i) => {
          seeFly(
            {
              ...f,
              position,
              velocity: f.cloneVelocities?.[i] ?? v3(0, 0, 0),
              mode: 'flying',
              camouflaged: false,
            },
            first,
          );
        });
      }
      // Ears: the nearer one decides what is heard and how close it is.
      const dl = vLen(vSub(f.position, h.ears[0]));
      const dr = vLen(vSub(f.position, h.ears[1]));
      const earD = dl < dr ? dl : dr;
      const level = heardLoudness(params, f.loudness, earD);
      const threshold = params.hearingThreshold * (h.eyesOpen ? 1 : params.sleepHearingFactor);
      if (f.loudness > 0 && level >= threshold) {
        const toHead = vSub(f.position, h.head);
        const hd = vLen(toHead);
        const dir = hd > 1e-6 ? vScale(toHead, 1 / hd) : v3(0, 1, 0);
        const err = hearingDirectionError(hd);
        const guess = vNorm(vAdd(dir, noise(rng, err)), dir);
        const k = earD / 1.5;
        heard.push({
          target: f.agent,
          direction: guess,
          distance: earD * (1 + (rng.nextFloat() * 2 - 1) * 0.25 * (k > 1 ? 1 : k)),
          loudness: level,
          tick,
        });
      }
      // Skin works even with closed eyes.
      if (f.mode === 'landed' && onSkin(h, f.surfaceId)) {
        touched.push({ target: f.agent, position: f.position, tick });
      }
    }
    const hand = (v: HandView): HandSelf => ({
      palm: v.palm,
      phase: v.phase,
      holding: v.holding,
      pain: v.pain,
    });
    const left = h.hands.find((x) => x.side === 'left');
    const right = h.hands.find((x) => x.side === 'right');
    const idle: HandView = {
      side: 'left',
      palm: h.position,
      vel: v3(0, 0, 0),
      phase: 'idle',
      holding: false,
      pain: false,
    };
    const self: HumanSelf = {
      role: 'human',
      position: h.position,
      posture: h.posture,
      moving: h.moving,
      yaw: h.yaw,
      eye: h.eye,
      head: h.head,
      leftShoulder: h.leftShoulder,
      rightShoulder: h.rightShoulder,
      left: hand(left ?? idle),
      right: hand(right ?? idle),
      rage: h.rage,
    };
    return {
      observer: h.agent,
      tick,
      seen,
      heard,
      touched,
      self,
      lights,
      events: pending.get(h.agent) ?? [],
    };
  }

  function senseFly(f: FlyView, world: WorldState, lights: LightsView): PerceptionSnapshot {
    const tick = world.tick;
    const seen: VisualContact[] = [];
    let human: HumanObservation | undefined;
    const visible = (to: V3): number => {
      const toT = vSub(to, f.position);
      const d = vLen(toT);
      if (d < 1e-6) return -2;
      const c = vDot(vScale(toT, 1 / d), f.forward);
      if (c < params.flyFovCos || blocked(f.position, to)) return -2;
      return d;
    };
    for (const h of sources.humans()) {
      const light = knowledge.lightAt(h.head, lights);
      // A fly sees a good deal in poor light: the square-root-ish floor keeps the dark from blinding it.
      const lightFactor = 0.35 + 0.65 * clamp01(light);
      for (const hand of h.hands) {
        const d = visible(hand.palm);
        if (d < 0) continue;
        const angular = clamp01(params.handSize / d / 0.02);
        const moving = 0.7 + 0.3 * clamp01(vLen(hand.vel) / 1);
        const p = clamp01(angular * moving * lightFactor);
        if (rng.nextFloat() < p) {
          seen.push({
            target: h.agent,
            part: 'hand',
            hand: hand.side,
            position: vAdd(hand.palm, noise(rng, 0.005)),
            size: params.handSize,
            confidence: p,
            tick,
          });
        }
      }
      const dh = visible(h.head);
      if (dh >= 0) {
        const p = clamp01((params.headSize / dh / 0.02) * lightFactor);
        if (rng.nextFloat() < p) {
          seen.push({
            target: h.agent,
            part: 'head',
            position: vAdd(h.head, noise(rng, 0.01)),
            size: params.headSize,
            confidence: p,
            tick,
          });
          human = {
            human: h.agent,
            posture: h.posture,
            eyesOpen: h.eyesOpen,
            gaze: h.gaze,
            head: h.head,
            right: h.right,
            faceTop: h.faceTop,
            tick,
          };
        }
      }
    }
    const self: FlySelf = {
      role: 'fly',
      position: f.position,
      velocity: f.velocity,
      forward: f.forward,
      up: f.up,
      normal: f.normal,
      mode: f.mode,
      surfaceId: f.surfaceId,
      stamina: f.stamina / 100,
      exhausted: f.exhausted,
      buzzReady: f.buzzReady,
      skillReady: f.skillReady ?? false,
      eatReady: f.eatReady,
      eats: f.eats,
    };
    const snap: PerceptionSnapshot = {
      observer: f.agent,
      tick,
      seen,
      heard: [],
      touched: [],
      self,
      lights,
      events: pending.get(f.agent) ?? [],
    };
    return human ? { ...snap, human } : snap;
  }

  return {
    id: 'perception',
    phase: 'perception',
    tickDivisor: 1,
    init(world) {
      rng = new SeededRng((world.seed ^ 0x7e57a11) >>> 0);
    },
    step(world) {
      const observed = (id: AgentId): boolean =>
        opts.observers === undefined || opts.observers.has(id);
      for (const e of world.events.peek()) {
        for (const a of world.agents) {
          if (!observed(a.id)) continue;
          const knows = a.role === 'human' ? humanKnows(e, a.id) : flyKnows(e, a.id);
          if (!knows) continue;
          let list = pending.get(a.id);
          if (!list) pending.set(a.id, (list = []));
          list.push(e);
        }
      }
      // Think on the tick after this one: the AI divisor lines up with the next tick.
      if ((world.tick + 1) % AI_TICK_DIVISOR !== 0) return;
      const lights = sources.lights();
      for (const h of sources.humans()) {
        if (!observed(h.agent)) continue;
        snapshots.set(h.agent, senseHuman(h, world, lights));
        pending.set(h.agent, []);
      }
      for (const f of sources.flies()) {
        if (!observed(f.agent)) continue;
        snapshots.set(f.agent, senseFly(f, world, lights));
        pending.set(f.agent, []);
      }
    },
    snapshot: (agent) => snapshots.get(agent),
    hashState(h: StateHasher) {
      for (const s of rng.getState()) h.u32(s);
    },
  };
}
