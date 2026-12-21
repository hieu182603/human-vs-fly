import { describe, expect, it } from 'vitest';
import { SIM_HZ, encodeCommand } from '@hvf/core';
import { TouchFly, flyCommandFrom } from '@hvf/input';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { createMatch, planMatch } from '@hvf/sim';

/**
 * MVP-CTRL-03: a whole match played on touch gives the same state hash, tick by tick, as the
 * same match played on the keyboard. Touch and keys go through the same Command, so the sim
 * cannot tell them apart.
 */
const W = 800;
const H = 400;
/** Seconds of each step of the script: what the touch player does and the keys that match it. */
const SCRIPT: ReadonlyArray<{ seconds: number; touch: (f: TouchFly) => void; keys: string[] }> = [
  { seconds: 1, touch: () => undefined, keys: [] },
  { seconds: 1.5, touch: (f) => f.setButton('up', true), keys: ['Space'] },
  {
    seconds: 2,
    touch: (f) => {
      f.setButton('up', false);
      f.stick.down(1, 100, 300);
      f.stick.move(1, 100, -100);
    },
    keys: ['KeyW'],
  },
  {
    seconds: 1,
    touch: (f) => {
      f.stick.up(1);
      f.setButton('buzz', true);
    },
    keys: ['KeyF'],
  },
  {
    seconds: 1.5,
    touch: (f) => {
      f.setButton('buzz', false);
      f.setButton('down', true);
    },
    keys: ['KeyC'],
  },
  { seconds: 1, touch: (f) => f.setButton('down', false), keys: [] },
];

async function start() {
  const plan = planMatch(42, BEDROOM_GRAYBOX, 'fly', 180);
  const sim = await createMatch({
    seed: 42,
    map: BEDROOM_GRAYBOX,
    agents: plan.agents,
    config: { ...plan.config, countdownSeconds: 0 },
  });
  const flyId = plan.agents.findIndex((a) => a.role === 'fly');
  return { sim, flyId };
}

describe('MVP-CTRL-03 touch match', () => {
  it('a match played on touch has the same hash every tick as the same match on keys', async () => {
    const touchRun = await start();
    const keyRun = await start();
    const f = new TouchFly();
    f.setViewport(W, H);
    const startHash = touchRun.sim.hash();
    let ticks = 0;
    for (const step of SCRIPT) {
      step.touch(f);
      for (let i = 0; i < Math.round(step.seconds * SIM_HZ); i++) {
        const touchCmd = encodeCommand(f.command(false, false));
        const keyCmd = encodeCommand(
          flyCommandFrom({
            keys: new Set(step.keys),
            look: f.look(),
            landed: false,
            assistOff: false,
          }),
        );
        expect([...touchCmd]).toEqual([...keyCmd]);
        touchRun.sim.setCommand(touchRun.flyId, touchCmd);
        keyRun.sim.setCommand(keyRun.flyId, keyCmd);
        touchRun.sim.step();
        keyRun.sim.step();
        expect(touchRun.sim.hash()).toBe(keyRun.sim.hash());
        ticks++;
      }
    }
    // The script really moved the match on: the state is not where it started.
    expect(touchRun.sim.hash()).not.toBe(startHash);
    expect(ticks).toBe(Math.round(8 * SIM_HZ));
  }, 60_000);
});
