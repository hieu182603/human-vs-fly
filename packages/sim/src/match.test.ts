import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  FlyFlag,
  HumanFlag,
  POSE_HAND_HEADER,
  POSE_HEADER,
  SIM_HZ,
  encodeCommand,
  readPoseBody,
  readPoseFly,
  readPoseMatch,
  vFromArray,
  type SimEvent,
} from '@hvf/core';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import {
  COUNTDOWN_SECONDS,
  MATCH_DURATIONS,
  createMatch,
  humanPoint,
  planMatch,
  type Simulation,
} from './index.ts';

const LYING = { from: 'lying', to: 'lying', progress: 1, yaw: 0 } as const;

async function start(
  seed: number,
  role: 'human' | 'fly' | 'none',
  duration = 300,
): Promise<Simulation> {
  const plan = planMatch(seed, BEDROOM_GRAYBOX, role, duration);
  return createMatch({ seed, map: BEDROOM_GRAYBOX, agents: plan.agents, config: plan.config });
}

function run(sim: Simulation, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.step(false));
  return out;
}

const flyUp = encodeCommand({
  kind: CommandKind.Fly,
  flags: FlyFlag.Boost,
  thrust: [0, 1, 1],
  look: [0, 0, -1],
  boost: 1,
});

describe('MVP-FLOW-04 match start', () => {
  it('draws the fly spawn from the seed: same seed same spawn, all 4 points used', () => {
    const used = new Set<number>();
    for (let seed = 1; seed <= 200; seed++) {
      const a = planMatch(seed, BEDROOM_GRAYBOX, 'fly');
      const b = planMatch(seed, BEDROOM_GRAYBOX, 'fly');
      expect(a).toEqual(b);
      used.add(a.flySpawnIndex);
      expect(a.agents[1]?.spawn).toEqual(BEDROOM_GRAYBOX.flySpawns[a.flySpawnIndex]);
    }
    expect([...used].sort()).toEqual([0, 1, 2, 3]);
  });

  it('starts the human lying in bed with the lights off and gives the player the picked role', () => {
    const p = planMatch(5, BEDROOM_GRAYBOX, 'human');
    expect(p.agents[0]).toMatchObject({
      role: 'human',
      controller: 'local-player',
      posture: 'lying',
    });
    expect(p.agents[1]).toMatchObject({ role: 'fly', controller: 'ai' });
    expect(planMatch(5, BEDROOM_GRAYBOX, 'fly').agents[1]?.controller).toBe('local-player');
    expect(p.config.countdownSeconds).toBe(COUNTDOWN_SECONDS);
  });

  it('puts the sleeping face where the map says it is', () => {
    const eye = humanPoint(BEDROOM_GRAYBOX.humanStart, LYING);
    for (let i = 0; i < 3; i++)
      expect(eye[i]).toBeCloseTo(BEDROOM_GRAYBOX.humanFace[i] as number, 9);
  });

  it('freezes the world for the 3 s countdown, then starts the clock', async () => {
    const sim = await start(42, 'fly');
    const before = Array.from(sim.world.agents[1]?.position ?? []);
    sim.setCommand(1, flyUp);
    const countdown = run(sim, COUNTDOWN_SECONDS * SIM_HZ - 1);
    expect(Array.from(sim.world.agents[1]?.position ?? [])).toEqual(before);
    expect(countdown.some((e) => e.type === 'MatchStarted')).toBe(false);
    expect(readPoseMatch(sim.writePose()).phase).toBe('countdown');
    const go = run(sim, 1);
    expect(go.map((e) => e.type)).toContain('MatchStarted');
    run(sim, 30);
    expect(Array.from(sim.world.agents[1]?.position ?? [])).not.toEqual(before);
    expect(readPoseMatch(sim.writePose())).toMatchObject({ phase: 'playing', lights: 'off' });
  });

  it('gives the same state hash for the same seed and Commands (MVP-TECH-01)', async () => {
    const hashes = async (): Promise<number[]> => {
      const sim = await start(99, 'fly');
      const out: number[] = [];
      for (let i = 0; i < 6 * SIM_HZ; i++) {
        if (i % 50 === 0) sim.setCommand(1, flyUp);
        sim.step();
        out.push(sim.hash());
      }
      return out;
    };
    expect(await hashes()).toEqual(await hashes());
  });
});

describe('MVP-MATCH-01/02 basics: clock and result', () => {
  it(
    'ends when the clock runs out, for each match length; an idle fly does not win',
    { timeout: 300_000 },
    async () => {
      for (const d of MATCH_DURATIONS) {
        const sim = await start(7, 'none', d);
        const events = run(sim, (COUNTDOWN_SECONDS + d) * SIM_HZ);
        const ended = events.filter((e) => e.type === 'MatchEnded');
        expect(ended).toEqual([expect.objectContaining({ winner: 'human', reason: 'slept' })]);
        expect(sim.match?.state.result).toMatchObject({ winner: 'human', reason: 'slept' });
        expect(readPoseMatch(sim.writePose())).toMatchObject({
          phase: 'ended',
          winner: 'human',
          reason: 'slept',
          ticksLeft: 0,
        });
      }
    },
  );

  it('ends with a human win on the tick after the fly dies', async () => {
    const sim = await start(7, 'human');
    run(sim, COUNTDOWN_SECONDS * SIM_HZ + 10);
    const fly = sim.world.agents[1];
    if (!fly) throw new Error('no fly');
    // Put the fly down dead (as @hvf/hit would) and check the match reacts.
    (
      sim as unknown as { flight: { kill: (w: unknown, a: number, at: unknown) => void } }
    ).flight.kill(sim.world, 1, vFromArray(fly.position));
    const events = run(sim, 2);
    expect(events.filter((e) => e.type === 'MatchEnded')).toEqual([
      expect.objectContaining({ winner: 'human', reason: 'kill' }),
    ]);
    // The result never changes afterwards.
    run(sim, SIM_HZ);
    expect(sim.match?.state.result?.winner).toBe('human');
  });
});

describe('MVP-FLOW-04 lying and sitting up', () => {
  const sitUp = encodeCommand({
    kind: CommandKind.Human,
    flags: HumanFlag.Stand,
    leftTarget: [0, 0.3, -0.5],
    rightTarget: [0, 0.3, -0.5],
    leftPower: 0,
    rightPower: 0,
    leftStrikeSeq: 0,
    rightStrikeSeq: 0,
  });

  it('lies until the player sits up, then sits after 1.2 s; shoulders move with the body', async () => {
    const sim = await start(3, 'human');
    run(sim, COUNTDOWN_SECONDS * SIM_HZ);
    let pose = sim.writePose();
    expect(readPoseBody(pose, 0)).toMatchObject({ from: 'lying', to: 'lying', progress: 1 });
    run(sim, SIM_HZ);
    expect(readPoseBody(sim.writePose(), 0).to).toBe('lying');
    sim.setCommand(0, sitUp);
    const half = run(sim, 0.6 * SIM_HZ);
    pose = sim.writePose();
    expect(readPoseBody(pose, 0)).toMatchObject({ from: 'lying', to: 'sitting' });
    expect(readPoseBody(pose, 0).progress).toBeGreaterThan(0.4);
    expect(readPoseBody(pose, 0).progress).toBeLessThan(0.6);
    expect(half.some((e) => e.type === 'HumanPosture')).toBe(false);
    const done = run(sim, 0.6 * SIM_HZ + 1);
    expect(done.filter((e) => e.type === 'HumanPosture')).toEqual([
      expect.objectContaining({ posture: 'sitting' }),
    ]);
    expect(readPoseBody(sim.writePose(), 0)).toMatchObject({
      from: 'sitting',
      to: 'sitting',
      progress: 1,
    });
  });

  it('keeps the hands of a lying human near its body', async () => {
    const lying = await start(3, 'human');
    run(lying, COUNTDOWN_SECONDS * SIM_HZ + SIM_HZ);
    const eye = humanPoint(BEDROOM_GRAYBOX.humanStart, LYING);
    // First capsule of the first hand (pose header, hand header).
    const palm = vFromArray(lying.writePose(), POSE_HEADER + POSE_HAND_HEADER);
    const d = Math.hypot(palm.x - eye[0], palm.y - eye[1], palm.z - eye[2]);
    expect(d).toBeLessThan(0.9);
  });
});

describe('pose buffer', () => {
  it('carries fly mode, stamina, loudness and the clock to the main thread', async () => {
    const sim = await start(11, 'fly');
    run(sim, COUNTDOWN_SECONDS * SIM_HZ);
    // No thrust: flight assist hovers in place, wings at their quietest flying level.
    sim.setCommand(
      1,
      encodeCommand({
        kind: CommandKind.Fly,
        flags: 0,
        thrust: [0, 0, 0],
        look: [0, 0, -1],
        boost: 0,
      }),
    );
    run(sim, SIM_HZ);
    const pose = sim.writePose();
    const f = readPoseFly(pose, 0);
    expect(f).toMatchObject({ agent: 1, mode: 0, stamina: 100, exhausted: false, taunting: false });
    expect(f.loudness).toBeCloseTo(0.25, 6);
    expect(readPoseMatch(pose).ticksLeft).toBe(300 * SIM_HZ - SIM_HZ);
  });
});
