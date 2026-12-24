import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@hvf/core';
import type { MatchSummary } from '@hvf/sim';
import {
  COMBO_POINTS,
  PRANKS,
  PRANK_POINTS,
  defaultSave,
  recordMatch,
  type PrankView,
  type TrickView,
} from '@hvf/sim/rules';
import { hasKey } from '../l10n/index.ts';
import { buildResultView } from './result-view.ts';
import { bannerOf, popOf, prankRows, prankText } from './tricks.ts';

const NO_COMBO = { level: 0, left: 0, points: 0, best: 0 };
const pranks: readonly PrankView[] = [
  { id: 'tour', progress: 4, target: 4, status: 'done' },
  { id: 'snack', progress: 1, target: 2, status: 'open' },
  { id: 'dodge', progress: 0, target: 1, status: 'open' },
];
const view: TrickView = { pranks, combo: NO_COMBO };

describe('MVP-MATCH-06 words for pranks and combos', () => {
  it('every prank, combo act and score line has a text with its numbers filled in', () => {
    for (const p of PRANKS) {
      expect(hasKey(`prank.${p.id}`), p.id).toBe(true);
      expect(prankText(p.id, p.target), p.id).not.toMatch(/[{}]/);
    }
    for (const role of ['human', 'fly'] as const)
      for (const action of Object.keys(COMBO_POINTS[role]))
        expect(hasKey(`pop.${role}.${action}`), `${role} ${action}`).toBe(true);
    for (const id of ['combo', 'pranks']) expect(hasKey(`score.part.${id}`)).toBe(true);
  });

  it('marks done, open and failed goals with a sign and a word, not with colour alone', () => {
    const rows = prankRows({
      ...view,
      pranks: [pranks[0], pranks[1], { ...pranks[2], id: 'tidy', status: 'failed' }] as PrankView[],
    });
    expect(new Set(rows.map((r) => r.mark)).size).toBe(3);
    expect(new Set(rows.map((r) => r.note)).size).toBe(3);
    expect(rows[1]?.note).toBe('1/2');
  });

  it('points small screens at the first open goal, and at none when all are decided', () => {
    expect(prankRows(view).map((r) => r.current)).toEqual([false, true, false]);
    const all = pranks.map((p) => ({ ...p, status: 'done' as const }));
    expect(prankRows({ ...view, pranks: all }).some((r) => r.current)).toBe(false);
  });

  it('shouts only for the player who did it', () => {
    const act: SimEvent = {
      type: 'ComboAct',
      tick: 1,
      role: 'fly',
      action: 'slap',
      level: 2,
      points: 200,
    };
    expect(popOf(act, 'fly')).toMatchObject({ points: '+200', level: 2 });
    expect(popOf(act, 'human')).toBeNull();
    const done: SimEvent = { type: 'PrankDone', tick: 1, role: 'fly', prank: 'tour' };
    expect(bannerOf(done, view, 'fly')).toContain(prankText('tour', 4));
    expect(bannerOf(done, view, 'fly')).toContain(String(PRANK_POINTS));
    expect(bannerOf(done, view, 'human')).toBeNull();
  });
});

describe('MVP-MATCH-06 result screen', () => {
  const summary = {
    seed: 7,
    difficulty: 'normal',
    durationSeconds: 300,
    result: { winner: 'fly', reason: 'timeout' },
    scores: { fly: { role: 'fly', lines: [], total: 900 } },
    stats: { swings: 1, misses: 1, nearMisses: 0, maxAnnoyance: 50, playTicks: 1200 },
    tricks: { fly: view, human: { pranks: [], combo: NO_COMBO } },
  } as unknown as MatchSummary;

  it('calls a prank new only the first time it is done', () => {
    const first = defaultSave();
    const before = buildResultView(summary, 'fly', first);
    expect(before.pranks.map((p) => p.isNew)).toEqual([true, false, false]);
    const { data } = recordMatch(first, {
      role: 'fly',
      difficulty: 'normal',
      durationSeconds: 300,
      won: true,
      score: 900,
      hits: 0,
      misses: 1,
      nearMisses: 0,
      playSeconds: 10,
      pranks: ['tour'],
    });
    expect(buildResultView(summary, 'fly', data).pranks[0]?.isNew).toBe(false);
  });

  it('counts this match in the album and lists every prank of the game', () => {
    const album = buildResultView(summary, 'fly', defaultSave()).album;
    expect(album).toHaveLength(PRANKS.length);
    expect(album.filter((a) => a.times > 0).map((a) => a.id)).toEqual(['tour']);
  });
});
