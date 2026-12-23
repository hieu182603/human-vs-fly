import { describe, expect, it } from 'vitest';
import { SURFACE_MATERIALS, sweepSphere, v3 } from '@hvf/core';
import {
  BEDROOM_GRAYBOX,
  FLY_SPAWN_COUNT,
  GRAYBOX_ROOM,
  MAPS,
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

  it('names a known material for every surface of every map (MVP-AUD-02)', () => {
    for (const map of Object.values(MAPS))
      for (const s of map.surfaces)
        expect(SURFACE_MATERIALS, `${map.id}/${s.id}`).toContain(s.material);
    const bad = {
      ...GRAYBOX_ROOM,
      surfaces: GRAYBOX_ROOM.surfaces.map((s) =>
        s.id === 'floor' ? { ...s, material: 'cheese' as never } : s,
      ),
    };
    expect(validateMap(bad)).toContain('surface floor: unknown material cheese');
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

describe('MVP-MAP-01 layout', () => {
  const ids = new Set(BEDROOM_GRAYBOX.surfaces.map((s) => s.id));
  const size = (axis: number): number =>
    (BEDROOM_GRAYBOX.bounds.max[axis] as number) - (BEDROOM_GRAYBOX.bounds.min[axis] as number);

  it('gives the bedroom 16.77 square metres without moving the headboard', () => {
    expect(size(0)).toBeCloseTo(3.9, 2);
    expect(size(2)).toBeCloseTo(4.3, 2);
    expect(size(0) * size(2)).toBeCloseTo(16.77, 2);
    expect(BEDROOM_GRAYBOX.bounds.min[2]).toBe(-2);
    expect(size(1)).toBeCloseTo(2.7, 1);
  });

  it('holds every piece of furniture the spec lists', () => {
    for (const id of [
      'mattress',
      'nightstand-left',
      'nightstand-right',
      'lamp-shade',
      'soda-glass',
      'phone',
      'wardrobe',
      'desk',
      'monitor',
      'chair-seat',
      'chair-back',
      'curtain',
      'ceiling',
    ])
      expect(ids.has(id), id).toBe(true);
    expect(BEDROOM_GRAYBOX.switches.map((s) => s.light).sort()).toEqual(['ceiling', 'nightlight']);
  });

  it('declares everything the spec says a map JSON declares', () => {
    for (const key of [
      'surfaces',
      'food',
      'darkZones',
      'hideSpots',
      'props',
      'humanNav',
      'humanStart',
      'flySpawns',
    ] as const)
      expect(BEDROOM_GRAYBOX[key], key).toBeDefined();
    expect(BEDROOM_GRAYBOX.darkZones.length).toBeGreaterThan(0);
    expect(BEDROOM_GRAYBOX.props.length).toBeGreaterThan(0);
  });

  it('survives a JSON round trip unchanged and still validates', () => {
    const copy = JSON.parse(JSON.stringify(BEDROOM_GRAYBOX)) as MapDefinition;
    expect(copy).toEqual(BEDROOM_GRAYBOX);
    expect(validateMap(copy)).toEqual([]);
  });

  it('gives every surface a hardness and a contrast between 0 and 1', () => {
    for (const s of BEDROOM_GRAYBOX.surfaces) {
      expect(['hard', 'soft']).toContain(s.hardness);
      expect(s.contrast ?? 0.8).toBeGreaterThanOrEqual(0);
      expect(s.contrast ?? 0.8).toBeLessThanOrEqual(1);
    }
  });
});

describe('MVP-MAP-04 hiding places', () => {
  it('has the five places of the spec, each on a surface the fly can land on', () => {
    const spots = BEDROOM_GRAYBOX.hideSpots;
    expect(spots.map((h) => h.id).sort()).toEqual(
      ['behind-curtain', 'blanket-fold', 'ceiling', 'lamp-shade', 'under-bed'].sort(),
    );
    for (const h of spots) {
      const surface = BEDROOM_GRAYBOX.surfaces.find((s) => s.id === h.surface);
      expect(surface?.landable, h.id).toBe(true);
      expect(h.light).toBeGreaterThanOrEqual(0);
      expect(h.light).toBeLessThanOrEqual(1);
      expect(h.entry.length, h.id).toBeGreaterThan(0);
    }
  });

  it('the declared entries and the landing spot are clear of every surface', () => {
    const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
    for (const h of BEDROOM_GRAYBOX.hideSpots) {
      const path = [...h.entry, h.position];
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1] as readonly [number, number, number];
        const b = path[i] as readonly [number, number, number];
        const hit = sweepSphere(
          boxes,
          v3(a[0], a[1], a[2]),
          v3(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
          0.004,
          (box) => box.id !== h.surface,
        );
        expect(hit, `${h.id} leg ${i}`).toBeNull();
      }
    }
  });

  it('rejects a hide spot that is not on its surface or has no way in', () => {
    const spot = BEDROOM_GRAYBOX.hideSpots[0];
    if (!spot) throw new Error('no spot');
    const floating: MapDefinition = {
      ...BEDROOM_GRAYBOX,
      hideSpots: [{ ...spot, position: [0.1, 1.5, -0.9] }],
    };
    expect(validateMap(floating).join('\n')).toMatch(/under-bed/);
    const noEntry: MapDefinition = {
      ...BEDROOM_GRAYBOX,
      hideSpots: [{ ...spot, entry: [] }],
    };
    expect(validateMap(noEntry).join('\n')).toMatch(/entry/);
  });
});

describe('human walking graph (MVP-AIH-06)', () => {
  it('fits a walking human along every edge, including the aisle between chair and bed', () => {
    const nav = BEDROOM_GRAYBOX.humanNav;
    const nodes = new Map(nav.nodes.map((node) => [node.id, node.position]));
    const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
    for (const [a, b] of nav.edges) {
      const start = nodes.get(a);
      const end = nodes.get(b);
      if (!start || !end) throw new Error('Missing path endpoint');
      // Match the two body sweeps used by clearWalk in the human AI.
      for (const height of [0.5, 1.25]) {
        const hit = sweepSphere(
          boxes,
          v3(start[0], height, start[2]),
          v3(end[0] - start[0], 0, end[2] - start[2]),
          0.21,
        );
        expect(hit, `${a} to ${b}`).toBeNull();
      }
    }
  });

  it('is connected, in bounds and clear of furniture', () => {
    const nav = BEDROOM_GRAYBOX.humanNav;
    expect(nav.nodes.length).toBeGreaterThanOrEqual(8);
    const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
    for (const n of nav.nodes) {
      const p = n.position;
      for (const b of boxes) {
        if (b.min[1] > 1.2 || b.max[1] < 0.05) continue;
        const inside =
          p[0] > b.min[0] - 0.2 &&
          p[0] < b.max[0] + 0.2 &&
          p[2] > b.min[2] - 0.2 &&
          p[2] < b.max[2] + 0.2;
        expect(inside, `${n.id} against ${b.id}`).toBe(false);
      }
    }
    const broken: MapDefinition = {
      ...BEDROOM_GRAYBOX,
      humanNav: { ...nav, edges: nav.edges.slice(0, 3) },
    };
    expect(validateMap(broken).join('\n')).toMatch(/connected/);
  });
});

describe('MVP-MAP-05 food and annoyance points', () => {
  it('has a soda glass as food and marks which prop it sits in', () => {
    const glass = BEDROOM_GRAYBOX.food.find((f) => f.prop !== undefined);
    expect(glass).toBeDefined();
    const prop = BEDROOM_GRAYBOX.props.find((p) => p.id === glass?.prop);
    expect(prop?.kind).toBe('glass');
  });

  it('rejects food that names a prop the map does not have', () => {
    const bad: MapDefinition = {
      ...BEDROOM_GRAYBOX,
      food: [{ id: 'soda', position: [0, 1, 0], prop: 'nothing' }],
    };
    expect(validateMap(bad).length).toBeGreaterThan(0);
  });
});
