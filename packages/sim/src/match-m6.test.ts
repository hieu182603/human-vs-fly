import { describe, expect, it } from 'vitest';
import { SIM_HZ, vFromArray, type SimEvent } from '@hvf/core';
import { annoyanceToLevel, EMOTION_THRESHOLDS } from '@hvf/ai-human';
import { DEFAULT_BODY_PARAMS, DEFAULT_HAND_PARAMS } from '@hvf/hands';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import {
  ANNOYANCE_LEVEL_STARTS,
  RAGE_BOOST,
  RAGE_CINEMATIC_MAX_TICKS,
  RAGE_COST,
  RAGE_TICKS,
  WAKE_ANNOYANCE,
  applyRageToBody,
  applyRageToHands,
  annoyanceLevelIndex,
  createMatch,
  planMatch,
  type Simulation,
} from './index.ts';

async function start(
  seed: number,
  duration: number,
  countdown = 0,
  role: 'human' | 'fly' | 'none' = 'none',
): Promise<Simulation> {
  const plan = planMatch(seed, BEDROOM_GRAYBOX, role, duration);
  return createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: plan.agents,
    config: { ...plan.config, durationSeconds: duration, countdownSeconds: countdown },
  });
}

function run(sim: Simulation, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.step());
  return out;
}

/** Steps until an event of this type shows up (or max ticks); returns every event seen. */
function runUntil(sim: Simulation, type: SimEvent['type'], max: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < max; i++) {
    const ev = sim.step(false);
    out.push(...ev);
    if (ev.some((e) => e.type === type)) break;
  }
  return out;
}

function raise(sim: Simulation, e: SimEvent): void {
  sim.world.events.push(e);
}
const rageEntered = (sim: Simulation): SimEvent => ({
  type: 'RageEntered',
  tick: sim.world.tick,
  human: 0,
});

function kill(sim: Simulation): void {
  const fly = sim.world.agents[1];
  if (!fly) throw new Error('no fly');
  (
    sim as unknown as { flight: { kill: (w: unknown, a: number, at: unknown) => void } }
  ).flight.kill(sim.world, 1, vFromArray(fly.position));
}

describe('MVP-MATCH-01 clock', () => {
  it('a 5 minute match ends on its 36,000th clock tick, not counting countdown or paused ticks', async () => {
    const sim = await start(11, 300, 3);
    const ended: number[] = [];
    let steps = 0;
    while (!sim.match?.state.result && steps < 40_000) {
      // A "pause" is the host not stepping: nothing to count, the hash must not move.
      if (steps === 500) {
        const h = sim.hash();
        const t = sim.world.tick;
        expect(sim.hash()).toBe(h);
        expect(sim.world.tick).toBe(t);
      }
      const ev = sim.step(false);
      steps++;
      if (ev.some((e) => e.type === 'MatchEnded')) ended.push(sim.world.tick);
    }
    expect(sim.match?.stats.playTicks).toBe(300 * SIM_HZ);
    expect(ended).toHaveLength(1);
    // 3 s countdown (the match starts on its last tick), then exactly the clock.
    expect(steps).toBe(3 * SIM_HZ + 300 * SIM_HZ);
    expect(sim.match?.state.result).toMatchObject({ winner: 'human', reason: 'slept' });
  }, 120_000);
});

describe('MVP-MATCH-02 endings', () => {
  it('kill: the human wins and the summary says so; nothing else changes the result after', async () => {
    const sim = await start(5, 60);
    run(sim, 60);
    kill(sim);
    const ev = run(sim, 3);
    expect(ev.filter((e) => e.type === 'MatchEnded')).toEqual([
      expect.objectContaining({ winner: 'human', reason: 'kill' }),
    ]);
    const s = sim.summary();
    expect(s?.result).toMatchObject({ winner: 'human', reason: 'kill' });
    run(sim, 2 * SIM_HZ);
    expect(sim.match?.state.result?.winner).toBe('human');
    expect(sim.summary()).toBe(s);
  });

  it('throwing the fly does not end the match', async () => {
    const sim = await start(5, 60);
    run(sim, 30);
    raise(sim, { type: 'FlyThrown', tick: sim.world.tick, fly: 1 });
    run(sim, 30);
    expect(sim.match?.state.phase).toBe('playing');
    expect(sim.summary()).toBeNull();
  });

  const annoyed = (sim: Simulation, total: number): SimEvent => ({
    type: 'AnnoyanceChanged',
    tick: sim.world.tick,
    human: 0,
    delta: total,
    total,
  });

  it('slept: with the human never woken, the clock running out is a human win', async () => {
    const sim = await start(5, 4);
    run(sim, 10);
    raise(sim, annoyed(sim, WAKE_ANNOYANCE - 1));
    run(sim, 1);
    expect(sim.hud()?.humanWoken).toBe(false);
    const ev = run(sim, 4 * SIM_HZ);
    expect(ev.filter((e) => e.type === 'MatchEnded')).toEqual([
      expect.objectContaining({ winner: 'human', reason: 'slept' }),
    ]);
    const s = sim.summary();
    expect(s?.scores.fly.lines.find((l) => l.id === 'win')?.points).toBe(0);
    expect(s?.scores.human.lines.find((l) => l.id === 'win')?.points).toBe(1000);
  });

  it.each(['spawn', 'food'] as const)(
    'a fly that sends no Command cannot win against the AI human (starting at its %s)',
    async (place) => {
      for (const difficulty of ['easy', 'normal', 'hard'] as const) {
        const plan = planMatch(1, BEDROOM_GRAYBOX, 'fly', 60, difficulty);
        const food = BEDROOM_GRAYBOX.food[0]?.position;
        if (!food) throw new Error('no food');
        const sim = await createMatch({
          seed: 1,
          map: BEDROOM_GRAYBOX,
          agents: plan.agents.map((a) =>
            a.role === 'fly' && place === 'food' ? { ...a, spawn: food } : a,
          ),
          config: plan.config,
          ai: { difficulty },
        });
        runUntil(sim, 'MatchEnded', 70 * SIM_HZ);
        expect(sim.match?.state.result?.winner).toBe('human');
      }
    },
    60_000,
  );

  it('timeout: the fly wins when the clock runs out after it woke the human once', async () => {
    const sim = await start(5, 4);
    run(sim, 10);
    raise(sim, annoyed(sim, WAKE_ANNOYANCE));
    run(sim, 1);
    raise(sim, annoyed(sim, 0));
    run(sim, 1);
    expect(sim.hud()?.humanWoken).toBe(true);
    const ev = run(sim, 4 * SIM_HZ);
    expect(ev.filter((e) => e.type === 'MatchEnded')).toEqual([
      expect.objectContaining({ winner: 'fly', reason: 'timeout' }),
    ]);
  });
});

describe('MVP-MATCH-05 rage', () => {
  it('starts only after the cinematic, lasts exactly 5,400 ticks, then the human gives up and the fly wins', async () => {
    const sim = await start(21, 300);
    run(sim, 100);
    raise(sim, rageEntered(sim));
    run(sim, 1);
    expect(sim.hud()?.ragePhase).toBe('pending');
    // The world and both clocks are frozen while the cinematic runs.
    const left = sim.match?.state.ticksLeft ?? 0;
    const pos = Array.from(sim.world.agents[1]?.position ?? []);
    run(sim, 600);
    expect(sim.match?.state.ticksLeft).toBe(left);
    expect(sim.match?.state.rage.ticksLeft).toBe(RAGE_TICKS);
    expect(Array.from(sim.world.agents[1]?.position ?? [])).toEqual(pos);
    sim.endCinematic();
    const ev = runUntil(sim, 'MatchEnded', RAGE_TICKS + 50);
    const started = ev.find((e) => e.type === 'RageStarted');
    const ended = ev.find((e) => e.type === 'MatchEnded');
    expect(started).toBeDefined();
    expect(ended).toMatchObject({ winner: 'fly', reason: 'forfeit' });
    expect((ended?.tick ?? 0) - (started?.tick ?? 0)).toBe(RAGE_TICKS);
    expect(ev.filter((e) => e.type === 'RageEnded')).toEqual([
      expect.objectContaining({ outcome: 'exhausted' }),
    ]);
    expect(sim.summary()?.rage).toMatchObject({ entered: true, outcome: 'exhausted' });
  }, 60_000);

  it('runs on while Annoyance falls, never starts twice, and ignores RageEntered outside play', async () => {
    const sim = await start(22, 300, 3);
    raise(sim, rageEntered(sim)); // during the countdown
    run(sim, 3 * SIM_HZ + 10);
    expect(sim.hud()?.ragePhase).toBe('none');
    raise(sim, rageEntered(sim));
    run(sim, 1);
    sim.endCinematic();
    run(sim, 2);
    raise(sim, { type: 'AnnoyanceChanged', tick: 0, human: 0, delta: -60, total: 10 });
    run(sim, 1000);
    raise(sim, rageEntered(sim));
    const ev = run(sim, 10);
    expect(ev.some((e) => e.type === 'RageStarted')).toBe(false);
    expect(sim.hud()?.ragePhase).toBe('active');
    expect(sim.match?.state.rage.ticksLeft).toBeLessThan(RAGE_TICKS - 1000);
  }, 60_000);

  it('a cinematic that never reports back is cut off after 10 s so the match cannot freeze', async () => {
    const sim = await start(23, 300);
    run(sim, 10);
    raise(sim, rageEntered(sim));
    const ev = run(sim, RAGE_CINEMATIC_MAX_TICKS + 5);
    expect(ev.some((e) => e.type === 'RageStarted')).toBe(true);
  }, 60_000);

  it('applies exactly the boosts and costs in the data, and restores the originals at the end', async () => {
    const sim = await start(24, 300);
    const p = sim.handParams();
    if (!p) throw new Error('no hand params');
    expect(p).toMatchObject({ handPainSpeed: 6, strikeSpeedMax: 12 });
    run(sim, 10);
    raise(sim, rageEntered(sim));
    run(sim, 1);
    sim.endCinematic();
    run(sim, 2);
    const d = DEFAULT_HAND_PARAMS;
    expect(p.strikeSpeedMax).toBe(15); // 12 x 1.25, capped at 15
    expect(p.strikeSpeedMin).toBeCloseTo(d.strikeSpeedMin * RAGE_BOOST.strikeSpeed, 9);
    expect(p.aimSpeed).toBeCloseTo(d.aimSpeed * 1.2, 9);
    expect(p.grabSpeed).toBeCloseTo(d.grabSpeed * 1.2, 9);
    expect(p.spreadAtFullPower).toBeCloseTo(d.spreadAtFullPower * 1.3, 9);
    expect(p.spreadAtRest).toBeCloseTo(d.spreadAtRest * 1.3, 9);
    expect(p.deviationAtFullPower).toBeCloseTo(d.deviationAtFullPower * 1.5, 9);
    expect(p.handPainSpeed).toBe(5);
    expect(p.maxHandSpeed).toBeLessThanOrEqual(15);
    kill(sim);
    const ev = run(sim, 3);
    expect(ev.filter((e) => e.type === 'MatchEnded')).toEqual([
      expect.objectContaining({ winner: 'human', reason: 'kill' }),
    ]);
    expect(ev.filter((e) => e.type === 'RageEnded')).toEqual([
      expect.objectContaining({ outcome: 'killed' }),
    ]);
    expect(p).toMatchObject({ handPainSpeed: d.handPainSpeed, strikeSpeedMax: d.strikeSpeedMax });
    expect(p.aimSpeed).toBe(d.aimSpeed);
  }, 60_000);

  it('the match clock still decides: a rage that would outlast the clock ends by timeout', async () => {
    const sim = await start(25, 30);
    run(sim, 10 * SIM_HZ);
    raise(sim, rageEntered(sim));
    run(sim, 1);
    sim.endCinematic();
    const ev = runUntil(sim, 'MatchEnded', 30 * SIM_HZ);
    expect(ev.find((e) => e.type === 'MatchEnded')).toMatchObject({
      winner: 'fly',
      reason: 'timeout',
    });
    expect(sim.summary()?.rage.outcome).toBe('timeout');
  }, 60_000);

  it('pure helpers give the numbers of the spec', () => {
    expect(RAGE_TICKS).toBe(5400);
    const hands = { ...DEFAULT_HAND_PARAMS };
    const body = { ...DEFAULT_BODY_PARAMS };
    applyRageToHands(hands, DEFAULT_HAND_PARAMS, true);
    applyRageToBody(body, DEFAULT_BODY_PARAMS, true);
    expect(body.walkSpeed).toBeCloseTo(1.2 * 1.2, 9);
    expect(body.crouchWalkSpeed).toBeCloseTo(0.6 * 1.2, 9);
    expect(RAGE_BOOST.windupSecondsNormal).toBe(0.6);
    expect(RAGE_BOOST.windupSecondsRage).toBe(0.3);
    expect(RAGE_COST.handPainSpeedRage).toBe(5);
    applyRageToHands(hands, DEFAULT_HAND_PARAMS, false);
    applyRageToBody(body, DEFAULT_BODY_PARAMS, false);
    expect(hands).toEqual(DEFAULT_HAND_PARAMS);
    expect(body).toEqual(DEFAULT_BODY_PARAMS);
  });

  it('same seed and same events give the same hash through a whole rage', async () => {
    const play = async (): Promise<number[]> => {
      const sim = await start(31, 300);
      const out: number[] = [];
      for (let i = 0; i < 600; i++) {
        if (i === 100) raise(sim, rageEntered(sim));
        if (i === 220) sim.endCinematic();
        sim.step();
        out.push(sim.hash());
      }
      return out;
    };
    expect(await play()).toEqual(await play());
  }, 60_000);
});

describe('annoyance levels', () => {
  it('match the 5 levels of the human AI', () => {
    expect(ANNOYANCE_LEVEL_STARTS).toEqual(Object.values(EMOTION_THRESHOLDS));
    for (let a = 0; a <= 100; a++)
      expect(['calm', 'irritated', 'annoyed', 'angry', 'rage'][annoyanceLevelIndex(a)]).toBe(
        annoyanceToLevel(a),
      );
  });
});

describe('MVP-MATCH-03 score from the match, MVP-FLOW-06 result data', () => {
  it('counts the events into the score components and the totals add up', async () => {
    const sim = await start(41, 120);
    run(sim, 10 * SIM_HZ);
    const t = (): number => sim.world.tick;
    for (let i = 0; i < 3; i++)
      raise(sim, { type: 'StrikeMissed', tick: t(), human: 0, hand: 'left' });
    raise(sim, { type: 'SelfSlap', tick: t(), human: 0, hand: 'left', speed: 3 });
    raise(sim, { type: 'PropBroken', tick: t(), prop: 'glass', damage: 50 });
    raise(sim, { type: 'PropBroken', tick: t(), prop: 'lamp', damage: 150 });
    raise(sim, { type: 'NearMiss', tick: t(), fly: 1, distanceM: 0.003 });
    raise(sim, { type: 'NearMiss', tick: t(), fly: 1, distanceM: 0.004 });
    raise(sim, { type: 'FlyAte', tick: t(), fly: 1, foodId: 'glass' });
    raise(sim, { type: 'AnnoyanceChanged', tick: t(), human: 0, delta: 8, total: 8 });
    raise(sim, { type: 'AnnoyanceChanged', tick: t(), human: 0, delta: 4, total: 12 });
    raise(sim, { type: 'AnnoyanceChanged', tick: t(), human: 0, delta: -2, total: 10 });
    run(sim, 1);
    kill(sim);
    run(sim, 3);
    const s = sim.summary();
    if (!s) throw new Error('no summary');
    expect(s.stats).toMatchObject({
      misses: 3,
      selfSlaps: 1,
      damage: 200,
      propsBroken: 2,
      nearMisses: 2,
      meals: 1,
      annoyanceCaused: 12,
      maxAnnoyance: 12,
    });
    const human = s.scores.human;
    // MVP-MATCH-06 adds these on top of the rules' own components.
    const bonus = (role: 'human' | 'fly') =>
      s.tricks[role].combo.points +
      150 * s.tricks[role].pranks.filter((p) => p.status === 'done').length;
    const secondsLeft = Math.floor((120 * SIM_HZ - s.stats.playTicks) / SIM_HZ);
    expect(human.total).toBe(Math.max(0, 1000 + 5 * secondsLeft - 90 - 200 - 100 + bonus('human')));
    expect(human.lines.reduce((a, l) => a + l.points, 0)).toBe(human.total);
    const fly = s.scores.fly;
    expect(fly.total).toBe(
      2 * Math.floor(s.stats.playTicks / SIM_HZ) + 60 + 50 + 200 + bonus('fly'),
    );
    expect(fly.lines.reduce((a, l) => a + l.points, 0)).toBe(fly.total);
    expect(s.seed).toBe(41);
  });

  it('the live fly score holds the win only once the human is awake', async () => {
    const sim = await start(43, 120);
    run(sim, 10);
    const asleep = sim.hud()?.score.fly ?? NaN;
    expect(asleep).toBeLessThan(200);
    raise(sim, { type: 'AnnoyanceChanged', tick: 0, human: 0, delta: 65, total: 65 });
    run(sim, 1);
    expect(sim.hud()?.score.fly).toBeGreaterThanOrEqual(asleep + 500);
  });

  it('the HUD reads annoyance, level, rage clock and Hand Pain from the sim', async () => {
    const sim = await start(42, 120);
    run(sim, 10);
    raise(sim, { type: 'AnnoyanceChanged', tick: 0, human: 0, delta: 65, total: 65 });
    run(sim, 1);
    const hud = sim.hud();
    expect(hud).toMatchObject({
      phase: 'playing',
      annoyance: 65,
      annoyanceLevel: 3,
      humanWoken: true,
      ragePhase: 'none',
      handPain: { left: false, right: false },
    });
  });
});

describe('MVP-CINE-03 Epic Fail comes from a miss with a self-slap, Hand Pain or breakage', () => {
  it.each([
    ['self-slap', { type: 'SelfSlap', hand: 'left', speed: 3 }],
    ['hand-pain', { type: 'HandPain', hand: 'right' }],
    ['breakage', { type: 'PropBroken', prop: 'glass', damage: 50 }],
  ] as const)('raises one EpicFail (%s)', async (reason, cause) => {
    const sim = await start(51, 60);
    run(sim, 30);
    raise(sim, { type: 'StrikeMissed', tick: sim.world.tick, human: 0, hand: 'left' });
    const ev1 = run(sim, 1);
    expect(ev1.some((e) => e.type === 'EpicFail')).toBe(false);
    raise(sim, { ...cause, tick: sim.world.tick, human: 0 } as SimEvent);
    const ev2 = run(sim, 1);
    expect(ev2.filter((e) => e.type === 'EpicFail')).toEqual([
      expect.objectContaining({ reason, human: 0 }),
    ]);
    // A single pair gives a single event.
    expect(run(sim, 120).some((e) => e.type === 'EpicFail')).toBe(false);
  });

  it('a self-slap alone, or a miss alone, or a miss much later, is not an Epic Fail', async () => {
    const sim = await start(52, 60);
    run(sim, 30);
    raise(sim, { type: 'SelfSlap', tick: sim.world.tick, human: 0, hand: 'left', speed: 3 });
    run(sim, 2 * SIM_HZ);
    raise(sim, { type: 'StrikeMissed', tick: sim.world.tick, human: 0, hand: 'left' });
    expect(run(sim, SIM_HZ).some((e) => e.type === 'EpicFail')).toBe(false);
  });
});
