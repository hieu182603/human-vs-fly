import {
  CommandKind,
  FlyFlag,
  SeededRng,
  StateHasher,
  encodeCommand,
  type AgentSpec,
} from '@hvf/core';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { createMatch } from './index.ts';
import { PHASE0_HUMAN_SPAWN } from './shared.ts';

export const SCRIPTED_AGENTS: readonly AgentSpec[] = [
  { role: 'human', controller: 'replay', spawn: PHASE0_HUMAN_SPAWN },
  { role: 'fly', controller: 'replay', spawn: [0.9, 0.9, -1.5] },
];

export interface ScriptedResult {
  readonly ticks: number;
  /** Hash over the state hash of every tick (MVP-TECH-01). */
  readonly hash: number;
  readonly strikes: number;
  readonly hits: number;
}

/**
 * Plays a fixed pseudo-random match in the bedroom gray box: the fly flies, lands and takes off;
 * the human strikes at it every half second. Same seed, same ticks gives the same hash in Node,
 * in the browser worker and on a phone. Used by the determinism test and the Playwright self-test.
 */
export async function runScriptedMatch(seed: number, ticks: number): Promise<ScriptedResult> {
  const sim = await createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: SCRIPTED_AGENTS,
    config: { durationSeconds: 600, countdownSeconds: 0 },
  });
  const rng = new SeededRng(seed ^ 0x5c41);
  const all = new StateHasher();
  let seq = 0;
  let strikes = 0;
  let hits = 0;
  const r = (): number => rng.nextFloat() * 2 - 1;
  for (let t = 0; t < ticks; t++) {
    if (t % 4 === 0) {
      let flags = 0;
      if (rng.nextFloat() < 0.3) flags |= FlyFlag.Boost;
      if (rng.nextFloat() < 0.1) flags |= FlyFlag.TakeOff;
      sim.setCommand(
        1,
        encodeCommand({
          kind: CommandKind.Fly,
          flags,
          thrust: [r(), r() * 0.5, r()],
          look: [r(), r() * 0.3, r()],
          boost: 0,
        }),
      );
    }
    if (t % 60 === 30) {
      const fly = sim.world.agents[1]?.position;
      const body = PHASE0_HUMAN_SPAWN;
      const aim: [number, number, number] = [
        (fly?.[0] ?? 0) - body[0] + r() * 0.03,
        (fly?.[1] ?? 0) - body[1] + r() * 0.03,
        (fly?.[2] ?? 0) - body[2] + r() * 0.03,
      ];
      seq++;
      strikes++;
      sim.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: 0,
          leftTarget: aim,
          rightTarget: aim,
          leftPower: rng.nextFloat(),
          rightPower: rng.nextFloat(),
          leftStrikeSeq: seq % 2 === 0 ? seq : seq - 1,
          rightStrikeSeq: seq % 2 === 1 ? seq : seq - 1,
        }),
      );
    }
    for (const e of sim.step()) if (e.type === 'HitConfirmed') hits++;
    // The replay recorder just hashed this exact tick, including Rapier.
    all.u32(sim.history.at(sim.history.size - 1)?.stateHash ?? sim.hash());
  }
  return { ticks, hash: all.digest(), strikes, hits };
}
