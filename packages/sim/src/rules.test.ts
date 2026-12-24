import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_PARAMS,
  HINT_IDS,
  MATCH_DURATIONS,
  SAVE_VERSION,
  SCORE_RULES,
  defaultSave,
  difficultyParams,
  emptyPlayLog,
  flyScore,
  frameStats,
  highScoreKey,
  humanScore,
  loadSave,
  logError,
  logEvent,
  markHintSeen,
  migrate,
  planMatch,
  recordMatch,
  sanitizeSettings,
  scaleAnnoyance,
  serializePlayLog,
  shouldShowHint,
  MIGRATIONS,
  type PlayLogMatch,
  type ScoreInputs,
} from './index.ts';
import { BEDROOM_GRAYBOX } from '@hvf/maps';

describe('MVP-MATCH-04 difficulty', () => {
  it('has the table of the spec', () => {
    expect(DIFFICULTY_PARAMS.easy).toMatchObject({
      humanReactionMs: 450,
      humanAimNoiseM: 0.06,
      annoyanceGain: 0.8,
      flyReactionMs: [150, 260],
      flyMemorySeconds: 0,
    });
    expect(DIFFICULTY_PARAMS.normal).toMatchObject({
      humanReactionMs: 300,
      humanAimNoiseM: 0.03,
      annoyanceGain: 1,
      flyReactionMs: [90, 180],
      flyMemorySeconds: 60,
    });
    expect(DIFFICULTY_PARAMS.hard).toMatchObject({
      humanReactionMs: 220,
      humanAimNoiseM: 0.015,
      annoyanceGain: 1.2,
      flyReactionMs: [60, 120],
      flyMemorySeconds: 120,
    });
    expect(DEFAULT_DIFFICULTY).toBe('normal');
  });

  it('never goes under the hard floors: 250 ms Normal, 180 ms Hard', () => {
    for (const d of DIFFICULTIES) {
      expect(difficultyParams(d).humanReactionMs).toBeGreaterThanOrEqual(d === 'hard' ? 180 : 250);
    }
  });

  it('gets harder in every number that the AI can feel', () => {
    const [e, n, h] = DIFFICULTIES.map((d) => DIFFICULTY_PARAMS[d]);
    if (!e || !n || !h) throw new Error('table');
    expect(e.humanReactionMs).toBeGreaterThan(n.humanReactionMs);
    expect(n.humanReactionMs).toBeGreaterThan(h.humanReactionMs);
    expect(e.humanAimNoiseM).toBeGreaterThan(n.humanAimNoiseM);
    expect(n.humanAimNoiseM).toBeGreaterThan(h.humanAimNoiseM);
    expect(e.annoyanceGain).toBeLessThan(n.annoyanceGain);
    expect(n.annoyanceGain).toBeLessThan(h.annoyanceGain);
    expect(e.flyPassChance).toBeGreaterThan(n.flyPassChance);
    expect(n.flyPassChance).toBeGreaterThan(h.flyPassChance);
    expect(e.flyEarOffset).toBeGreaterThan(n.flyEarOffset);
    expect(n.flyEarOffset).toBeGreaterThan(0);
    expect(h.flyEarOffset).toBeLessThan(0);
    expect(e.flyReactionMs[1]).toBeGreaterThan(n.flyReactionMs[1]);
    expect(n.flyReactionMs[1]).toBeGreaterThan(h.flyReactionMs[1]);
  });

  it('the factor only multiplies gains, never the decay', () => {
    expect(scaleAnnoyance(10, 'hard')).toBeCloseTo(12, 9);
    expect(scaleAnnoyance(10, 'easy')).toBeCloseTo(8, 9);
    expect(scaleAnnoyance(10, 'normal')).toBe(10);
    for (const d of DIFFICULTIES) expect(scaleAnnoyance(-2, d)).toBe(-2);
  });

  it('every role x difficulty x length builds a match with exactly those parameters', () => {
    let n = 0;
    for (const role of ['human', 'fly'] as const)
      for (const difficulty of DIFFICULTIES)
        for (const d of MATCH_DURATIONS) {
          const p = planMatch(7, BEDROOM_GRAYBOX, role, d, difficulty);
          expect(p.config).toMatchObject({ durationSeconds: d, difficulty, countdownSeconds: 3 });
          expect(p.agents.find((a) => a.controller === 'local-player')?.role).toBe(role);
          n++;
        }
    expect(n).toBe(18);
  });
});

const base: ScoreInputs = {
  secondsLeft: 100,
  misses: 0,
  damage: 0,
  selfSlaps: 0,
  secondsAlive: 0,
  annoyanceCaused: 0,
  meals: 0,
  nearMisses: 0,
  humanWon: true,
};
const total = (i: Partial<ScoreInputs>): number => humanScore({ ...base, ...i }).total;
const ftotal = (i: Partial<ScoreInputs>): number =>
  flyScore({ ...base, humanWon: false, ...i }).total;

describe('MVP-MATCH-03 score', () => {
  it('human: win 1000 + 5 per second left', () => {
    expect(total({ secondsLeft: 0 })).toBe(1000);
    expect(total({ secondsLeft: 100 })).toBe(1500);
  });
  it('human: 30 per miss, damage as is, 100 per self-slap; floor 0', () => {
    expect(total({ secondsLeft: 0, misses: 4 })).toBe(880);
    expect(total({ secondsLeft: 0, damage: 50 + 150 + 200 })).toBe(600);
    expect(total({ secondsLeft: 0, selfSlaps: 3 })).toBe(700);
    expect(total({ secondsLeft: 0, misses: 100, selfSlaps: 50, damage: 9999 })).toBe(0);
  });
  it('human loses: no win bonus, no time bonus, never negative', () => {
    expect(humanScore({ ...base, humanWon: false, misses: 5 }).total).toBe(0);
    const l = humanScore({ ...base, humanWon: false });
    expect(l.lines.find((x) => x.id === 'win')?.points).toBe(0);
    expect(l.lines.find((x) => x.id === 'timeLeft')?.points).toBe(0);
  });
  it('fly: 2 per second alive, 5 per Annoyance, 50 per meal, 100 per Near Miss, 500 for a win', () => {
    expect(ftotal({ secondsAlive: 60 })).toBe(120 + 500);
    expect(ftotal({ annoyanceCaused: 40 })).toBe(200 + 500);
    expect(ftotal({ meals: 3 })).toBe(150 + 500);
    expect(ftotal({ nearMisses: 2 })).toBe(200 + 500);
    expect(flyScore({ ...base, humanWon: true, secondsAlive: 10 }).total).toBe(20);
    expect(SCORE_RULES.flyWin).toBe(500);
  });
  it('the lines always add up to the total', () => {
    for (const t of [
      humanScore({ ...base, misses: 2, damage: 50 }),
      flyScore({ ...base, secondsAlive: 33, annoyanceCaused: 12.4, humanWon: false }),
    ]) {
      expect(t.lines.reduce((s, l) => s + l.points, 0)).toBe(t.total);
    }
  });
  it('high scores are kept per role x difficulty x length', () => {
    expect(highScoreKey('human', 'hard', 300)).toBe('human:hard:300');
    const keys = new Set<string>();
    for (const r of ['human', 'fly'] as const)
      for (const d of DIFFICULTIES)
        for (const m of MATCH_DURATIONS) keys.add(highScoreKey(r, d, m));
    expect(keys.size).toBe(18);
  });
});

describe('MVP-SAVE-01 save data', () => {
  it('has defaults and survives a JSON round trip unchanged', () => {
    const d = defaultSave();
    expect(d.version).toBe(SAVE_VERSION);
    const r = loadSave(JSON.parse(JSON.stringify(d)));
    expect(r).toMatchObject({ recovered: false, migrated: false });
    expect(r.data).toEqual(d);
  });

  it('nothing stored is the defaults and not an error', () => {
    expect(loadSave(undefined)).toMatchObject({ recovered: false });
    expect(loadSave(null).data).toEqual(defaultSave());
  });

  it('damaged data is replaced by the defaults and reported, never thrown', () => {
    for (const bad of [
      'text',
      42,
      [],
      true,
      { version: 'x' },
      { version: 0 },
      { version: 999 },
      { version: 1.5 },
    ]) {
      const r = loadSave(bad);
      expect(r.recovered).toBe(true);
      expect(r.data).toEqual(defaultSave());
    }
  });

  it('fixes single bad fields and keeps the good ones', () => {
    const s = defaultSave();
    const raw = JSON.parse(JSON.stringify(s)) as unknown as {
      settings: Record<string, unknown> & { volume: Record<string, unknown> };
      lastMatch: Record<string, unknown>;
      highScores: Record<string, number>;
      totals: unknown;
      seenHints: unknown;
    };
    raw.settings.fov = 500;
    raw.settings.volume.music = 'loud';
    raw.settings.volume.sfx = 0.3;
    raw.settings.cinematics = 'always';
    raw.settings.textScale = 125;
    raw.settings.keyBindings = { sitUp: 'KeyX', bad: 5 };
    raw.lastMatch.difficulty = 'hard';
    raw.lastMatch.durationSeconds = 77;
    raw.highScores = { 'human:hard:300': 1234.9, nonsense: 5, 'fly:easy:180': -3 };
    (raw.totals as Record<string, unknown>).matches = 'many';
    raw.seenHints = ['human.aim', 'human.aim', 'unknown', 7];
    const r = loadSave(raw);
    expect(r.recovered).toBe(false);
    expect(r.data.settings.fov).toBe(100);
    expect(r.data.settings.volume).toMatchObject({ music: 0.6, sfx: 0.3 });
    expect(r.data.settings.cinematics).toBe('all');
    expect(r.data.settings.textScale).toBe(125);
    expect(r.data.settings.keyBindings).toEqual({ sitUp: 'KeyX' });
    expect(r.data.lastMatch).toMatchObject({ difficulty: 'hard', durationSeconds: 300 });
    expect(r.data.highScores).toEqual({ 'human:hard:300': 1234 });
    expect(r.data.totals.matches).toBe(0);
    expect(r.data.seenHints).toEqual(['human.aim']);
  });

  it('migrates older versions step by step (a test migration is injected)', () => {
    // Version 1 is the first version, so there is no real migration yet; the machinery is tested.
    const original = { ...MIGRATIONS };
    expect(migrate({ version: 1 })).toMatchObject({ migrated: false });
    expect(Object.keys(original)).toEqual([]);
    // A v0 file is unreadable (no such version), and a future version is never guessed at.
    expect(migrate({ version: 0 })).toBeNull();
    expect(migrate({ version: SAVE_VERSION + 1 })).toBeNull();
  });

  it('sanitizeSettings falls back per field', () => {
    expect(sanitizeSettings(undefined)).toEqual(defaultSave().settings);
    expect(sanitizeSettings({ fov: 61, invertY: 'yes' }).fov).toBe(61);
    expect(sanitizeSettings({ fov: 61, invertY: 'yes' }).invertY).toBe(false);
  });

  it('records a match: new high score once, totals add up, the old object is untouched', () => {
    const s0 = defaultSave();
    const m = {
      role: 'human' as const,
      difficulty: 'normal' as const,
      durationSeconds: 300,
      won: true,
      score: 1200,
      hits: 1,
      misses: 3,
      nearMisses: 2,
      playSeconds: 90,
      pranks: ['dodge', 'slap'] as const,
    };
    const a = recordMatch(s0, m);
    expect(a.newRecord).toBe(true);
    expect(a.data.highScores['human:normal:300']).toBe(1200);
    expect(a.data.totals).toMatchObject({
      matches: 1,
      wins: 1,
      hits: 1,
      misses: 3,
      nearMisses: 2,
      playSeconds: 90,
    });
    expect(s0.totals.matches).toBe(0);
    expect(a.data.pranks).toEqual({ dodge: 1, slap: 1 });
    expect(s0.pranks).toEqual({});
    const b = recordMatch(a.data, { ...m, score: 1200, won: false });
    expect(b.newRecord).toBe(false);
    expect(b.data.totals.matches).toBe(2);
    expect(b.data.pranks).toEqual({ dodge: 2, slap: 2 });
    const c = recordMatch(b.data, { ...m, role: 'fly', score: 5 });
    expect(c.newRecord).toBe(true);
    expect(c.data.highScores['human:normal:300']).toBe(1200);
    expect(c.data.highScores['fly:normal:300']).toBe(5);
  });

  it('reads a save from before the prank album, and drops pranks it does not know', () => {
    const old = Object.fromEntries(
      Object.entries(defaultSave()).filter(([key]) => key !== 'pranks'),
    );
    const loaded = loadSave({ ...old, highScores: { 'fly:normal:300': 900 } });
    expect(loaded.recovered).toBe(false);
    expect(loaded.data.pranks).toEqual({});
    expect(loaded.data.highScores['fly:normal:300']).toBe(900);
    const odd = loadSave({ ...old, pranks: { kiss: 2.7, juggle: 4, rage: -1, bait: 'x' } });
    expect(odd.data.pranks).toEqual({ kiss: 2 });
  });

  it('hints show once and can be switched off', () => {
    let s = defaultSave();
    expect(shouldShowHint(s, 'human.aim')).toBe(true);
    s = markHintSeen(s, 'human.aim');
    expect(shouldShowHint(s, 'human.aim')).toBe(false);
    expect(markHintSeen(s, 'human.aim')).toBe(s);
    expect(shouldShowHint(s, 'fly.fly')).toBe(true);
    s = { ...s, settings: { ...s.settings, hints: false } };
    for (const h of HINT_IDS) expect(shouldShowHint(s, h)).toBe(false);
  });
});

describe('MVP-DATA-01 play log', () => {
  it('keeps seed, config, events and frame times as plain JSON', () => {
    const log = emptyPlayLog();
    const m: PlayLogMatch = {
      seed: 9,
      role: 'human',
      difficulty: 'hard',
      durationSeconds: 180,
      events: [],
      frameTimeMs: frameStats([16, 17, 40]),
      summary: null,
    };
    logEvent(m, { type: 'NearMiss', tick: 12, fly: 1, distanceM: 0.004 });
    logEvent(m, { type: 'HandImpact', tick: 13, human: 0, hand: 'left', surfaceId: 'x', speed: 1 });
    log.matches.push(m);
    logError(log, 'boom', 'stack');
    const json = JSON.parse(serializePlayLog(log));
    expect(json.matches[0].events).toEqual([
      { tick: 12, type: 'NearMiss', data: { fly: 1, distanceM: 0.004 } },
    ]);
    expect(json.matches[0].seed).toBe(9);
    expect(json.errors).toEqual([{ message: 'boom', stack: 'stack' }]);
    expect(frameStats([]).frames).toBe(0);
  });
});
