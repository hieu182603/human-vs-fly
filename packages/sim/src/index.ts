import {
  CommandKind,
  HumanFlag,
  decodeCommand,
  encodeCommand,
  END_REASON_CODES,
  FLY_SPECIES,
  HUMAN_POSTURES,
  LIGHT_STATES,
  MATCH_PHASE_CODES,
  POSE_FLY_STRIDE,
  SUBSTEPS_PER_TICK,
  SUBSTEP_PHASES,
  SUBSTEP_SECONDS,
  SYSTEM_PHASES,
  StateHasher,
  TICK_SECONDS,
  createWorld,
  hashWorld,
  poseBodyOffset,
  poseFlyOffset,
  poseHandOffset,
  poseLength,
  posePropOffset,
  quatFromBasis,
  vCross,
  vMad,
  vToArray,
  type AgentId,
  type AgentSpec,
  type SimEvent,
  type SimSystem,
  type StaticBox,
  type WorldState,
} from '@hvf/core';
import { FLY_MODES, createFlightSystem, type FlightSystem, type FoodPoint } from '@hvf/flight';
import {
  DEFAULT_BODY_PARAMS,
  DEFAULT_HAND_PARAMS,
  HAND_PHASES,
  bodyPose,
  createHandsSystem,
  createHeadBoxes,
  type HandState,
  type HandsSystem,
} from '@hvf/hands';
import { createHitSystem } from '@hvf/hit';
import { toStaticBoxes, type MapDefinition } from '@hvf/maps';
import {
  createPropsSystem,
  createPropsWorld,
  hashPropsWorld,
  loadRapier,
  type Pusher,
  type PropsSystem,
  type PropsWorld,
} from '@hvf/props';
import { REPLAY_TICKS, RingBuffer, type TickRecord } from '@hvf/replay';
import {
  createMatchSystem,
  type MatchConfig,
  type MatchHud,
  type MatchSummary,
  type MatchSystem,
} from './match.ts';
import { createAi, type AiOptions, type AiParts } from './ai.ts';
import { applyRageToBody, applyRageToHands } from './rage.ts';
import { createRoomSystem, type RoomSystem } from './room.ts';

export * from './ai.ts';
export * from './spill.ts';
export * from './difficulty.ts';
export * from './match.ts';
export * from './playlog.ts';
export * from './pranks.ts';
export * from './rage.ts';
export * from './save.ts';
export * from './score.ts';
export * from './protocol.ts';
export * from './room.ts';
export * from './scripted.ts';
export * from './shared.ts';

export interface SimulationParts {
  readonly props?: PropsWorld;
  readonly hands?: HandsSystem;
  readonly flight?: FlightSystem;
  readonly match?: MatchSystem;
  readonly propsSystem?: PropsSystem;
  readonly room?: RoomSystem;
  readonly ai?: AiParts;
  /** Switch ids in map order (for the pose's switch hint). */
  readonly switchIds?: readonly string[];
}

/** Box a hand pushes props with (MVP-HAND-08): the palm and the fingers, half extents in metres. */
export const HAND_PUSHER_HALF: readonly [number, number, number] = [0.045, 0.015, 0.09];

/** The pusher box of one hand: centred over palm and fingers, x across, y the palm normal, z the fingers. */
export function handPusher(h: HandState): Pusher {
  const across = vCross(h.facing, h.fingers);
  return {
    id: `hand:${h.human}:${h.side}`,
    center: vMad(h.palm, h.fingers, HAND_PUSHER_HALF[2] - 0.048),
    rotation: quatFromBasis(across, h.facing, h.fingers),
    halfExtents: HAND_PUSHER_HALF,
    // Looking around must not knock the lamp over: only a hand that does something moves things.
    pushes: h.phase !== 'idle' && h.phase !== 'holding',
  };
}

/**
 * Composition root of the simulation. The same class runs in the browser Web Worker, in Node
 * tests on CI and later in the multiplayer server. No DOM, no three.js, no wall-clock time.
 */
export class Simulation {
  readonly world: WorldState;
  readonly systems: readonly SimSystem[];
  readonly history = new RingBuffer<TickRecord>(REPLAY_TICKS);
  private readonly props: PropsWorld | undefined;
  private readonly hands: HandsSystem | undefined;
  private readonly flight: FlightSystem | undefined;
  readonly match: MatchSystem | undefined;
  readonly room: RoomSystem | undefined;
  readonly ai: AiParts | undefined;
  private readonly propsSystem: PropsSystem | undefined;
  private readonly switchIds: readonly string[];

  constructor(world: WorldState, systems: readonly SimSystem[], parts: SimulationParts = {}) {
    this.world = world;
    this.props = parts.props;
    this.hands = parts.hands;
    this.flight = parts.flight;
    this.match = parts.match;
    this.room = parts.room;
    this.ai = parts.ai;
    this.propsSystem = parts.propsSystem;
    this.switchIds = parts.switchIds ?? [];
    const order = (s: SimSystem): number => SYSTEM_PHASES.indexOf(s.phase);
    // Stable sort: systems in the same phase keep registration order.
    this.systems = [...systems].sort((a, b) => order(a) - order(b));
    for (const s of this.systems) s.init?.(world);
  }

  /** Replaces the held Command of one agent. Takes effect on the next tick. */
  setCommand(agent: AgentId, command: Int16Array): void {
    const a = this.world.agents[agent];
    if (!a) throw new Error(`unknown agent ${agent}`);
    a.command.set(command);
  }

  /** The host reports the Rage cinematic over (or off): the 45 s rage clock starts (MVP-MATCH-05). */
  endCinematic(): void {
    this.match?.cinematicDone();
  }

  /** The live hand params (rage rewrites them while it lasts); for tests and the HUD. */
  handParams(): HandsSystem['params'] | undefined {
    return this.hands?.params;
  }

  /** Result, score and statistics once the match has ended (MVP-FLOW-06), else null. */
  summary(): MatchSummary | null {
    return this.match?.summary() ?? null;
  }

  /** What the HUD shows, read from the sim (MVP-UI-01, MVP-UI-02). */
  hud(): MatchHud | null {
    return this.match?.hud(this.world) ?? null;
  }

  /** Advances one 120 Hz tick. Outcome-only benchmarks can omit the replay copy and hash. */
  step(recordHistory = true): SimEvent[] {
    const w = this.world;
    // MVP-FLOW-04: during the countdown the world is frozen; only the commands phase runs.
    const frozen = this.match?.frozen() ?? false;
    for (let i = 0; i < this.systems.length;) {
      const s = this.systems[i] as SimSystem;
      if (!SUBSTEP_PHASES.has(s.phase)) {
        i++;
        if (frozen && s.phase !== 'commands') continue;
        if (w.tick % s.tickDivisor === 0) s.step(w, { dt: TICK_SECONDS, tick: w.tick, substep: 0 });
        continue;
      }
      // Hands, flight and hit take each substep together (ADR 0008): the hit rules sweep what the
      // hand moved in this substep and read the clicks of this substep, so none may be skipped.
      const from = i;
      while (i < this.systems.length && SUBSTEP_PHASES.has((this.systems[i] as SimSystem).phase))
        i++;
      if (frozen) continue;
      for (let substep = 0; substep < SUBSTEPS_PER_TICK; substep++) {
        for (let k = from; k < i; k++) {
          const sub = this.systems[k] as SimSystem;
          if (w.tick % sub.tickDivisor === 0)
            sub.step(w, { dt: SUBSTEP_SECONDS, tick: w.tick, substep });
        }
      }
    }
    w.tick++;
    if (recordHistory)
      this.history.push({
        tick: w.tick,
        commands: w.agents.map((a) => a.command.slice()),
        stateHash: this.hash(),
      });
    return w.events.drain();
  }

  /**
   * Hand capsules, fly state, human posture and the match clock for the renderer, HUD and audio
   * (layout in @hvf/core pose.ts).
   */
  writePose(out?: Float32Array): Float32Array {
    const hands = this.hands?.all() ?? [];
    const bodies = this.hands?.bodies() ?? [];
    const flies = this.flight?.all() ?? [];
    const props = this.propsSystem?.states() ?? [];
    const len = poseLength(hands.length, flies.length, bodies.length, props.length);
    const buf = out && out.length === len ? out : new Float32Array(len);
    buf[0] = hands.length;
    buf[1] = flies.length;
    buf[2] = bodies.length;
    const m = this.match?.state;
    buf[3] = m ? MATCH_PHASE_CODES.indexOf(m.phase) : 0;
    buf[4] = m?.countdownTicks ?? 0;
    buf[5] = m?.ticksLeft ?? 0;
    buf[6] = m?.result ? (m.result.winner === 'human' ? 1 : 2) : 0;
    buf[7] = m?.result ? END_REASON_CODES.indexOf(m.result.reason) : 0;
    buf[8] = LIGHT_STATES.indexOf(this.room?.lightState() ?? 'off');
    buf[9] = props.length;
    const firstHuman = bodies[0]?.human;
    const sw = firstHuman === undefined ? null : this.room?.reachableSwitch(this.world, firstHuman);
    buf[10] = sw ? (this.roomSwitchIndex(sw.id) ?? -1) + 1 : 0;
    hands.forEach((h, i) => {
      let o = poseHandOffset(i);
      buf[o++] = h.human;
      buf[o++] = h.side === 'left' ? 0 : 1;
      buf[o++] = HAND_PHASES.indexOf(h.phase);
      buf[o++] = h.charge;
      buf[o++] = h.spread;
      buf.set(h.caps, o);
    });
    flies.forEach((f, i) => {
      let o = poseFlyOffset(buf, i);
      buf[o++] = f.agent;
      buf[o++] = FLY_MODES.indexOf(f.mode);
      buf[o++] = f.stamina;
      buf[o++] = f.exhausted ? 1 : 0;
      buf[o++] = f.loudness;
      buf[o++] = f.buzzTimer > 0 ? 1 : 0;
      buf[o++] = f.eats;
      buf[o++] = FLY_SPECIES.indexOf(f.species);
      buf[o++] = f.skillTicks;
      buf[o++] = f.cooldownTicks;
      buf[o++] = f.armorBreakTicks;
      vToArray(f.skillOrigin, buf, o);
      o += 3;
      buf[o++] = f.hunger;
      for (const clone of f.clones) {
        vToArray(clone, buf, o);
        o += 3;
      }
      // Recycled buffers may still contain a previous activation's decoys.
      buf.fill(0, o, poseFlyOffset(buf, i) + POSE_FLY_STRIDE);
    });
    bodies.forEach((b, i) => {
      const pose = bodyPose(b);
      let o = poseBodyOffset(buf, i);
      buf[o++] = b.human;
      buf[o++] = HUMAN_POSTURES.indexOf(pose.from);
      buf[o++] = HUMAN_POSTURES.indexOf(pose.to);
      buf[o++] = pose.progress;
      buf[o++] = pose.yaw;
      buf[o++] = b.roll;
      buf[o] = b.covered ? 1 : 0;
    });
    props.forEach((p, i) => {
      let o = posePropOffset(buf, i);
      buf[o++] = i;
      buf[o++] = p.broken ? 1 : 0;
      buf[o++] = p.position.x;
      buf[o++] = p.position.y;
      buf[o++] = p.position.z;
      for (const q of p.rotation) buf[o++] = q;
    });
    return buf;
  }

  private roomSwitchIndex(id: string): number | undefined {
    const i = this.switchIds.indexOf(id);
    return i < 0 ? undefined : i;
  }

  hash(): number {
    const h = new StateHasher().u32(hashWorld(this.world));
    for (const s of this.systems) s.hashState?.(h);
    if (this.props) h.u32(hashPropsWorld(this.props));
    return h.digest();
  }
}

function forfeitCommandSystem(match: MatchSystem, ai?: AiParts): SimSystem {
  return {
    id: 'forfeit-command',
    phase: 'ai',
    tickDivisor: 1,
    step(world) {
      const result = match.state.result;
      if (result?.reason !== 'forfeit' || world.tick !== result.tick) return;
      for (const a of world.agents) {
        if (a.role !== 'human') continue;
        ai?.humanAi.brain(a.id)?.forfeit();
        const previous = decodeCommand(a.command);
        const held = previous.kind === CommandKind.Human ? previous : null;
        encodeCommand(
          {
            kind: CommandKind.Human,
            flags: HumanFlag.Cover,
            leftTarget: [-0.2, 0.23, 0],
            rightTarget: [-0.6, 0.23, 0],
            leftPower: 0,
            rightPower: 0,
            leftStrikeSeq: held?.leftStrikeSeq ?? 0,
            rightStrikeSeq: held?.rightStrikeSeq ?? 0,
            clapSeq: held?.clapSeq ?? 0,
          },
          a.command,
        );
      }
    },
  };
}

export interface MatchSetup {
  readonly seed: number;
  /** Fixed at world creation. Replays of maps over budget must use the same limit. */
  readonly maxDynamicProps?: number | undefined;
  readonly map: MapDefinition;
  readonly agents: readonly AgentSpec[];
  /** Match rules (countdown, clock, win and loss). Left out: a free sandbox with no clock. */
  readonly config?: MatchConfig;
  /**
   * Opt in to the AI: perception, emotion, the human and fly AIs and the glass spill. Agents
   * whose controller is 'ai' are then driven by it; left out, such agents keep whatever Command
   * was set (the older tests rely on that).
   */
  readonly ai?: AiOptions | true;
}

/** Builds a match with every sim system in place. Async because Rapier WASM must load first. */
export async function createMatch(setup: MatchSetup): Promise<Simulation> {
  const rapier = await loadRapier();
  const props = createPropsWorld(rapier, setup.map, setup.maxDynamicProps);
  const world = createWorld(setup.seed, setup.agents);
  const boxes: StaticBox[] = toStaticBoxes(setup.map);
  // Heads move with the bodies; every system collides with them like with the room.
  const heads = createHeadBoxes(world);
  boxes.push(...heads);
  // Own copies of the hand and body params: rage (MVP-MATCH-05) rewrites them while it lasts.
  const handParams = { ...DEFAULT_HAND_PARAMS };
  const bodyParams = { ...DEFAULT_BODY_PARAMS };
  const hands = createHandsSystem(boxes, handParams, heads, bodyParams);
  // Live food list: the glass spill (MVP-MAP-05) removes and adds entries while the match runs.
  const food: FoodPoint[] = setup.map.food.map((f) => ({ id: f.id, position: f.position }));
  const flight = createFlightSystem(boxes, undefined, food);
  const match = setup.config
    ? createMatchSystem(flight, setup.config, {
        hands,
        onRage: (active) => {
          applyRageToHands(handParams, DEFAULT_HAND_PARAMS, active);
          applyRageToBody(bodyParams, DEFAULT_BODY_PARAMS, active);
        },
      })
    : undefined;
  const propsSystem = createPropsSystem(props, setup.map, boxes, () => hands.all().map(handPusher));
  const room = createRoomSystem(setup.map, hands, propsSystem);
  const ai: AiParts | undefined = setup.ai
    ? createAi({
        map: setup.map,
        world,
        boxes,
        hands,
        flight,
        propsSystem,
        room,
        food,
        match,
        ...(setup.ai === true ? {} : { options: setup.ai }),
      })
    : undefined;
  return new Simulation(
    world,
    [
      ...(match ? [match, match.observer] : []),
      hands,
      flight,
      createHitSystem(flight, hands, boxes),
      propsSystem,
      room,
      ...(ai ? ai.systems : []),
      // The last tick can fall between two AI beats. Both roles receive the same
      // terminal Command before hands run, even when the player held a walk key.
      ...(match ? [forfeitCommandSystem(match, ai)] : []),
    ],
    {
      props,
      hands,
      flight,
      propsSystem,
      room,
      switchIds: setup.map.switches.map((s) => s.id),
      ...(match ? { match } : {}),
      ...(ai ? { ai } : {}),
    },
  );
}
