import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIM_HZ } from '../../../packages/core/src/index.ts';
import { difficultyParams } from '../../../packages/sim/src/index.ts';
import { checkRelease } from './release.ts';
import {
  balanceAllDifficulties,
  balanceVerdict,
  checkDeterminism,
  checkStability,
  defaultFactory,
  runBatch,
  runBotMatch,
  summarize,
  type BatchSummary,
  type Difficulty,
  type MatchFactory,
  type PlayerRole,
} from './runner.ts';
import { mean, percentile, wilson95 } from './stats.ts';

describe('stats', () => {
  it('computes mean and nearest-rank percentiles', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5], 100)).toBe(5);
    expect(percentile([], 99)).toBe(0);
  });

  it('gives a Wilson interval that contains the rate and narrows with n', () => {
    const small = wilson95(5, 10);
    const big = wilson95(250, 500);
    expect(small.lo).toBeLessThan(0.5);
    expect(small.hi).toBeGreaterThan(0.5);
    expect(big.hi - big.lo).toBeLessThan(small.hi - small.lo);
    expect(wilson95(0, 0)).toEqual({ lo: 0, hi: 1 });
  });
});

describe('bot match runner (MVP-MATCH-04 tooling)', () => {
  it('drives both bots and acknowledges Rage on the next tick without a video host', async () => {
    const sim = await defaultFactory(11, 1, 'hard');
    while (sim.match?.state.phase === 'countdown') sim.step();
    sim.world.events.push({ type: 'RageEntered', human: 0, tick: sim.world.tick });
    const result = await runBotMatch(11, { durationSeconds: 1, factory: async () => sim });
    expect(sim.ai?.humanAi.brain(0)).toBeDefined();
    expect(sim.ai?.flyAi.brain(1)).toBeDefined();
    expect(sim.summary()?.difficulty).toBe('hard');
    expect(result.eventCounts['RageStarted']).toBe(1);
    expect(result.ticks).toBe(SIM_HZ + 1);
    expect(result.reason).toBe('timeout');
  });

  it('returns identical seeds, events, outcomes and hashes with parallel workers', async () => {
    const options = { durationSeconds: 1 };
    const serial = await runBatch(3, 0xffff_ffff, options);
    const parallel = await runBatch(3, 0xffff_ffff, { ...options, workers: 2 });
    expect(parallel).toEqual(serial);
    const balance = await runBatch(3, 0xffff_ffff, {
      ...options,
      workers: 2,
      recordHistory: false,
    });
    expect(balance).toEqual(serial.map((result) => ({ ...result, finalHash: null })));
  });

  it('plays short AI-vs-AI matches to a result and counts them', async () => {
    const results = await runBatch(3, 11, { durationSeconds: 6 });
    for (const r of results) {
      expect(r.reason).not.toBe('error');
      expect(['human', 'fly']).toContain(r.winner);
      expect(r.ticks).toBeGreaterThan(0);
    }
    const s = summarize(results);
    expect(s.matches).toBe(3);
    expect(s.humanWins + s.flyWins + s.unfinished).toBe(3);
    expect(s.errors).toBe(0);
  });

  it('turns a throwing factory into an error result instead of crashing', async () => {
    const r = await runBotMatch(1, {
      factory: () => Promise.reject(new Error('boom')),
    });
    expect(r.reason).toBe('error');
    expect(r.error).toContain('boom');
    expect(summarize([r]).errors).toBe(1);
  });

  it('stops a match that never ends at the tick cap', async () => {
    const r = await runBotMatch(2, { durationSeconds: 600, maxTicks: 50 });
    expect(r.reason).toBe('cap');
    expect(r.ticks).toBe(50);
  });

  it('judges the 40% to 60% band with the confidence interval', () => {
    const base: BatchSummary = {
      matches: 200,
      humanWins: 100,
      flyWins: 100,
      unfinished: 0,
      errors: 0,
      humanWinRate: 0.5,
      humanWinCi95: wilson95(100, 200),
      meanSecondsPlayed: 0,
      eventTotals: {},
      firstError: undefined,
    };
    expect(balanceVerdict(base)).toBe('pass');
    expect(balanceVerdict({ ...base, humanWinRate: 0.9, humanWinCi95: wilson95(180, 200) })).toBe(
      'fail',
    );
    expect(balanceVerdict({ ...base, matches: 10, humanWinCi95: wilson95(5, 10) })).toBe(
      'inconclusive',
    );
    expect(balanceVerdict({ ...base, errors: 1 })).toBe('fail');
  });
});

describe('MVP-MATCH-04 difficulty sweep', () => {
  it('runs the same seeds on easy, normal and hard', async () => {
    const { rows } = await balanceAllDifficulties(2, 31, { durationSeconds: 5 });
    expect(rows.map((r) => r.difficulty)).toEqual(['easy', 'normal', 'hard']);
    for (const r of rows) expect(r.summary.matches).toBe(2);
  });

  it("a bot in the player's place keeps the Normal skill; its opponent follows the difficulty", async () => {
    // Aim noise of the first swat at a fly on the sleeping face: 1.2 (Irritated) x 2 (eyes closed).
    const firstNoise = async (difficulty: Difficulty, player?: PlayerRole): Promise<number> => {
      const sim = await defaultFactory(10, 180, difficulty, player);
      const strikes = sim.ai?.humanAi.brain(0)?.log.strikes ?? [];
      for (let i = 0; i < 60 * SIM_HZ && strikes.length === 0; i++) sim.step(false);
      return strikes[0]?.noise ?? NaN;
    };
    const of = (d: Difficulty): number => difficultyParams(d).humanAimNoiseM * 1.2 * 2;
    expect(await firstNoise('easy')).toBeCloseTo(of('easy'), 6);
    expect(await firstNoise('easy', 'fly')).toBeCloseTo(of('easy'), 6);
    expect(await firstNoise('easy', 'human')).toBeCloseTo(of('normal'), 6);
  });
});

describe('MVP-TECH-01 determinism harness', () => {
  it('gives one hash for the same seed and a different one for another seed', async () => {
    const same = await checkDeterminism(7, 3, { durationSeconds: 8 });
    expect(same.identical).toBe(true);
    const other = await runBotMatch(8, { durationSeconds: 8 });
    expect(other.finalHash).not.toBe(same.hashes[0]);
  });

  it('reports a mismatch when a factory is not deterministic', async () => {
    let n = 0;
    const flaky: MatchFactory = (seed, d, diff) => defaultFactory(seed + n++, d, diff);
    const r = await checkDeterminism(7, 2, { durationSeconds: 8, factory: flaky });
    expect(r.identical).toBe(false);
  });
});

describe('MVP-TECH-03 stability harness', () => {
  it('runs consecutive matches with no crash and no console error', async () => {
    const r = await checkStability(4, 21, { durationSeconds: 5 });
    expect(r.matches).toBe(4);
    expect(r.crashes).toBe(0);
    expect(r.consoleErrors).toBe(0);
  });
});

describe('MVP-REL-01 static release check', () => {
  it('ships a local share card, title and Vietnamese description in the web entry', () => {
    const web = new URL('../../../apps/web/', import.meta.url);
    const html = readFileSync(new URL('index.html', web), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    expect(title).toBeTruthy();
    expect(html).toContain(`property="og:title" content="${title}"`);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]*ruồi[^"]+"/);
    const card = html.match(/property="og:image"\s+content="(\.\/[^"]+)"/)?.[1];
    if (!card) throw new Error('Missing relative share image');
    expect(readFileSync(new URL('public/' + card, web), 'utf8')).toContain('<svg');
  });
  const good =
    '<!doctype html><html><head><title>HvF</title>' +
    '<meta name="description" content="A game">' +
    '<meta property="og:image" content="./share.png">' +
    '<script type="module" src="./assets/a.js"></script></head></html>';

  function build(html: string, extra: Record<string, string> = {}): string {
    const dir = mkdtempSync(join(tmpdir(), 'hvf-rel-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), html);
    writeFileSync(join(dir, 'assets', 'a.js'), 'console.log(1)');
    for (const [k, v] of Object.entries(extra)) writeFileSync(join(dir, k), v);
    return dir;
  }

  it('accepts a clean static build', () => {
    expect(checkRelease(build(good))).toEqual([]);
  });

  it('flags missing title, description, share image and absolute paths', () => {
    const bad = '<html><head><script src="/assets/a.js"></script></head></html>';
    const rules = checkRelease(build(bad)).map((i) => i.rule);
    expect(rules).toEqual(
      expect.arrayContaining(['title', 'description', 'share-image', 'relative-paths']),
    );
  });

  it('flags COOP/COEP dependence', () => {
    const rules = checkRelease(
      build(good, {
        _headers: '/*\n  Cross-Origin-Opener-Policy: same-origin',
        'b.js': 'new SharedArrayBuffer(8)',
      }),
    ).map((i) => i.rule);
    expect(rules.filter((r) => r === 'no-coop-coep').length).toBeGreaterThanOrEqual(2);
  });

  it('flags a missing index.html', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hvf-rel-'));
    expect(checkRelease(dir)[0]?.rule).toBe('single-folder');
  });
});
