import { AI_TICK_DIVISOR, type Command, type SimSystem } from '@hvf/core';
import type { PerceptionSnapshot } from '@hvf/perception';

/**
 * Human AI (TDD 3.7, GDD 2.4). Reads only PerceptionSnapshot, writes only Command.
 * The Emotion Model maps Annoyance 0..100 to five levels; each level changes behaviour parameters.
 */
export const EMOTION_LEVELS = ['calm', 'irritated', 'annoyed', 'angry', 'rage'] as const;
export type EmotionLevel = (typeof EMOTION_LEVELS)[number];

/** Lower bound of each level, from the GDD 2.4 table. */
export const EMOTION_THRESHOLDS: Record<EmotionLevel, number> = {
  calm: 0,
  irritated: 20,
  annoyed: 40,
  angry: 60,
  rage: 80,
};

export function annoyanceToLevel(annoyance: number): EmotionLevel {
  const a = annoyance < 0 ? 0 : annoyance > 100 ? 100 : annoyance;
  let level: EmotionLevel = 'calm';
  for (const l of EMOTION_LEVELS) if (a >= EMOTION_THRESHOLDS[l]) level = l;
  return level;
}

/**
 * High-level states (TDD 3.7). The first four come from the bedroom MVP map (GDD 2.12): the human
 * starts asleep and only hears and feels until the light is on.
 */
export const HUMAN_AI_STATES = [
  'asleep',
  'drowsy',
  'switching-light-on',
  'sitting-up',
  'own-business',
  'watching',
  'lurking',
  'chasing',
  'giving-up',
] as const;
export type HumanAiState = (typeof HUMAN_AI_STATES)[number];

/** A brain decides from perception alone. */
export interface HumanBrain {
  think(perception: PerceptionSnapshot): Command;
}

/** AI system, every AI_TICK_DIVISOR ticks. STUB: behaviour arrives in M3. */
export function createHumanAiSystem(): SimSystem {
  return { id: 'ai-human', phase: 'ai', tickDivisor: AI_TICK_DIVISOR, step: () => {} };
}
