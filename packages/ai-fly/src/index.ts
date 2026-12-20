import { AI_TICK_DIVISOR, type Command, type SimSystem } from '@hvf/core';
import type { PerceptionSnapshot } from '@hvf/perception';

/**
 * Fly AI (GDD 2.5): utility selection over needs (hunger, safety, stamina) and what it perceives
 * of the human. Reads only PerceptionSnapshot, writes only Command.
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

export interface FlyBrain {
  think(perception: PerceptionSnapshot, needs: FlyNeeds): Command;
}

/** AI system, every AI_TICK_DIVISOR ticks. STUB: behaviour arrives in M3. */
export function createFlyAiSystem(): SimSystem {
  return { id: 'ai-fly', phase: 'ai', tickDivisor: AI_TICK_DIVISOR, step: () => {} };
}
