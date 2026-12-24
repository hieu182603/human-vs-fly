import type { MatchSummary } from '@hvf/sim';
import type { ScoreBreakdown } from '@hvf/sim/rules';
import { highScoreKey, PRANKS, type PrankId, type PrankView, type SaveData } from '@hvf/sim/rules';

/**
 * What the result screen shows (MVP-FLOW-06), built from the sim's summary and nothing else, so
 * the score on screen is the score the sim computed.
 */
export interface ResultView {
  readonly won: boolean;
  readonly reason: 'kill' | 'timeout' | 'forfeit' | 'slept';
  readonly role: 'human' | 'fly';
  readonly score: ScoreBreakdown;
  readonly best: number;
  readonly newRecord: boolean;
  readonly stats: ReadonlyArray<{ readonly id: string; readonly value: number }>;
  readonly seed: number;
  /** This match's three pranks, each worth a star (MVP-MATCH-06). */
  readonly pranks: readonly ResultPrank[];
  /** Every prank of the game and how often it was done, this match included. */
  readonly album: readonly AlbumEntry[];
}

export interface ResultPrank extends PrankView {
  /** Done for the first time ever. */
  readonly isNew: boolean;
}

export interface AlbumEntry {
  readonly id: PrankId;
  readonly role: 'human' | 'fly';
  readonly target: number;
  readonly times: number;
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
  const done = new Set(
    summary.tricks[role].pranks.filter((p) => p.status === 'done').map((p) => p.id),
  );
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
    pranks: summary.tricks[role].pranks.map((p) => ({
      ...p,
      isNew: p.status === 'done' && !save.pranks[p.id],
    })),
    album: PRANKS.map(({ id, role: owner, target }) => ({
      id,
      role: owner,
      target,
      times: (save.pranks[id] ?? 0) + (done.has(id) ? 1 : 0),
    })),
  };
}
