import { describe, expect, it } from 'vitest';
import {
  BEDROOM_GRAYBOX,
  FLY_SPAWN_COUNT,
  GRAYBOX_ROOM,
  MIN_FLY_SPAWN_DISTANCE,
  toStaticBoxes,
  validateMap,
  type MapDefinition,
} from './index.ts';

describe('validateMap', () => {
  it('accepts the gray-box room', () => {
    expect(validateMap(GRAYBOX_ROOM)).toEqual([]);
  });

  it('rejects a map with no landable surface, duplicate ids and food outside bounds', () => {
    const bad: MapDefinition = {
      ...GRAYBOX_ROOM,
      surfaces: GRAYBOX_ROOM.surfaces.map((s) => ({ ...s, landable: false })),
      food: [
        { id: 'floor', position: [0, 0.1, 0] },
        { id: 'far', position: [10, 0, 0] },
      ],
    };
    const errors = validateMap(bad);
    expect(errors).toContain('surfaces: at least one landable surface is required');
    expect(errors).toContain('duplicate id: floor');
    expect(errors).toContain('food far: outside bounds');
  });
});

describe('bedroom gray box (Phase 0)', () => {
  it('is a valid map in which every surface declares hardness', () => {
    expect(validateMap(BEDROOM_GRAYBOX)).toEqual([]);
    for (const s of BEDROOM_GRAYBOX.surfaces) expect(['hard', 'soft']).toContain(s.hardness);
  });

  it('marks blanket, pillow, mattress and curtain soft and the nightstands hard (MVP-MAP-03)', () => {
    const hardness = Object.fromEntries(BEDROOM_GRAYBOX.surfaces.map((s) => [s.id, s.hardness]));
    for (const id of ['blanket', 'pillow', 'mattress', 'curtain'])
      expect(hardness[id]).toBe('soft');
    for (const id of ['nightstand-left', 'nightstand-right', 'wall-north', 'ceiling'])
      expect(hardness[id]).toBe('hard');
  });

  it('turns surfaces into collision boxes for the sim', () => {
    const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
    expect(boxes).toHaveLength(BEDROOM_GRAYBOX.surfaces.length);
    expect(boxes.find((b) => b.id === 'pillow')?.hardness).toBe('soft');
  });
});

describe('MVP-FLOW-04 match start points', () => {
  it('gives the bedroom 4 fly spawns, each at least 1.5 m from the sleeping face and clear of surfaces', () => {
    expect(BEDROOM_GRAYBOX.flySpawns).toHaveLength(FLY_SPAWN_COUNT);
    for (const p of BEDROOM_GRAYBOX.flySpawns) {
      const d = Math.hypot(
        p[0] - BEDROOM_GRAYBOX.humanFace[0],
        p[1] - BEDROOM_GRAYBOX.humanFace[1],
        p[2] - BEDROOM_GRAYBOX.humanFace[2],
      );
      expect(d).toBeGreaterThanOrEqual(MIN_FLY_SPAWN_DISTANCE);
    }
    expect(validateMap(BEDROOM_GRAYBOX)).toEqual([]);
  });

  it('rejects a spawn too close to the face, inside furniture or outside the room', () => {
    const errors = validateMap({
      ...BEDROOM_GRAYBOX,
      flySpawns: [
        [0.5, 0.9, -1.5], // next to the face
        [1.15, 0.3, -1.8], // inside the right nightstand
        [5, 1, 0], // outside
        [0.2, 1.2, 1.4],
      ],
    });
    expect(errors).toContain("flySpawns[0]: closer than 1.5 m to the human's face");
    expect(errors).toContain('flySpawns[1]: inside or touching nightstand-right');
    expect(errors).toContain('flySpawns[2]: outside bounds');
    expect(errors.some((e) => e.startsWith('flySpawns[3]'))).toBe(false);
  });

  it('requires exactly 4 spawns', () => {
    expect(validateMap({ ...BEDROOM_GRAYBOX, flySpawns: [[0.2, 1.2, 1.4]] })).toContain(
      'flySpawns: exactly 4 points are required',
    );
  });
});
