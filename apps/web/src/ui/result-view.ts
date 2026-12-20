import type { MatchSummary } from '@hvf/sim';
import type { ScoreBreakdown } from '@hvf/sim/rules';
import { highScoreKey } from '@hvf/sim/rules';
import type { SaveData } from '@hvf/sim/rules';

/**
 * What the result screen shows (MVP-FLOW-06), built from the sim's summary and nothing else, so
 * the score on screen is the score the sim computed.
 */
export interface ResultView {
  readonly won: boolean;
  readonly reason: 'kill' | 'timeout' | 'forfeit';
  readonly role: 'human' | 'fly';
  readonly score: ScoreBreakdown;
  readonly best: number;
  readonly newRecord: boolean;
  readonly stats: ReadonlyArray<{ readonly id: string; readonly value: number }>;
  readonly seed: number;
}

/** `save` is the save from before this match, so the record check compares with the old best. */
export function buildResultView(
  summary: MatchSummary,
  role: 'human' | 'fly',
  save: SaveData,
): ResultView {
  const score = summary.scores[role];
  const key = highScoreKey(role, summary.difficulty, summary.durationSeconds);
  const old = save.highScores[key] ?? 0;
  const s = summary.stats;
  const hz = 120;
  return {
    won: summary.result.winner === role,
    reason: summary.result.reason,
    role,
    score,
    best: Math.max(old, score.total),
    newRecord: score.total > old,
    stats: [
      { id: 'swings', value: s.swings },
      { id: 'misses', value: s.misses },
      { id: 'nearMisses', value: s.nearMisses },
      { id: 'maxAnnoyance', value: Math.round(s.maxAnnoyance) },
      { id: 'aliveSeconds', value: Math.floor(s.playTicks / hz) },
    ],
    seed: summary.seed,
  };
}
