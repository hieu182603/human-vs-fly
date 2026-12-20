import {
  SUBSTEPS_PER_TICK,
  SUBSTEP_PHASES,
  SUBSTEP_SECONDS,
  SYSTEM_PHASES,
  StateHasher,
  TICK_SECONDS,
  createWorld,
  hashWorld,
  type AgentId,
  type AgentSpec,
  type SimEvent,
  type SimSystem,
  type WorldState,
} from '@hvf/core';
import { createFlyAiSystem } from '@hvf/ai-fly';
import { createHumanAiSystem } from '@hvf/ai-human';
import { createFlightSystem } from '@hvf/flight';
import { createHandsSystem } from '@hvf/hands';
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

export * from './protocol.ts';

/**
 * Composition root of the simulation. The same class runs in the browser Web Worker, in Node
 * tests on CI and later in the multiplayer server. No DOM, no three.js, no wall-clock time.
 */
export class Simulation {
  readonly world: WorldState;
  readonly systems: readonly SimSystem[];
  readonly history = new RingBuffer<TickRecord>(REPLAY_TICKS);
  private readonly props: PropsWorld | undefined;

  constructor(world: WorldState, systems: readonly SimSystem[], props?: PropsWorld) {
    this.world = world;
    this.props = props;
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
    for (const s of this.systems) {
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
}

/** Builds a match with every sim system in place. Async because Rapier WASM must load first. */
export async function createMatch(setup: MatchSetup): Promise<Simulation> {
  const rapier = await loadRapier();
  const props = createPropsWorld(rapier, setup.map);
  const world = createWorld(setup.seed, setup.agents);
  const boxes = toStaticBoxes(setup.map);
  const hands = createHandsSystem(boxes);
  const flight = createFlightSystem(boxes);
  return new Simulation(
    world,
    [
      createHumanAiSystem(),
      createFlyAiSystem(),
      hands,
      flight,
      createHitSystem(flight, hands, boxes),
      createPropsSystem(props),
    ],
    props,
  );
}
