/**
 * Difficulty (MVP-MATCH-04). Pure data, no imports: the web app reads it without pulling in the
 * sim. Difficulty only changes the speed and accuracy of the AI and how fast Annoyance grows;
 * it never gives an AI extra information (AGENTS.md rule 3).
 */
export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export interface DifficultyParams {
  /** Median reaction time of the human AI, milliseconds. */
  readonly humanReactionMs: number;
  /** Aim noise of the human AI, metres. */
  readonly humanAimNoiseM: number;
  /** Multiplier on Annoyance gains only (never on the decay). */
  readonly annoyanceGain: number;
  /** Fly AI dodge reaction range, milliseconds [min, max]. */
  readonly flyReactionMs: readonly [number, number];
  /** How long the fly AI remembers which side the human likes to strike, seconds (0: never). */
  readonly flyMemorySeconds: number;
  /** Chance of a risky pass in front of an awake human on each approach. */
  readonly flyPassChance: number;
  /** Offset along the gaze when buzzing an ear. Negative approaches from behind. */
  readonly flyEarOffset: number;
  /** How long to stay sheltered when the human is still a threat. */
  readonly flyShelterSeconds: number;
}

/** The proposed numbers of MVP-MATCH-04; tuned in M7. */
export const DIFFICULTY_PARAMS: Readonly<Record<Difficulty, DifficultyParams>> = {
  easy: {
    humanReactionMs: 450,
    humanAimNoiseM: 0.06,
    annoyanceGain: 0.8,
    flyReactionMs: [150, 260],
    flyMemorySeconds: 0,
    flyPassChance: 0.9,
    flyEarOffset: 0.12,
    flyShelterSeconds: 4,
  },
  normal: {
    humanReactionMs: 300,
    humanAimNoiseM: 0.03,
    annoyanceGain: 1.0,
    flyReactionMs: [90, 180],
    flyMemorySeconds: 60,
    flyPassChance: 0.4,
    flyEarOffset: 0.112,
    flyShelterSeconds: 4,
  },
  hard: {
    humanReactionMs: 220,
    humanAimNoiseM: 0.015,
    annoyanceGain: 1.2,
    flyReactionMs: [60, 120],
    flyMemorySeconds: 120,
    flyPassChance: 0.03,
    flyEarOffset: -0.11,
    flyShelterSeconds: 10,
  },
};

/** Hard floors for the median human reaction (Gate 1): Normal 250 ms, Hard 180 ms. */
export const HUMAN_REACTION_FLOOR_MS: Readonly<Record<Difficulty, number>> = {
  easy: 250,
  normal: 250,
  hard: 180,
};

export function isDifficulty(v: unknown): v is Difficulty {
  return typeof v === 'string' && (DIFFICULTIES as readonly string[]).includes(v);
}

/** Params of a difficulty with the reaction floor enforced, so tuning can never go below it. */
export function difficultyParams(d: Difficulty): DifficultyParams {
  const p = DIFFICULTY_PARAMS[d];
  const floor = HUMAN_REACTION_FLOOR_MS[d];
  return p.humanReactionMs >= floor ? p : { ...p, humanReactionMs: floor };
}

/** Annoyance gain after the difficulty factor; a loss (negative) is left alone. */
export function scaleAnnoyance(delta: number, d: Difficulty): number {
  return delta > 0 ? delta * difficultyParams(d).annoyanceGain : delta;
}
