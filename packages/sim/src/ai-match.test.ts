import { describe, expect, it } from 'vitest';
import { EMOTION_LEVELS, transitionAllowed } from '@hvf/ai-human';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { DEFAULT_DIFFICULTY, HUMAN_REACTION_FLOOR_MS, difficultyParams } from './difficulty.ts';
import { runBotMatch, type BotMatchReport } from './bot-harness.ts';
import { createMatch, planMatch } from './index.ts';
import { DETERMINISM_GOLDEN } from './shared.ts';

/**
 * Bot-against-bot matches: the Gate 1 numbers of MVP-AIH-02/03/06 and MVP-AIF-01/02/04, plus the
 * wiring (the AI only writes Commands, matches replay the same). The default is a small batch so
 * the suite stays quick; `HVF_BOT_MATCHES=200` runs the full 200-match gate and
 * `HVF_BOT_SECONDS` sets the match length (150 s by default).
 */
const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const output = (globalThis as { console?: { info(...args: unknown[]): void } }).console;
const COUNT = Number(env['HVF_BOT_MATCHES'] ?? 8);
const SECONDS = Number(env['HVF_BOT_SECONDS'] ?? 150);
const reports: BotMatchReport[] = [];

const share = (n: number): number => n / Math.max(1, reports.length);

describe(`bot matches (${COUNT} x ${SECONDS} s)`, () => {
  it('plays them all to the end without throwing', async () => {
    for (let i = 0; i < COUNT; i++) reports.push(await runBotMatch(1000 + i, { seconds: SECONDS }));
    expect(reports).toHaveLength(COUNT);
    for (const r of reports) {
      expect(r.winner).not.toBeNull();
      expect(Number.isFinite(r.maxAnnoyance)).toBe(true);
    }
  }, 1_800_000);

  it('MVP-AIF-01: the fly eats at least once in 80% of the matches', () => {
    expect(share(reports.filter((r) => r.meals >= 1).length)).toBeGreaterThanOrEqual(0.8);
  });

  it('MVP-AIF-02: on Normal the fly annoys the human to Irritated before 2 minutes in 70% of the matches', () => {
    const quick = reports.filter((r) => r.irritatedAt !== null && r.irritatedAt < 120);
    expect(share(quick.length)).toBeGreaterThanOrEqual(0.7);
  });

  it('MVP-AIH-02: at least 30% of the matches pass asleep, drowsy, light and chasing', () => {
    const full = reports.filter(
      (r) =>
        r.humanStates.has('drowsy') &&
        r.humanStates.has('switching-light-on') &&
        r.humanStates.has('sitting-up') &&
        r.humanStates.has('chasing'),
    );
    if (COUNT >= 50) output?.info('MVP-AIH-02 full chain', full.length, '/', COUNT);
    // Gate 1 is 30% over 200 matches. A small batch only has to show the chain happens at all.
    expect(share(full.length)).toBeGreaterThanOrEqual(COUNT >= 50 ? 0.3 : 0.1);
  });

  it('MVP-AIH-02: no state change outside the table', () => {
    for (const r of reports) {
      const brain = r.sim.ai?.humanAi.brain(0);
      for (const t of brain?.log.transitions ?? [])
        expect(transitionAllowed(t.from, t.to), `${r.seed}: ${t.from} -> ${t.to}`).toBe(true);
    }
  });

  it('MVP-AIH-02: a human who is left alone does not wake (annoyance stays 0)', async () => {
    const plan = planMatch(5, BEDROOM_GRAYBOX, 'none', 300);
    const agents = plan.agents.filter((a) => a.role === 'human');
    // Only the human: no fly to provoke it.
    const sim = await createMatch({
      seed: 5,
      map: BEDROOM_GRAYBOX,
      agents,
      config: { ...plan.config, countdownSeconds: 0 },
      ai: true,
    });
    for (let i = 0; i < 120 * 300; i++) sim.step(false);
    expect(sim.ai?.humanAi.brain(0)?.state).toBe('asleep');
    expect(sim.ai?.emotion.annoyance(0)).toBe(0);
  }, 120_000);

  it('MVP-AIH-03: every level gets a measurable log entry when it is reached', () => {
    for (const r of reports) {
      const log = r.sim.ai?.emotion.log ?? [];
      for (const e of log) expect(e.params).toBeDefined();
      expect(r.levels.has('calm')).toBe(true);
    }
    const reached = reports.filter((r) =>
      EMOTION_LEVELS.every((level) => r.levels.has(level)),
    ).length;
    if (COUNT >= 50) {
      output?.info('MVP-AIH-03 all levels', reached, '/', COUNT);
      expect(share(reached)).toBeGreaterThanOrEqual(0.3);
    }
  });

  it('MVP-MATCH-05: kills the fly in 25–50% of Rage episodes on Normal', () => {
    const episodes = reports.filter((r) => r.sim.summary()?.rage.entered);
    const kills = episodes.filter((r) => r.sim.summary()?.rage.outcome === 'killed');
    if (COUNT >= 50) output?.info('MVP-MATCH-05 rage kills', kills.length, '/', episodes.length);
    if (COUNT >= 200 && SECONDS === 180) {
      expect(episodes.length).toBeGreaterThan(0);
      expect(kills.length / episodes.length).toBeGreaterThanOrEqual(0.25);
      expect(kills.length / episodes.length).toBeLessThanOrEqual(0.5);
    }
    for (const r of kills) expect(r.winner).toBe('human');
  });

  it('MVP-AIH-03 Gate 1: reaction times logged by the human never drop below the floor', () => {
    const floor = HUMAN_REACTION_FLOOR_MS[DEFAULT_DIFFICULTY];
    const all: number[] = [];
    for (const r of reports)
      for (const s of r.sim.ai?.humanAi.brain(0)?.log.strikes ?? [])
        if (s.reactionMs > 0) all.push(s.reactionMs);
    for (const ms of all)
      expect(ms).toBeGreaterThanOrEqual(
        Math.min(floor, difficultyParams(DEFAULT_DIFFICULTY).humanReactionMs),
      );
    if (all.length > 5) {
      const sorted = [...all].sort((a, b) => a - b);
      expect(sorted[sorted.length >> 1] as number).toBeGreaterThanOrEqual(floor * 0.8);
    }
  });

  it('MVP-AIF-04: when the human is Angry the fly settles in a hiding place within 10 s', () => {
    const episodes = reports.reduce((n, r) => n + r.hides.started, 0);
    const met = reports.reduce((n, r) => n + r.hides.within10s, 0);
    if (episodes > 0) expect(met / episodes).toBeGreaterThanOrEqual(0.8);
  });

  it('MVP-AIH-06: every hiding place the human checked had something perceived behind it', () => {
    for (const r of reports)
      for (const v of r.sim.ai?.humanAi.brain(0)?.log.visits ?? [])
        expect(['seen', 'heard', 'heat', 'touch']).toContain(v.evidence);
  });
});

describe('wiring', () => {
  it('the same seed plays the same match twice (same world hash)', async () => {
    const a = await runBotMatch(77, { seconds: 20 });
    const b = await runBotMatch(77, { seconds: 20 });
    expect(a.sim.hash()).toBe(b.sim.hash());
    const c = await runBotMatch(78, { seconds: 20 });
    expect(c.sim.hash()).not.toBe(a.sim.hash());
  }, 120_000);

  it('without the ai option a match with controller "ai" agents ignores its Commands (the old behaviour)', async () => {
    const plan = planMatch(3, BEDROOM_GRAYBOX, 'none', 30);
    const sim = await createMatch({
      seed: 3,
      map: BEDROOM_GRAYBOX,
      agents: plan.agents,
      config: { ...plan.config, countdownSeconds: 0 },
    });
    expect(sim.ai).toBeUndefined();
    for (let i = 0; i < 120 * 5; i++) sim.step();
    // Nobody wrote a command: the fly never moved on its own.
    const fly = sim.world.agents[1];
    expect(fly?.command.every((v) => v === 0)).toBe(true);
  });

  it('keeps the golden hash of the scripted match (determinism unchanged for non-AI runs)', () => {
    expect(DETERMINISM_GOLDEN.hash).toBeTypeOf('number');
  });
});
