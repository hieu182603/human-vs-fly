import {
  AI_TICK_DIVISOR,
  encodeCommand,
  type AgentId,
  type SimSystem,
  type StateHasher,
} from '@hvf/core';
import type { MapKnowledge, PerceptionSnapshot } from '@hvf/perception';
import { createFlyBrain, type FlyAiParams, type FlyBrain } from './brain.ts';

export * from './brain.ts';

export interface FlyAiSystemOptions {
  readonly knowledge: MapKnowledge;
  /** Where the latest PerceptionSnapshot of an agent comes from. */
  readonly perception: { snapshot(agent: AgentId): PerceptionSnapshot | undefined };
  readonly params?: FlyAiParams;
}

export interface FlyAiSystem extends SimSystem {
  /** The brain of an AI-controlled fly, for the log and the tests. */
  brain(agent: AgentId): FlyBrain | undefined;
}

/**
 * AI system (phase `ai`, every AI_TICK_DIVISOR ticks = 20 Hz). For every fly agent whose
 * controller is `ai` it reads that agent's PerceptionSnapshot and writes its Command, the same
 * Command a player's device would write (AGENTS.md rules 3 and 4).
 */
export function createFlyAiSystem(opts: FlyAiSystemOptions): FlyAiSystem {
  const brains = new Map<AgentId, FlyBrain>();
  const buffer = new Int16Array(16);
  return {
    id: 'ai-fly',
    phase: 'ai',
    tickDivisor: AI_TICK_DIVISOR,
    init(world) {
      for (const a of world.agents) {
        if (a.role !== 'fly' || a.controller !== 'ai') continue;
        brains.set(
          a.id,
          createFlyBrain({
            knowledge: opts.knowledge,
            seed: world.seed + a.id * 104729,
            ...(opts.params ? { params: opts.params } : {}),
          }),
        );
      }
    },
    step(world) {
      for (const [id, brain] of brains) {
        const a = world.agents[id];
        const snap = opts.perception.snapshot(id);
        if (!a || !snap) continue;
        a.command.set(encodeCommand(brain.think(snap), buffer));
      }
    },
    brain: (agent) => brains.get(agent),
    hashState(h: StateHasher) {
      for (const [id, brain] of [...brains.entries()].sort((x, y) => x[0] - y[0])) {
        h.u32(id);
        brain.hashState(h);
      }
    },
  };
}
