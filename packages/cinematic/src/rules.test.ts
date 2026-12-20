import { describe, expect, it } from 'vitest';
import { SIM_HZ, type SimEvent } from '@hvf/core';
import {
  CinematicPlanner,
  RULE_COOLDOWN_TICKS,
  RULE_SECONDS,
  kindOf,
  type CinematicSettingValue,
} from './rules.ts';

const near = (tick: number): SimEvent => ({ type: 'NearMiss', tick, fly: 1, distanceM: 0.003 });
const fail = (tick: number): SimEvent => ({
  type: 'EpicFail',
  tick,
  human: 0,
  reason: 'self-slap',
});
const kill = (tick: number): SimEvent => ({
  type: 'HitConfirmed',
  tick,
  attacker: 0,
  victim: 1,
  rule: 'pinned',
});
const rage = (tick: number): SimEvent => ({ type: 'RageEntered', tick, human: 0 });
const planner = (setting: CinematicSettingValue = 'all', seconds = 300): CinematicPlanner =>
  new CinematicPlanner({ matchSeconds: seconds, setting });

describe('MVP-CINE-05 limits and settings', () => {
  it('maps events to cinematic kinds, ignores others', () => {
    expect(kindOf(kill(1))).toBe('kill-cam');
    expect(kindOf(near(1))).toBe('near-miss');
    expect(kindOf(fail(1))).toBe('epic-fail');
    expect(kindOf(rage(1))).toBe('rage');
    expect(kindOf({ type: 'MatchStarted', tick: 1 })).toBeNull();
    expect(planner().offer({ type: 'MatchStarted', tick: 1 })).toBeNull();
  });

  it('Near Miss and Epic Fail: one per 60 s each, independent of each other', () => {
    const p = planner();
    expect(p.offer(near(100))?.play?.kind).toBe('near-miss');
    expect(p.offer(near(100 + RULE_COOLDOWN_TICKS - 1))?.play).toBeNull();
    expect(p.offer(fail(200))?.play?.kind).toBe('epic-fail');
    expect(p.offer(near(100 + RULE_COOLDOWN_TICKS))?.play?.kind).toBe('near-miss');
  });

  it('total cinematic time stays within 10% of the match', () => {
    const p = planner('all', 180); // budget 18 s
    expect(p.budgetTicks).toBe(18 * SIM_HZ);
    let played = 0;
    for (let i = 0; i < 20; i++) {
      const tick = i * RULE_COOLDOWN_TICKS;
      for (const e of [near(tick), fail(tick)]) {
        const plan = p.offer(e)?.play;
        if (plan) played += plan.durationTicks;
      }
    }
    expect(played).toBeLessThanOrEqual(p.budgetTicks);
    expect(played).toBe(p.usedBudgetTicks);
    expect(played).toBeGreaterThan(0);
  });

  it('reserves the only Rage and terminal kill even after switching settings on the shortest match', () => {
    const p = planner('all', 180);
    const optional = p.offer(fail(100))?.play;
    expect(optional).toBeDefined();
    expect(p.offer(near(200))?.play).toBeNull();
    p.setSetting('off');
    expect(p.offer(kill(300))?.play).toBeNull();
    p.setSetting('all');
    expect(p.offer(near(500))?.play).toBeNull();
    const r = p.offer(rage(600))?.play;
    const k = p.offer(kill(700))?.play;
    expect(r?.kind).toBe('rage');
    expect(k?.kind).toBe('kill-cam');
    expect(p.usedBudgetTicks).toBe(
      (optional?.durationTicks ?? 0) + (r?.durationTicks ?? 0) + (k?.durationTicks ?? 0),
    );
    expect(p.usedBudgetTicks).toBeLessThanOrEqual(p.budgetTicks);
  });

  it('Kill Cam always plays and has no limit, even when the budget is spent', () => {
    const p = planner('all', 180);
    for (let i = 0; i < 20; i++) p.offer(near(i * RULE_COOLDOWN_TICKS));
    for (let i = 0; i < 5; i++) expect(p.offer(kill(i))?.play?.kind).toBe('kill-cam');
  });

  it('"Chỉ Kill Cam" plays only Kill Cam, "Tắt" plays nothing', () => {
    const k = planner('kill-cam');
    expect(k.offer(kill(1))?.play?.kind).toBe('kill-cam');
    expect(k.offer(near(1))?.play).toBeNull();
    expect(k.offer(fail(1))?.play).toBeNull();
    const off = planner('off');
    for (const e of [kill(1), near(1), fail(1)]) expect(off.offer(e)?.play).toBeNull();
  });
});

describe('MVP-CINE-04 Rage', () => {
  it('plays exactly once per match, at the first RageEntered', () => {
    const p = planner();
    const first = p.offer(rage(500));
    expect(first?.play).toMatchObject({ kind: 'rage', tick: 500 });
    expect(first?.play?.durationTicks).toBe(Math.round(RULE_SECONDS.rage * SIM_HZ));
    expect(first?.resumeRageNow).toBe(false);
    expect(p.offer(rage(9000))).toBeNull();
  });

  it('when cinematics are limited or off, the rage clock must start at once', () => {
    for (const s of ['kill-cam', 'off'] as const) {
      const d = planner(s).offer(rage(5));
      expect(d).toEqual({ play: null, resumeRageNow: true });
    }
  });

  it('is not held back by the Near Miss cooldown or by the budget', () => {
    const p = planner('all', 180);
    for (let i = 0; i < 20; i++) p.offer(near(i * RULE_COOLDOWN_TICKS));
    expect(p.offer(rage(100))?.play?.kind).toBe('rage');
  });
});
