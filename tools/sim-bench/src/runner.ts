import { Worker } from 'node:worker_threads';
import { SIM_HZ } from '../../../packages/core/src/index.ts';
import { BEDROOM_GRAYBOX } from '../../../packages/maps/src/index.ts';
import {
  DIFFICULTIES,
  createMatch,
  planMatch,
  type Difficulty,
  type Simulation,
} from '../../../packages/sim/src/index.ts';

export { DIFFICULTIES, type Difficulty };
import { mean, percentile, wilson95 } from './stats.ts';

const gc = (globalThis as { gc?: () => void }).gc;

/** The side a bot plays in the player's place, with Normal skill whatever the difficulty (MVP-MATCH-04). */
export const PLAYER_ROLES = ['human', 'fly'] as const;
export type PlayerRole = (typeof PLAYER_ROLES)[number];

/** Builds one headless match (both roles AI) from a seed. Replace it to bench a difficulty. */
export type MatchFactory = (
  seed: number,
  durationSeconds: number,
  difficulty: Difficulty,
  player?: PlayerRole,
) => Promise<Simulation>;

/** Default factory: bedroom gray box, both agents AI, the real countdown and clock. */
export const defaultFactory: MatchFactory = async (seed, durationSeconds, difficulty, player) => {
  const plan = planMatch(seed, BEDROOM_GRAYBOX, 'none', durationSeconds, difficulty);
  return createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: plan.agents,
    config: plan.config,
    ai: { difficulty, ...(player ? { player } : {}) },
  });
};

export interface BotMatchResult {
  readonly seed: number;
  readonly winner: 'human' | 'fly' | 'none';
  readonly reason: string;
  /** 'kill', 'timeout', 'forfeit' (from the sim), or 'cap' and 'error' (from this harness). */
  /** Ticks simulated (countdown included). */
  readonly ticks: number;
  /** Seconds of the match clock used, 0 if it never started. */
  readonly secondsPlayed: number;
  /** Fold of every tick's state hash, or null for outcome-only balance runs. */
  readonly finalHash: number | null;
  readonly eventCounts: Readonly<Record<string, number>>;
  /** Wall-clock cost of Simulation.step() in milliseconds. */
  readonly stepMs: { readonly mean: number; readonly p99: number; readonly max: number };
  readonly error?: string;
}

export interface RunOptions {
  readonly durationSeconds?: number;
  /** AI difficulty (MVP-MATCH-04), of both sides unless `player` is set. Default normal. */
  readonly difficulty?: Difficulty;
  readonly player?: PlayerRole;
  readonly factory?: MatchFactory;
  /** Hard cap on ticks, a safety net against a match that never ends. */
  readonly maxTicks?: number;
  /** Time every step. Costs a little; off by default for pure outcome runs. */
  readonly timing?: boolean;
  /** Parallel batches only. Timing and custom factories always run on the calling thread. */
  readonly workers?: number;
  /** Skip replay recording and hashing for outcome-only balance runs. */
  readonly recordHistory?: boolean;
}

/** Plays one match to its end with whatever AI the factory wires. Never throws: errors are results. */
export async function runBotMatch(seed: number, opts: RunOptions = {}): Promise<BotMatchResult> {
  const duration = opts.durationSeconds ?? 180;
  const maxTicks = opts.maxTicks ?? Math.round((duration + 10) * SIM_HZ);
  const counts: Record<string, number> = {};
  const costs: number[] = [];
  let hash: number | null = opts.recordHistory === false ? null : 0x811c9dc5;
  let ticks = 0;
  let sim: Simulation | undefined;
  try {
    sim = await (opts.factory ?? defaultFactory)(
      seed,
      duration,
      opts.difficulty ?? 'normal',
      opts.player,
    );
    while (ticks < maxTicks && sim.match?.state.phase !== 'ended') {
      const t0 = opts.timing ? performance.now() : 0;
      const events = sim.step(opts.recordHistory);
      if (opts.timing) costs.push(performance.now() - t0);
      ticks++;
      // step() already recorded this hash, including the Rapier snapshot.
      if (hash !== null) {
        const tickHash = sim.history.at(sim.history.size - 1)?.stateHash ?? sim.hash();
        hash = Math.imul(hash ^ tickHash, 0x01000193) >>> 0;
      }
      // No player to watch a cinematic in a headless match.
      if (sim.match?.state.rage.phase === 'pending') sim.endCinematic();
      for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
    }
  } catch (err) {
    return {
      seed,
      winner: 'none',
      reason: 'error',
      ticks,
      secondsPlayed: 0,
      finalHash: hash,
      eventCounts: counts,
      stepMs: { mean: 0, p99: 0, max: 0 },
      error: err instanceof Error ? (err.stack ?? err.message) : String(err),
    };
  }
  const state = sim.match?.state;
  const result = state?.result;
  return {
    seed,
    winner: result?.winner ?? 'none',
    reason: result?.reason ?? 'cap',
    ticks,
    secondsPlayed: state ? duration - state.ticksLeft / SIM_HZ : 0,
    finalHash: hash,
    eventCounts: counts,
    stepMs: { mean: mean(costs), p99: percentile(costs, 99), max: Math.max(0, ...costs) },
  };
}

export interface BatchSummary {
  readonly matches: number;
  readonly humanWins: number;
  readonly flyWins: number;
  readonly unfinished: number;
  readonly errors: number;
  readonly humanWinRate: number;
  readonly humanWinCi95: { readonly lo: number; readonly hi: number };
  readonly meanSecondsPlayed: number;
  readonly eventTotals: Readonly<Record<string, number>>;
  readonly firstError: string | undefined;
}

export function summarize(results: readonly BotMatchResult[]): BatchSummary {
  const humanWins = results.filter((r) => r.winner === 'human').length;
  const flyWins = results.filter((r) => r.winner === 'fly').length;
  const errors = results.filter((r) => r.reason === 'error').length;
  const decided = humanWins + flyWins;
  const totals: Record<string, number> = {};
  for (const r of results)
    for (const [k, v] of Object.entries(r.eventCounts)) totals[k] = (totals[k] ?? 0) + v;
  return {
    matches: results.length,
    humanWins,
    flyWins,
    unfinished: results.length - decided,
    errors,
    humanWinRate: decided === 0 ? 0 : humanWins / decided,
    humanWinCi95: wilson95(humanWins, decided),
    meanSecondsPlayed: mean(results.map((r) => r.secondsPlayed)),
    eventTotals: totals,
    firstError: results.find((r) => r.error)?.error,
  };
}

/** Plays `count` matches, returning results in seed order even if workers finish out of order. */
export async function runBatch(
  count: number,
  baseSeed: number,
  opts: RunOptions = {},
  onMatch?: (r: BotMatchResult, i: number) => void,
): Promise<BotMatchResult[]> {
  const out: BotMatchResult[] = [];
  const workers = Math.min(count, Math.floor(opts.workers ?? 1));
  if (workers > 1 && !opts.factory && !opts.timing) {
    let completed = 0;
    await Promise.all(
      Array.from(
        { length: workers },
        (_, start) =>
          new Promise<void>((resolve, reject) => {
            const worker = new Worker(new URL('./balance-worker.ts', import.meta.url), {
              workerData: { start, count, workers, baseSeed, opts },
            });
            worker.on('message', (result: BotMatchResult) => {
              out[(result.seed - baseSeed) >>> 0] = result;
              onMatch?.(result, completed);
              completed++;
            });
            worker.on('error', reject);
            worker.on('exit', (code) =>
              code === 0 ? resolve() : reject(new Error(`Balance worker exited with code ${code}`)),
            );
          }),
      ),
    );
    if (completed !== count) throw new Error(`Expected ${count} results, got ${completed}`);
    return out;
  }
  for (let i = 0; i < count; i++) {
    const r = await runBotMatch((baseSeed + i) >>> 0, opts);
    out.push(r);
    onMatch?.(r, i);
  }
  return out;
}

/** MVP-MATCH-04 acceptance on Normal: each side wins 40% to 60%. Only decisive when the CI is tight. */
export function balanceVerdict(s: BatchSummary): 'pass' | 'fail' | 'inconclusive' {
  if (s.errors > 0 || s.matches - s.unfinished === 0) return 'fail';
  const { lo, hi } = s.humanWinCi95;
  if (lo >= 0.4 && hi <= 0.6) return 'pass';
  if (hi < 0.4 || lo > 0.6) return 'fail';
  return 'inconclusive';
}

export interface DifficultyRow {
  readonly difficulty: Difficulty;
  readonly summary: BatchSummary;
  readonly verdict: ReturnType<typeof balanceVerdict>;
}

/**
 * MVP-MATCH-04 acceptance over all three difficulties: the same seeds on each. `monotonic` is true
 * when the bot in the player's place (`opts.player`, the human by default) wins at least as often on
 * easy as on normal and on normal as on hard, and easy beats hard strictly, so an all-zero result
 * does not pass by tie.
 */
export async function balanceAllDifficulties(
  count: number,
  baseSeed: number,
  opts: RunOptions = {},
  onMatch?: (d: Difficulty, r: BotMatchResult, i: number) => void,
): Promise<{ rows: DifficultyRow[]; monotonic: boolean }> {
  const rows: DifficultyRow[] = [];
  for (const difficulty of DIFFICULTIES) {
    const results = await runBatch(count, baseSeed, { ...opts, difficulty }, (r, i) =>
      onMatch?.(difficulty, r, i),
    );
    const summary = summarize(results);
    rows.push({ difficulty, summary, verdict: balanceVerdict(summary) });
  }
  const rate = (d: Difficulty): number => {
    const s = rows.find((r) => r.difficulty === d)?.summary;
    return s ? (opts.player === 'fly' ? s.flyWins / s.matches : s.humanWinRate) : 0;
  };
  return {
    rows,
    monotonic:
      rate('easy') >= rate('normal') &&
      rate('normal') >= rate('hard') &&
      rate('easy') > rate('hard'),
  };
}

export interface DeterminismReport {
  readonly seed: number;
  readonly runs: number;
  readonly hashes: readonly number[];
  readonly identical: boolean;
}

/** MVP-TECH-01 / TECH-03: the same seed run `runs` times must give one single hash. */
export async function checkDeterminism(
  seed: number,
  runs: number,
  opts: RunOptions = {},
): Promise<DeterminismReport> {
  const hashes: number[] = [];
  for (let i = 0; i < runs; i++) {
    const result = await runBotMatch(seed, { ...opts, recordHistory: true });
    if (result.finalHash === null || result.error) throw new Error(result.error ?? 'Missing hash');
    hashes.push(result.finalHash);
  }
  return { seed, runs, hashes, identical: hashes.every((h) => h === hashes[0]) };
}

export interface StabilityReport {
  readonly matches: number;
  readonly crashes: number;
  readonly consoleErrors: number;
  readonly heapStartMb: number;
  readonly heapEndMb: number;
  readonly heapGrowthPct: number;
  readonly firstError: string | undefined;
}

/** MVP-TECH-03 headless half: N consecutive matches, 0 crash, 0 console error, heap growth. */
export async function checkStability(
  count: number,
  baseSeed: number,
  opts: RunOptions = {},
): Promise<StabilityReport> {
  let consoleErrors = 0;
  const realError = console.error;
  const realWarn = console.warn;
  console.error = (...a: unknown[]): void => {
    consoleErrors++;
    realError(...a);
  };
  console.warn = (...a: unknown[]): void => {
    consoleErrors++;
    realWarn(...a);
  };
  try {
    const mb = (): number => process.memoryUsage().heapUsed / 1024 / 1024;
    const results = await runBatch(Math.min(2, count), baseSeed, opts);
    // Warm up first so one-time allocations (WASM, JIT) do not count as a leak.
    gc?.();
    const start = mb();
    results.push(...(await runBatch(count - results.length, baseSeed + 2, opts)));
    gc?.();
    const end = mb();
    const crashes = results.filter((r) => r.reason === 'error').length;
    return {
      matches: results.length,
      crashes,
      consoleErrors,
      heapStartMb: start,
      heapEndMb: end,
      heapGrowthPct: start > 0 ? ((end - start) / start) * 100 : 0,
      firstError: results.find((r) => r.error)?.error,
    };
  } finally {
    console.error = realError;
    console.warn = realWarn;
  }
}
