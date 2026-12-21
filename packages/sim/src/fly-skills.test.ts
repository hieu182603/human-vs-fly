import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  SIM_HZ,
  createWorld,
  decodeCommand,
  encodeCommand,
  interpolatePose,
  readPoseFly,
  v3,
  type FlySpecies,
  type StaticBox,
  type Vec3,
} from '@hvf/core';
import { createFlightSystem } from '@hvf/flight';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { Simulation, defaultSave, loadSave, planMatch } from './index.ts';

const wall: StaticBox = {
  id: 'wall',
  min: [0.27, 0, -1],
  max: [0.3, 2, 1],
  landable: true,
  hardness: 'hard',
};

function press(skillSeq: number, thrust: Vec3 = [0, 0, 0]) {
  return encodeCommand({
    kind: CommandKind.Fly,
    thrust,
    look: [0, 0, -1],
    flags: 0,
    boost: 0,
    skillSeq,
  });
}

function setup(species: FlySpecies, boxes: readonly StaticBox[] = []) {
  const world = createWorld(7, [
    { role: 'fly', controller: 'local-player', spawn: [0, 1, 0], species },
  ]);
  const flight = createFlightSystem(boxes);
  const sim = new Simulation(world, [flight], { flight });
  const fly = flight.get(0);
  const agent = world.agents[0];
  if (!fly || !agent) throw new Error('Missing test fly');
  function advance(ticks: number) {
    for (let i = 0; i < ticks; i++) sim.step(false);
  }
  return { sim, fly, flight, agent, advance, pose: () => readPoseFly(sim.writePose(), 0) };
}

describe('one ability per fly', () => {
  it('keeps the 32-byte command layout and wraps the press counter', () => {
    expect(press(1).byteLength).toBe(32);
    expect(decodeCommand(press(32767))).toMatchObject({ skillSeq: 32767 });
    expect(decodeCommand(press(32768))).toMatchObject({ skillSeq: 0 });
    expect(decodeCommand(press(32769))).toMatchObject({ skillSeq: 1 });
  });

  it.each([
    ['housefly', 0.16, 5],
    ['bluebottle', 2, 15],
    ['sandfly', 3, 12],
    ['fruitfly', 4, 18],
  ] as const)(
    '%s starts immediately with no stamina and needs a fresh press after cooldown',
    (species, seconds, cooldown) => {
      const { sim, fly, advance, pose } = setup(species);
      fly.stamina = 0;
      fly.exhausted = true;
      sim.setCommand(0, press(1));
      expect(sim.step(false)).toContainEqual({ type: 'FlySkillUsed', fly: 0, tick: 0, species });
      const duration = Math.round(seconds * SIM_HZ);
      expect(pose()).toMatchObject({
        species,
        skillTicks: duration,
        cooldownTicks: cooldown * SIM_HZ,
      });
      expect(fly.stamina).toBeGreaterThan(0);
      sim.setCommand(0, press(2));
      advance(duration - 1);
      expect(fly.skillTicks).toBe(1);
      advance(1);
      expect(pose()).toMatchObject({ skillTicks: 0, clones: [] });
      advance(cooldown * SIM_HZ - duration - 1);
      expect(fly.cooldownTicks).toBe(1);
      advance(1);
      expect(pose()).toMatchObject({ cooldownTicks: 0, skillTicks: 0 });
      sim.setCommand(0, press(3));
      advance(1);
      expect(fly.skillTicks).toBe(duration);
    },
  );

  it('dashes along the input even after release and stops on a thin wall', () => {
    for (const collision of [true, false]) {
      const { sim, advance, agent, fly } = setup('housefly', collision ? [wall] : []);
      sim.setCommand(0, press(1, [1, 0, 0]));
      advance(1);
      sim.setCommand(0, press(1));
      advance(18);
      expect(agent.position[0]).toBeCloseTo(collision ? 0.266 : (5.5 * 19) / SIM_HZ, 3);
      expect(agent.position[2]).toBeCloseTo(0, 5);
      expect(fly.skillTicks).toBe(collision ? 0 : 1);
    }
  });

  it('launches away from a supporting surface and never queues an input made while stunned', () => {
    const { sim, fly, agent, flight, advance } = setup('housefly');
    flight.stun(sim.world, 0, v3(0, 1, 0), v3(0, 0, 0), 'weak');
    sim.setCommand(0, press(1));
    advance(1);
    expect(fly.cooldownTicks).toBe(0);
    fly.mode = 'landed';
    fly.normal = v3(0, 1, 0);
    advance(1);
    expect(fly.skillTicks).toBe(0);
    sim.setCommand(0, press(2, [0, -1, 0]));
    advance(1);
    expect(fly.mode).toBe('flying');
    expect(agent.position[1]).toBeGreaterThan(1);
  });

  it('carries three separate decoys through poses and clears reused buffers when caught', () => {
    const { sim, flight, advance, pose } = setup('fruitfly', [wall]);
    sim.setCommand(0, press(1));
    advance(24);
    const a = sim.writePose();
    const first = readPoseFly(a, 0).clones;
    expect(new Set(first.map((p) => p.join(','))).size).toBe(3);
    expect(sim.world.agents).toHaveLength(1);
    advance(12);
    const b = sim.writePose();
    const second = pose().clones;
    const mid = readPoseFly(interpolatePose(a, b, 0.5, new Float32Array(b.length)), 0);
    for (const [i, p] of second.entries()) {
      expect(p[0]).toBeLessThan(0.27);
      expect(p).not.toEqual(first[i]);
      expect(mid.clones[i]?.[0]).toBeCloseTo((p[0] + (first[i]?.[0] ?? 0)) / 2, 6);
    }
    const replay = setup('fruitfly', [wall]);
    replay.sim.setCommand(0, press(1));
    replay.advance(36);
    expect(replay.sim.hash()).toBe(sim.hash());
    flight.hold(sim.world, 0, v3(0, 1, 0));
    expect(readPoseFly(sim.writePose(b), 0)).toMatchObject({ skillTicks: 0, clones: [] });
  });

  it('keeps the selected species for both roles and defaults old or unknown saves to housefly', () => {
    const save = defaultSave();
    delete save.lastMatch.species;
    expect(loadSave(save).data.lastMatch.species).toBe('housefly');
    expect(
      loadSave({ ...save, lastMatch: { ...save.lastMatch, species: 'unknown' } }).data.lastMatch
        .species,
    ).toBe('housefly');
    save.lastMatch.species = 'sandfly';
    const choice = loadSave(save).data.lastMatch.species;
    for (const role of ['human', 'fly'] as const) {
      expect(planMatch(7, BEDROOM_GRAYBOX, role, 180, undefined, choice).agents[1]).toMatchObject({
        species: 'sandfly',
        controller: role === 'fly' ? 'local-player' : 'ai',
      });
    }
  });
});
