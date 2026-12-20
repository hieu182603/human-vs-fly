import { describe, expect, it } from 'vitest';
import { poseCounts, readPoseProp } from '@hvf/core';
import {
  BEDROOM_GRAYBOX,
  GRAYBOX_ROOM,
  MAX_DYNAMIC_PROPS,
  type MapDefinition,
  type Surface,
} from '@hvf/maps';
import { createPropsSystem, createPropsWorld, loadRapier } from '@hvf/props';
import { createMatch } from './index.ts';

// The fifth block falls straight onto the sixth. IDs are deliberately out of alphabetical order.
const blocks: Surface[] = [-1, -0.5, 0, 0.5, 1, 1, -1.375, 1.375].map((x, i) => {
  const y = i === 5 ? 0.75 : 1.5;
  return {
    id: `block-${i}`,
    box: { min: [x - 0.05, y - 0.05, 0.95], max: [x + 0.05, y + 0.05, 1.05] },
    hardness: 'hard',
    landable: true,
  };
});
const map: MapDefinition = {
  ...GRAYBOX_ROOM,
  surfaces: [...GRAYBOX_ROOM.surfaces, ...blocks],
  props: blocks.map((s, i) => ({
    id: `prop-${blocks.length - i}`,
    kind: 'other',
    surfaces: [s.id],
    mass: 0.5,
    breakSpeed: null,
    shatters: false,
    damage: 0,
  })),
};

describe('MVP-MAP-06, MVP-PERF-02: dynamic props budget', () => {
  it('creates five moving Rapier bodies on Mobile and eight by default', async () => {
    const rapier = await loadRapier();
    for (const limit of [0, 5, undefined]) {
      const props = createPropsWorld(rapier, map, limit);
      createPropsSystem(props, map);
      expect(props.world.bodies.len()).toBe(limit ?? MAX_DYNAMIC_PROPS);
      props.world.free();
    }
    for (const limit of [-1, 0.5, MAX_DYNAMIC_PROPS + 1])
      expect(() => createPropsWorld(rapier, map, limit)).toThrow(RangeError);
  });

  it('keeps excess props static, visible in pose order and solid to the moving bodies', async () => {
    const setup = { seed: 123, map, agents: [], maxDynamicProps: 5 };
    const a = await createMatch(setup);
    const b = await createMatch(setup);
    for (let i = 0; i < 120; i++) {
      a.step();
      b.step();
      expect(a.hash()).toBe(b.hash());
    }
    const pose = a.writePose();
    expect(poseCounts(pose).props).toBe(8);
    for (let i = 0; i < 4; i++) expect(readPoseProp(pose, i).position[1]).toBeCloseTo(0.05, 2);
    expect(readPoseProp(pose, 4).position[1]).toBeCloseTo(0.85, 2);
    expect(readPoseProp(pose, 5)).toMatchObject({
      index: 5,
      broken: false,
      position: [1, 0.75, 1],
    });
    for (const i of [6, 7]) expect(readPoseProp(pose, i).position[1]).toBe(1.5);
  });

  it('does not change bedroom hashes when both presets can simulate every prop', async () => {
    const setup = { seed: 23, map: BEDROOM_GRAYBOX, agents: [] };
    const desktop = await createMatch(setup);
    const mobile = await createMatch({ ...setup, maxDynamicProps: 5 });
    for (let i = 0; i < 20; i++) {
      desktop.step();
      mobile.step();
      expect(mobile.hash()).toBe(desktop.hash());
    }
  });
});
