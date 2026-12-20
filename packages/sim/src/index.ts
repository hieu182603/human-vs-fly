import {
  HUMAN_POSTURES,
  LIGHT_STATES,
  MATCH_PHASE_CODES,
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
  type AgentId,
  type AgentSpec,
  type SimEvent,
  type SimSystem,
  type WorldState,
} from '@hvf/core';
import { createFlyAiSystem } from '@hvf/ai-fly';
import { createHumanAiSystem } from '@hvf/ai-human';
import { FLY_MODES, createFlightSystem, type FlightSystem } from '@hvf/flight';
import { HAND_PHASES, createHandsSystem, postureBlend, type HandsSystem } from '@hvf/hands';
import { createHitSystem } from '@hvf/hit';
import { toStaticBoxes, type MapDefinition } from '@hvf/maps';
import {
  createPropsSystem,
  createPropsWorld,
  hashPropsWorld,
  loadRapier,
  type PropsWorld,
} from '@hvf/props';
import { REPLAY_TICKS, RingBuffer, type TickRecord } from '@hvf/replay';
import { createMatchSystem, type MatchConfig, type MatchSystem } from './match.ts';

export * from './match.ts';
export * from './protocol.ts';
export * from './scripted.ts';
export * from './shared.ts';

export interface SimulationParts {
  readonly props?: PropsWorld;
  readonly hands?: HandsSystem;
  readonly flight?: FlightSystem;
  readonly match?: MatchSystem;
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

  constructor(world: WorldState, systems: readonly SimSystem[], parts: SimulationParts = {}) {
    this.world = world;
    this.props = parts.props;
    this.hands = parts.hands;
    this.flight = parts.flight;
    this.match = parts.match;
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

  /** Advances exactly one 120 Hz tick and returns the events it raised. */
  step(): SimEvent[] {
    const w = this.world;
    // MVP-FLOW-04: during the countdown the world is frozen; only the commands phase runs.
    const frozen = this.match?.frozen() ?? false;
    for (const s of this.systems) {
      if (frozen && s.phase !== 'commands') continue;
      if (w.tick % s.tickDivisor !== 0) continue;
      if (SUBSTEP_PHASES.has(s.phase)) {
        for (let i = 0; i < SUBSTEPS_PER_TICK; i++)
          s.step(w, { dt: SUBSTEP_SECONDS, tick: w.tick, substep: i });
      } else {
        s.step(w, { dt: TICK_SECONDS, tick: w.tick, substep: 0 });
      }
    }
    w.tick++;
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
    const len = poseLength(hands.length, flies.length, bodies.length);
    const buf = out && out.length === len ? out : new Float32Array(len);
    buf[0] = hands.length;
    buf[1] = flies.length;
    buf[2] = bodies.length;
    const m = this.match?.state;
    buf[3] = m ? MATCH_PHASE_CODES.indexOf(m.phase) : 0;
    buf[4] = m?.countdownTicks ?? 0;
    buf[5] = m?.ticksLeft ?? 0;
    buf[6] = m?.result ? (m.result.winner === 'human' ? 1 : 2) : 0;
    buf[7] = m?.result ? (m.result.reason === 'kill' ? 1 : 2) : 0;
    buf[8] = LIGHT_STATES.indexOf(m?.lights ?? 'off');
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
      buf[o] = f.eats;
    });
    bodies.forEach((b, i) => {
      let o = poseBodyOffset(buf, i);
      buf[o++] = b.human;
      buf[o++] = HUMAN_POSTURES.indexOf(b.posture);
      buf[o] = this.hands ? postureBlend(b, this.hands.params, SUBSTEP_SECONDS) : 1;
    });
    return buf;
  }

  hash(): number {
    const h = new StateHasher().u32(hashWorld(this.world));
    for (const s of this.systems) s.hashState?.(h);
    if (this.props) h.u32(hashPropsWorld(this.props));
    return h.digest();
  }
}

export interface MatchSetup {
  readonly seed: number;
  readonly map: MapDefinition;
  readonly agents: readonly AgentSpec[];
  /** Match rules (countdown, clock, win and loss). Left out: a free sandbox with no clock. */
  readonly config?: MatchConfig;
}

/** Builds a match with every sim system in place. Async because Rapier WASM must load first. */
export async function createMatch(setup: MatchSetup): Promise<Simulation> {
  const rapier = await loadRapier();
  const props = createPropsWorld(rapier, setup.map);
  const world = createWorld(setup.seed, setup.agents);
  const boxes = toStaticBoxes(setup.map);
  const hands = createHandsSystem(boxes);
  const flight = createFlightSystem(boxes, undefined, setup.map.food);
  const match = setup.config ? createMatchSystem(flight, setup.config) : undefined;
  return new Simulation(
    world,
    [
      ...(match ? [match] : []),
      createHumanAiSystem(),
      createFlyAiSystem(),
      hands,
      flight,
      createHitSystem(flight, hands, boxes),
      createPropsSystem(props),
    ],
    { props, hands, flight, ...(match ? { match } : {}) },
  );
}
