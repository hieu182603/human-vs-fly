import { describe, expect, it } from 'vitest';
import { SIM_HZ, type SimEvent } from '@hvf/core';
import { headBoxId } from '@hvf/hands';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { runBotMatch } from './bot-harness.ts';
import {
  COMBO_POINTS,
  COMBO_RULES,
  PRANKS,
  PRANK_POINTS,
  createMatch,
  createTrickTracker,
  drawPranks,
  flyScore,
  humanScore,
  planMatch,
  trickPoints,
  type PrankId,
  type PrankStats,
  type TrickTracker,
} from './index.ts';

const NONE: PrankStats = {
  misses: 0,
  nearMisses: 0,
  selfSlaps: 0,
  propsBroken: 0,
  meals: 0,
};
const at = { tick: 0, fly: 1, human: 0 };
const near: SimEvent = { type: 'NearMiss', tick: 0, fly: 1, distanceM: 0.004 };
const slap: SimEvent = { type: 'SelfSlap', ...at, hand: 'left', speed: 3 };
const land = (surfaceId: string): SimEvent => ({ type: 'FlyLanded', ...at, surfaceId });
const skill: SimEvent = { type: 'FlySkillUsed', ...at, species: 'housefly' };
const quiet = (t: TrickTracker, seconds: number): void => {
  for (let i = 0; i < seconds * SIM_HZ; i++) t.observe(0, [], NONE, null);
};
/** The first seed whose draw for this role includes the prank. */
const seedWith = (id: PrankId): number => {
  const role = PRANKS.find((p) => p.id === id)?.role ?? 'fly';
  for (let seed = 1; seed < 500; seed++) if (drawPranks(seed, role).includes(id)) return seed;
  throw new Error(`no seed draws ${id}`);
};

describe('MVP-MATCH-06 which pranks a match has', () => {
  it('draws one easy, one medium and one hard prank per role, the same for the same seed', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 300; seed++)
      for (const role of ['human', 'fly'] as const) {
        const ids = drawPranks(seed, role);
        expect(ids).toEqual(drawPranks(seed, role));
        const rules = ids.map((id) => PRANKS.find((p) => p.id === id));
        expect(rules.map((p) => p?.tier)).toEqual([0, 1, 2]);
        expect(rules.every((p) => p?.role === role)).toBe(true);
        ids.forEach((id) => seen.add(id));
      }
    expect(seen.size).toBe(PRANKS.length);
  });
});

describe('MVP-MATCH-06 finishing a prank', () => {
  const status = (t: TrickTracker, id: PrankId) => {
    const role = PRANKS.find((p) => p.id === id)?.role ?? 'fly';
    return t.view(role).pranks.find((p) => p.id === id);
  };

  /** What finishes each counted prank, one step at a time. */
  const steps: Partial<Record<PrankId, (n: number) => [SimEvent, Partial<PrankStats>]>> = {
    tour: (n) => [land(`shelf-${n}`), {}],
    snack: (n) => [{ type: 'FlyAte', ...at, foodId: 'soda' }, { meals: n }],
    show: () => [skill, {}],
    kiss: () => [land(headBoxId(0)), {}],
    dodge: (n) => [near, { nearMisses: n }],
    bait: (n) => [{ type: 'StrikeMissed', ...at, hand: 'left' }, { misses: n }],
    slap: (n) => [slap, { selfSlaps: n }],
    rage: () => [{ type: 'RageEntered', ...at }, {}],
    lights: () => [{ type: 'LightChanged', ...at, light: 'nightlight', on: true }, {}],
    applause: () => [{ type: 'Clap', ...at, speed: 3 }, {}],
    graze: (n) => [near, { nearMisses: n }],
    stun: () => [{ type: 'FlyStunned', ...at, cause: 'soft' }, {}],
    catch: () => [{ type: 'FlyCaught', ...at, hand: 'left' }, {}],
    drum: (n) => [
      { type: 'HandImpact', ...at, hand: 'left', surfaceId: `shelf-${n}`, speed: 3 },
      {},
    ],
  };

  it.each(PRANKS.filter((p) => p.id in steps).map((p) => p.id))(
    '%s is done exactly at its target and announced once',
    (id) => {
      const t = createTrickTracker(seedWith(id));
      const target = PRANKS.find((p) => p.id === id)?.target ?? 0;
      let announced = 0;
      for (let n = 1; n <= target + 1; n++) {
        const [event, stats] = steps[id]?.(n) ?? [near, {}];
        const out = t.observe(n, [event], { ...NONE, ...stats }, null);
        announced += out.filter((e) => e.type === 'PrankDone' && e.prank === id).length;
        expect(status(t, id)?.status).toBe(n >= target ? 'done' : 'open');
        expect(status(t, id)?.progress).toBe(Math.min(n, target));
      }
      expect(announced).toBe(1);
    },
  );

  it('streak is done when the chain reaches x4', () => {
    const t = createTrickTracker(seedWith('streak'));
    const acts: SimEvent[] = [near, skill, slap, land(headBoxId(0)), land('hand:0:left')];
    for (let i = 0; i < 6; i++) {
      expect(status(t, 'streak')?.status).toBe('open');
      quiet(t, 1);
      t.observe(0, [acts[i % 5] as SimEvent], NONE, null);
    }
    expect(status(t, 'streak')).toMatchObject({ status: 'done', progress: 4 });
  });

  it('visiting the same perch twice, or landing on the human, does not count as a tour', () => {
    const t = createTrickTracker(seedWith('tour'));
    for (const s of ['desk', 'desk', headBoxId(0), 'hand:0:left', 'lamp-shade'])
      t.observe(0, [land(s)], NONE, null);
    expect(status(t, 'tour')?.progress).toBe(2);
  });

  it('a lamp that goes out by itself is not the human switching a light', () => {
    const t = createTrickTracker(seedWith('lights'));
    t.observe(
      0,
      [{ type: 'LightChanged', tick: 0, light: 'nightlight', on: true, human: -1 }],
      NONE,
      null,
    );
    t.observe(0, [{ type: 'LightChanged', ...at, light: 'nightlight', on: false }], NONE, null);
    expect(status(t, 'lights')?.status).toBe('open');
  });

  const rage: SimEvent = { type: 'RageEntered', ...at };
  it.each([
    ['tidy', near, { propsBroken: 1 }],
    ['calm', rage, {}],
    ['sharp', near, { misses: 7 }],
  ] as const)('%s needs a win by kill and fails once out of reach', (id, event, spoiled) => {
    const seed = seedWith(id);
    const win = createTrickTracker(seed);
    win.observe(0, [near], NONE, null);
    expect(status(win, id)?.status).toBe('open');
    const out = win.observe(1, [], NONE, true);
    expect(out).toContainEqual({ type: 'PrankDone', tick: 1, role: 'human', prank: id });
    const lost = createTrickTracker(seed);
    lost.observe(0, [], NONE, false);
    expect(status(lost, id)?.status).toBe('failed');
    const spoilt = createTrickTracker(seed);
    spoilt.observe(0, [event], { ...NONE, ...spoiled }, null);
    expect(status(spoilt, id)?.status).toBe('failed');
    spoilt.observe(1, [], { ...NONE, ...spoiled }, true);
    expect(status(spoilt, id)?.status).toBe('failed');
  });
});

describe('MVP-MATCH-06 combo', () => {
  /** Different acts one after another, so the repeat rule stays out of the way. */
  const acts: SimEvent[] = [near, skill, slap, land(headBoxId(0)), land('hand:0:left')];

  it('goes up one level every two acts, up to x5, and pays base x level', () => {
    const t = createTrickTracker(1);
    const levels: number[] = [];
    let points = 0;
    for (let i = 0; i < 12; i++) {
      quiet(t, COMBO_RULES.repeatSeconds / 4);
      for (const e of t.observe(0, [acts[i % 5] as SimEvent], NONE, null))
        if (e.type === 'ComboAct' && e.role === 'fly') {
          levels.push(e.level);
          points += e.points;
          expect(e.points).toBe((COMBO_POINTS.fly[e.action] ?? 0) * e.level);
        }
    }
    expect(levels).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 5, 5]);
    expect(t.view('fly').combo).toMatchObject({ level: 5, best: 5, points });
  });

  it('dies after 8 seconds without an act, and keeps the points', () => {
    const t = createTrickTracker(1);
    t.observe(0, [near], NONE, null);
    quiet(t, COMBO_RULES.seconds - 1 / SIM_HZ);
    expect(t.view('fly').combo.level).toBe(1);
    quiet(t, 1 / SIM_HZ);
    expect(t.view('fly').combo).toMatchObject({ level: 0, left: 0, best: 1, points: 40 });
  });

  it('does not pay for the same act again within 2 seconds', () => {
    const t = createTrickTracker(1);
    for (let i = 0; i < 2 * SIM_HZ; i++) t.observe(0, [near], NONE, null);
    expect(t.view('fly').combo).toMatchObject({ level: 1, points: 40 });
    t.observe(0, [near], NONE, null);
    expect(t.view('fly').combo.points).toBe(40 + 40 * 2);
  });

  it('is lost when the fly is caught, or when the human hurts or embarrasses themself', () => {
    const t = createTrickTracker(1);
    t.observe(0, [near], NONE, null);
    expect(t.view('human').combo.level).toBe(1);
    t.observe(0, [slap], NONE, null);
    expect(t.view('human').combo.level).toBe(0);
    expect(t.view('fly').combo.level).toBe(2);
    t.observe(0, [{ type: 'FlyCaught', ...at, hand: 'left' }], NONE, null);
    expect(t.view('fly').combo.level).toBe(0);
    expect(t.view('human').combo).toMatchObject({ level: 1, points: 30 + 100 });
  });
});

describe('MVP-MATCH-06 in a match', () => {
  it('adds the bonus to the score as two lines that keep the sum right', () => {
    const base = {
      secondsLeft: 10,
      misses: 1,
      damage: 0,
      selfSlaps: 0,
      secondsAlive: 50,
      annoyanceCaused: 10,
      meals: 0,
      nearMisses: 1,
      humanWon: false,
    };
    const tricks = { combo: 340, best: 3, pranks: 2 };
    const fly = flyScore(base, tricks);
    expect(fly.total).toBe(flyScore(base).total + 340 + 2 * PRANK_POINTS);
    expect(fly.lines.find((l) => l.id === 'combo')).toEqual({ id: 'combo', points: 340, count: 3 });
    expect(fly.lines.reduce((s, l) => s + l.points, 0)).toBe(fly.total);
    const won = { ...base, humanWon: true };
    expect(humanScore(won, tricks).total).toBe(humanScore(won).total + 640);
  });

  it('shows live progress, freezes with the match and leaves the state hash alone', async () => {
    const seed = seedWith('dodge');
    const start = async () => {
      const plan = planMatch(seed, BEDROOM_GRAYBOX, 'none', 60);
      return createMatch({
        seed,
        map: BEDROOM_GRAYBOX,
        agents: plan.agents,
        config: { ...plan.config, countdownSeconds: 1 },
      });
    };
    const plain = await start();
    const sim = await start();
    for (let i = 0; i < SIM_HZ + 10; i++) {
      plain.step();
      sim.step();
    }
    sim.world.events.push({ ...near, tick: sim.world.tick });
    const out = sim.step();
    plain.step();
    expect(out).toContainEqual(
      expect.objectContaining({ type: 'ComboAct', role: 'fly', action: 'near', level: 1 }),
    );
    expect(sim.hash()).toBe(plain.hash());
    const { fly } = sim.hud()?.tricks ?? {};
    expect(fly?.pranks.find((p) => p.id === 'dodge')?.status).toBe('done');
    // The Rage cinematic stops the chain's clock with everything else.
    sim.world.events.push({ type: 'RageEntered', tick: sim.world.tick, human: 0 });
    sim.step();
    const left = sim.hud()?.tricks.fly.combo.left;
    for (let i = 0; i < 9 * SIM_HZ; i++) sim.step(false);
    expect(sim.hud()?.ragePhase).toBe('pending');
    expect(sim.hud()?.tricks.fly.combo.left).toBe(left);
  });

  it('gives the summary what the HUD showed last, and the AI matches play out as before', async () => {
    const report = await runBotMatch(3, { seconds: 60 });
    const s = report.sim.summary();
    expect(s?.tricks.fly).toEqual(report.sim.hud()?.tricks.fly);
    for (const role of ['human', 'fly'] as const) {
      const points = trickPoints(s?.tricks[role] as never);
      const line = (id: string) => s?.scores[role].lines.find((l) => l.id === id)?.points;
      expect(line('combo')).toBe(points.combo);
      expect(line('pranks')).toBe(points.pranks * PRANK_POINTS);
    }
  }, 60_000);
});
