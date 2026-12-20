import type { BatchSummary, BotMatchResult } from './runner.ts';
import { mean, percentile } from './stats.ts';

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

export function formatBalance(label: string, s: BatchSummary, verdict: string): string {
  return [
    `Balance ${label}: ${s.matches} matches, ${s.errors} errors, ${s.unfinished} unfinished`,
    `  human wins ${s.humanWins}, fly wins ${s.flyWins}`,
    `  human win rate ${pct(s.humanWinRate)} (95% CI ${pct(s.humanWinCi95.lo)} to ${pct(s.humanWinCi95.hi)})`,
    `  mean match clock used ${s.meanSecondsPlayed.toFixed(1)} s`,
    `  MVP-MATCH-04 Normal band 40% to 60%: ${verdict}`,
    `  events: ${
      Object.entries(s.eventTotals)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}=${v}`)
        .join(' ') || 'none'
    }`,
  ].join('\n');
}

/** Budget for the sim on one 120 Hz tick; a 60 fps frame runs two ticks, so keep far below 8.33 ms. */
export const TICK_BUDGET_MS = 8.33 / 4;

export function formatPerf(results: readonly BotMatchResult[]): string {
  const ticks = results.reduce((s, r) => s + r.ticks, 0);
  const means = results.map((r) => r.stepMs.mean);
  const p99s = results.map((r) => r.stepMs.p99);
  const maxes = results.map((r) => r.stepMs.max);
  const worstP99 = percentile(p99s, 100);
  return [
    `Tick cost over ${results.length} matches, ${ticks} ticks`,
    `  mean ${mean(means).toFixed(3)} ms, worst per-match p99 ${worstP99.toFixed(3)} ms, max ${percentile(maxes, 100).toFixed(3)} ms`,
    `  budget for the sim in a 120 Hz tick: ${TICK_BUDGET_MS.toFixed(2)} ms (a quarter of 8.33 ms): ${worstP99 <= TICK_BUDGET_MS ? 'within' : 'OVER'}`,
    '  This is Node on this machine, not the target laptop or phone: MVP-PERF-01/02 still need a real device.',
  ].join('\n');
}
