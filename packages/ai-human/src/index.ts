import {
  AI_TICK_DIVISOR,
  encodeCommand,
  type AgentId,
  type SimSystem,
  type StateHasher,
} from '@hvf/core';
import type { MapKnowledge, PerceptionSnapshot } from '@hvf/perception';
import { createHumanBrain, type HumanAiParams, type HumanBrain } from './brain.ts';
import type { EmotionSystem } from './emotion.ts';

export * from './emotion.ts';
export * from './nav.ts';
export * from './brain.ts';

export interface HumanAiSystemOptions {
  readonly knowledge: MapKnowledge;
  /** Where the latest PerceptionSnapshot of an agent comes from. */
  readonly perception: { snapshot(agent: AgentId): PerceptionSnapshot | undefined };
  readonly emotion: Pick<EmotionSystem, 'annoyance'>;
  readonly params?: HumanAiParams;
}

export interface HumanAiSystem extends SimSystem {
  /** The brain of an AI-controlled human, for the log and the tests. */
  brain(agent: AgentId): HumanBrain | undefined;
  /** False while the human sleeps or dozes: the senses and the eyes follow it. */
  eyesOpen(agent: AgentId): boolean;
}

/**
 * AI system (phase `ai`, every AI_TICK_DIVISOR ticks = 20 Hz). For every human agent whose
 * controller is `ai` it reads that agent's PerceptionSnapshot and annoyance and writes the
 * agent's Command, exactly what a player's device would do (AGENTS.md rules 3 and 4).
 */
export function createHumanAiSystem(opts: HumanAiSystemOptions): HumanAiSystem {
  const brains = new Map<AgentId, HumanBrain>();
  const buffer = new Int16Array(16);
  return {
    id: 'ai-human',
    phase: 'ai',
    tickDivisor: AI_TICK_DIVISOR,
    init(world) {
      for (const a of world.agents) {
        if (a.role !== 'human' || a.controller !== 'ai') continue;
        brains.set(
          a.id,
          createHumanBrain({
            knowledge: opts.knowledge,
            seed: world.seed + a.id * 7919,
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
        const cmd = brain.think(snap, opts.emotion.annoyance(id));
        a.command.set(encodeCommand(cmd, buffer));
      }
    },
    brain: (agent) => brains.get(agent),
    eyesOpen: (agent) => brains.get(agent)?.eyesOpen ?? true,
    hashState(h: StateHasher) {
      for (const [id, brain] of [...brains.entries()].sort((x, y) => x[0] - y[0])) {
        h.u32(id);
        brain.hashState(h);
      }
    },
  };
}
