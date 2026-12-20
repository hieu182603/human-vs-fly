import { describe, expect, it } from 'vitest';
import { CommandKind, FlyFlag, SYSTEM_PHASES, SeededRng, encodeCommand } from '@hvf/core';
import { GRAYBOX_ROOM } from '@hvf/maps';
import { DETERMINISM_GOLDEN, createMatch, runScriptedMatch } from './index.ts';

const AGENTS = [
  { role: 'human', controller: 'ai', spawn: [0, 0, 1] },
  { role: 'fly', controller: 'local-player', spawn: [0, 1.2, 0] },
] as const;

/** Runs a match with a scripted pseudo-random fly input and returns the hash of every tick. */
async function run(seed: number, ticks: number): Promise<number[]> {
  const sim = await createMatch({ seed, map: GRAYBOX_ROOM, agents: AGENTS });
  const input = new SeededRng(seed ^ 0x5eed);
  const hashes: number[] = [];
  for (let t = 0; t < ticks; t++) {
    if (t % 3 === 0) {
      sim.setCommand(
        1,
        encodeCommand({
          kind: CommandKind.Fly,
          flags: input.nextU32() & FlyFlag.Boost,
          thrust: [input.nextFloat() * 2 - 1, input.nextFloat() * 2 - 1, input.nextFloat() * 2 - 1],
          look: [0, 0, 1],
          boost: input.nextFloat(),
        }),
      );
    }
    sim.step();
    hashes.push(sim.hash());
  }
  return hashes;
}

describe('Simulation', () => {
  it('runs the systems in the fixed phase order', async () => {
    const sim = await createMatch({ seed: 1, map: GRAYBOX_ROOM, agents: AGENTS });
    const phases = sim.systems.map((s) => SYSTEM_PHASES.indexOf(s.phase));
    expect(phases).toEqual([...phases].sort((a, b) => a - b));
  });

  it('is deterministic: same seed and Commands give the same hash on every tick for 10 s', async () => {
    const a = await run(1234, 1200);
    const b = await run(1234, 1200);
    expect(a).toEqual(b);
    const c = await run(4321, 1200);
    expect(c).not.toEqual(a);
  });

  it('records the last ticks for replay', async () => {
    const sim = await createMatch({ seed: 9, map: GRAYBOX_ROOM, agents: AGENTS });
    for (let i = 0; i < 10; i++) sim.step();
    expect(sim.history.size).toBe(10);
    expect(sim.history.at(9)?.tick).toBe(10);
    expect(sim.history.at(9)?.stateHash).toBe(sim.hash());
  });
});

describe('MVP-TECH-01 scripted match', () => {
  it('matches the golden hash that the browser self-test also checks', async () => {
    const r = await runScriptedMatch(DETERMINISM_GOLDEN.seed, DETERMINISM_GOLDEN.ticks);
    expect(r.hash).toBe(DETERMINISM_GOLDEN.hash);
    expect(r.strikes).toBe(60);
  });

  it('gives the same hash on every tick across two 2-minute runs with hands, fly and props', async () => {
    const a = await runScriptedMatch(77, 120 * 120);
    const b = await runScriptedMatch(77, 120 * 120);
    expect(a).toEqual(b);
  }, 60_000);
});
