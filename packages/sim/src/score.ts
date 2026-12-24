import { SIM_HZ } from '@hvf/core';
import type { Difficulty } from './difficulty.ts';
import { PRANK_POINTS, type TrickPoints } from './pranks.ts';

/**
 * Score (MVP-MATCH-03). Proposed formulas, tuned in M7. Every component is kept so the result
 * screen can show them and its sum always equals the total.
 */
export const SCORE_RULES = {
  humanWin: 1000,
  humanPerSecondLeft: 5,
  humanPerMiss: 30,
  humanPerSelfSlap: 100,
  flyPerSecondAlive: 2,
  flyPerAnnoyance: 5,
  flyPerMeal: 50,
  flyPerNearMiss: 100,
  flyWin: 500,
} as const;

export interface ScoreInputs {
  /** Seconds left on the match clock when the match ended (human win bonus). */
  readonly secondsLeft: number;
  readonly misses: number;
  /** Sum of PropBroken damage values (glass 50, lamp 150, phone 200). */
  readonly damage: number;
  readonly selfSlaps: number;
  /** Whole seconds the fly lived on the match clock. */
  readonly secondsAlive: number;
  /** Total Annoyance the fly caused (sum of positive changes). */
  readonly annoyanceCaused: number;
  readonly meals: number;
  readonly nearMisses: number;
  readonly humanWon: boolean;
}

export interface ScoreLine {
  /** Key into the score-part names of vi.json (`score.part.<id>`). */
  readonly id: string;
  /** Signed points: bonuses positive, penalties negative. */
  readonly points: number;
  /** How many of the thing (misses, meals, seconds...) the line is for. */
  readonly count: number;
}

export interface ScoreBreakdown {
  readonly role: 'human' | 'fly';
  readonly lines: readonly ScoreLine[];
  /** Sum of lines, never below 0. */
  readonly total: number;
}

const R = SCORE_RULES;
const NO_TRICKS: TrickPoints = { combo: 0, best: 0, pranks: 0 };

/** MVP-MATCH-06: the same two lines for both roles. */
function trickLines(t: TrickPoints): ScoreLine[] {
  return [
    { id: 'combo', points: t.combo, count: t.best },
    { id: 'pranks', points: PRANK_POINTS * t.pranks, count: t.pranks },
  ];
}

/** Whole points: the formulas are exact on integers, Annoyance is rounded once at the end. */
export function humanScore(i: ScoreInputs, tricks = NO_TRICKS): ScoreBreakdown {
  const lines: ScoreLine[] = [
    { id: 'win', points: i.humanWon ? R.humanWin : 0, count: i.humanWon ? 1 : 0 },
    {
      id: 'timeLeft',
      points: i.humanWon ? R.humanPerSecondLeft * i.secondsLeft : 0,
      count: i.humanWon ? i.secondsLeft : 0,
    },
    { id: 'misses', points: -R.humanPerMiss * i.misses, count: i.misses },
    { id: 'damage', points: -i.damage, count: i.damage },
    { id: 'selfSlaps', points: -R.humanPerSelfSlap * i.selfSlaps, count: i.selfSlaps },
    ...trickLines(tricks),
  ];
  return { role: 'human', lines, total: Math.max(0, sum(lines)) };
}

export function flyScore(i: ScoreInputs, tricks = NO_TRICKS): ScoreBreakdown {
  const lines: ScoreLine[] = [
    { id: 'alive', points: R.flyPerSecondAlive * i.secondsAlive, count: i.secondsAlive },
    {
      id: 'annoyance',
      points: Math.round(R.flyPerAnnoyance * i.annoyanceCaused),
      count: Math.round(i.annoyanceCaused),
    },
    { id: 'meals', points: R.flyPerMeal * i.meals, count: i.meals },
    { id: 'nearMisses', points: R.flyPerNearMiss * i.nearMisses, count: i.nearMisses },
    ...trickLines(tricks),
    { id: 'win', points: i.humanWon ? 0 : R.flyWin, count: i.humanWon ? 0 : 1 },
  ];
  return { role: 'fly', lines, total: Math.max(0, sum(lines)) };
}

function sum(lines: readonly ScoreLine[]): number {
  let s = 0;
  for (const l of lines) s += l.points;
  return s;
}

/** Ticks to whole seconds, rounding down (a started second does not count). */
export function wholeSeconds(ticks: number): number {
  return Math.floor(ticks / SIM_HZ);
}

/** High scores are kept per role x difficulty x length (MVP-MATCH-03). */
export function highScoreKey(
  role: 'human' | 'fly',
  difficulty: Difficulty,
  durationSeconds: number,
): string {
  return `${role}:${difficulty}:${durationSeconds}`;
}
