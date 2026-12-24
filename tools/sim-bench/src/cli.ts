import { availableParallelism } from 'node:os';
import { DEFAULT_MATCH_SECONDS } from '../../../packages/sim/src/index.ts';
import {
  DIFFICULTIES,
  PLAYER_ROLES,
  balanceAllDifficulties,
  balanceVerdict,
  checkDeterminism,
  checkStability,
  runBatch,
  summarize,
  type Difficulty,
  type PlayerRole,
} from './runner.ts';
import { formatBalance, formatPerf } from './report.ts';

const USAGE = `Usage: node tools/sim-bench/src/cli.ts <command> [--matches N] [--seed S] [--duration SEC] [--difficulty easy|normal|hard|all]
  balance      N bot matches (both roles AI), win rates with 95% CI (MVP-MATCH-04)
               --player human|fly: that side stands in for the player at Normal skill, only its
               opponent follows the difficulty; left out, both sides follow it
               --workers N sets parallel matches (default up to 8; use 1 to run serially)
  perf         tick cost of the sim over N matches (MVP-PERF-01, Node only)
  determinism  same seed N times must give one hash (MVP-TECH-01/03)
  stability    N consecutive matches: crashes, console errors, heap growth (MVP-TECH-03)
Defaults: --matches 20 --seed 1 --duration ${DEFAULT_MATCH_SECONDS} (the game's own) --difficulty normal (balance: all runs the three). Run with: node --expose-gc ... for exact heap numbers.`;

function flag(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const v = i < 0 ? undefined : Number(process.argv[i + 1]);
  return v === undefined || !Number.isFinite(v) ? fallback : v;
}

const cmd = process.argv[2];
const matches = flag('matches', 20);
const seed = flag('seed', 1);
const durationSeconds = flag('duration', DEFAULT_MATCH_SECONDS);
const diffArg = process.argv[process.argv.indexOf('--difficulty') + 1];
const difficulty: Difficulty = (DIFFICULTIES as readonly string[]).includes(diffArg ?? '')
  ? (diffArg as Difficulty)
  : 'normal';
const player = PLAYER_ROLES.find(
  (r): r is PlayerRole => r === process.argv[process.argv.indexOf('--player') + 1],
);
const progress = (_r: unknown, i: number): void => {
  if ((i + 1) % 10 === 0) console.error(`  ... ${i + 1}/${matches}`);
};

if (cmd === 'balance') {
  const workers = Math.max(1, Math.min(availableParallelism(), flag('workers', 8)));
  const options = { durationSeconds, workers, recordHistory: false, ...(player ? { player } : {}) };
  if (diffArg === 'all') {
    const { rows, monotonic } = await balanceAllDifficulties(matches, seed, options, (_d, r, i) =>
      progress(r, i),
    );
    for (const r of rows) console.log(formatBalance(r.difficulty, r.summary, r.verdict));
    console.log(
      `The ${player ?? 'human'} bot wins easy >= normal >= hard and easy > hard: ${monotonic ? 'yes' : 'NO'}`,
    );
    process.exit(rows.some((r) => r.summary.errors > 0) ? 1 : 0);
  }
  const results = await runBatch(matches, seed, { ...options, difficulty }, progress);
  const s = summarize(results);
  console.log(formatBalance(difficulty, s, balanceVerdict(s)));
  if (s.firstError) console.error(s.firstError);
  process.exit(s.errors > 0 ? 1 : 0);
} else if (cmd === 'perf') {
  const results = await runBatch(
    matches,
    seed,
    { durationSeconds, difficulty, timing: true },
    progress,
  );
  console.log(formatPerf(results));
} else if (cmd === 'determinism') {
  const r = await checkDeterminism(seed, matches, { durationSeconds, difficulty });
  console.log(
    `Determinism seed ${seed}: ${r.runs} runs, hashes ${[...new Set(r.hashes)].join(', ')}`,
  );
  console.log(r.identical ? '  identical: OK' : '  MISMATCH');
  process.exit(r.identical ? 0 : 1);
} else if (cmd === 'stability') {
  const r = await checkStability(matches, seed, { durationSeconds, difficulty });
  console.log(
    `Stability: ${r.matches} matches, ${r.crashes} crashes, ${r.consoleErrors} console errors, heap ${r.heapStartMb.toFixed(1)} -> ${r.heapEndMb.toFixed(1)} MB (${r.heapGrowthPct.toFixed(1)}%)`,
  );
  if (r.firstError) console.error(r.firstError);
  process.exit(r.crashes + r.consoleErrors > 0 ? 1 : 0);
} else {
  console.error(USAGE);
  process.exit(2);
}
