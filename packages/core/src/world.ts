import { EventQueue, type AgentId } from './events.ts';
import { StateHasher } from './hash.ts';
import { SeededRng } from './rng.ts';
import { CommandKind, COMMAND_SLOTS } from './command.ts';
import { FLY_SPECIES, type FlySpecies } from './skills.ts';

export type Role = 'human' | 'fly';
/** Who produces this agent's Commands. The agent itself never sees this. */
export type ControllerKind = 'local-player' | 'ai' | 'replay' | 'remote';
/** Body posture of a human (lying in bed at match start, MVP-FLOW-04; standing and walking in M2). */
export const HUMAN_POSTURES = ['lying', 'sitting', 'standing', 'crouching'] as const;
export type HumanPosture = (typeof HUMAN_POSTURES)[number];

export interface AgentSpec {
  readonly role: Role;
  readonly controller: ControllerKind;
  readonly spawn: readonly [number, number, number];
  /** Starting posture of a human; sitting when left out. */
  readonly posture?: HumanPosture;
  readonly species?: FlySpecies;
}

export interface AgentState {
  readonly id: AgentId;
  readonly role: Role;
  readonly controller: ControllerKind;
  readonly startPosture: HumanPosture;
  /** Used only by fly agents. */
  readonly species: FlySpecies;
  /** Position in metres (float64 in the sim). */
  readonly position: Float64Array;
  /** Orientation quaternion x, y, z, w. */
  readonly orientation: Float64Array;
  /** Latest quantized Command; held until a new one arrives. */
  readonly command: Int16Array;
}

export interface WorldState {
  tick: number;
  readonly seed: number;
  readonly rng: SeededRng;
  readonly agents: AgentState[];
  readonly events: EventQueue;
}

/** Many agents per side are supported from the start (1v1, 1 human vs many flies). */
export function createWorld(seed: number, specs: readonly AgentSpec[]): WorldState {
  const agents = specs.map((spec, i): AgentState => ({
    id: i,
    role: spec.role,
    controller: spec.controller,
    startPosture: spec.posture ?? 'sitting',
    species: spec.species ?? FLY_SPECIES[0],
    position: Float64Array.from(spec.spawn),
    orientation: Float64Array.of(0, 0, 0, 1),
    command: (() => {
      const c = new Int16Array(COMMAND_SLOTS);
      c[0] = CommandKind.None;
      return c;
    })(),
  }));
  return { tick: 0, seed, rng: new SeededRng(seed), agents, events: new EventQueue() };
}

/** Hash of everything that must match across machines. Extend it when state grows. */
export function hashWorld(world: WorldState): number {
  const h = new StateHasher().u32(world.tick).u32(world.seed);
  for (const s of world.rng.getState()) h.u32(s);
  for (const a of world.agents) {
    h.u32(a.id).string(a.role);
    if (a.role === 'fly') h.string(a.species);
    for (const v of a.position) h.f64(v);
    for (const v of a.orientation) h.f64(v);
    for (const v of a.command) h.u32(v & 0xffff);
  }
  return h.digest();
}
