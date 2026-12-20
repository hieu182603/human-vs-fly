import { describe, expect, it } from 'vitest';
import { GRAYBOX_ROOM, validateMap, type MapDefinition } from './index.ts';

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
