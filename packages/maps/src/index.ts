/**
 * Map data. Every map declares landing surfaces, food sources, dark zones, breakables and human
 * routes (GDD 2.7). Data lives in JSON validated by validateMap, so it can be hot-reloaded.
 */
export type Vec3 = readonly [number, number, number];

export interface Aabb {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface Surface {
  readonly id: string;
  readonly box: Aabb;
  /** Hard surfaces let a strike pinch the fly; soft ones (blanket) absorb it. */
  readonly hardness: 'hard' | 'soft';
  readonly landable: boolean;
}

export interface FoodSource {
  readonly id: string;
  readonly position: Vec3;
}

export interface DarkZone {
  readonly id: string;
  readonly box: Aabb;
  /** 0 = pitch dark, 1 = fully lit. Perception uses it for contrast. */
  readonly light: number;
}

export interface Breakable {
  readonly id: string;
  readonly position: Vec3;
  readonly kind: 'glass' | 'plate' | 'bottle' | 'other';
}

export interface MapDefinition {
  readonly id: string;
  readonly name: string;
  readonly bounds: Aabb;
  readonly surfaces: readonly Surface[];
  readonly food: readonly FoodSource[];
  readonly darkZones: readonly DarkZone[];
  readonly breakables: readonly Breakable[];
  /** Waypoints the human may walk along. */
  readonly humanRoute: readonly Vec3[];
}

function boxValid(b: Aabb): boolean {
  return b.min.every((v, i) => v < (b.max[i] as number));
}

function inside(p: Vec3, b: Aabb): boolean {
  return p.every((v, i) => v >= (b.min[i] as number) && v <= (b.max[i] as number));
}

/** Returns a list of problems; empty means the map is valid. */
export function validateMap(map: MapDefinition): string[] {
  const errors: string[] = [];
  if (!boxValid(map.bounds)) errors.push('bounds: min must be below max on every axis');
  if (!map.surfaces.some((s) => s.landable))
    errors.push('surfaces: at least one landable surface is required');
  const ids = new Set<string>();
  const all = [...map.surfaces, ...map.food, ...map.darkZones, ...map.breakables];
  for (const item of all) {
    if (ids.has(item.id)) errors.push(`duplicate id: ${item.id}`);
    ids.add(item.id);
  }
  for (const s of map.surfaces) if (!boxValid(s.box)) errors.push(`surface ${s.id}: invalid box`);
  for (const z of map.darkZones)
    if (z.light < 0 || z.light > 1) errors.push(`dark zone ${z.id}: light must be 0..1`);
  for (const f of map.food)
    if (!inside(f.position, map.bounds)) errors.push(`food ${f.id}: outside bounds`);
  for (const p of map.humanRoute)
    if (!inside(p, map.bounds)) errors.push('humanRoute: waypoint outside bounds');
  return errors;
}

/** Gray-box test room for Phase 0 prototypes (4 x 2.7 x 3 m). Not the bedroom. */
export const GRAYBOX_ROOM: MapDefinition = {
  id: 'graybox',
  name: 'Gray box',
  bounds: { min: [-2, 0, -1.5], max: [2, 2.7, 1.5] },
  surfaces: [
    {
      id: 'floor',
      box: { min: [-2, -0.05, -1.5], max: [2, 0, 1.5] },
      hardness: 'hard',
      landable: true,
    },
    {
      id: 'ceiling',
      box: { min: [-2, 2.7, -1.5], max: [2, 2.75, 1.5] },
      hardness: 'hard',
      landable: true,
    },
    {
      id: 'table',
      box: { min: [-0.6, 0.72, -0.4], max: [0.6, 0.75, 0.4] },
      hardness: 'hard',
      landable: true,
    },
    {
      id: 'wall-n',
      box: { min: [-2, 0, -1.55], max: [2, 2.7, -1.5] },
      hardness: 'hard',
      landable: true,
    },
  ],
  food: [{ id: 'crumb', position: [0.2, 0.76, 0.1] }],
  darkZones: [
    { id: 'under-table', box: { min: [-0.6, 0, -0.4], max: [0.6, 0.72, 0.4] }, light: 0.15 },
  ],
  breakables: [{ id: 'glass-1', position: [-0.3, 0.8, 0.1], kind: 'glass' }],
  humanRoute: [
    [0, 0, 1],
    [1.2, 0, 1],
  ],
};

/** Maps known to the build, by id. The bedroom (MVP map) joins in M4; the kitchen follows in Alpha. */
export const MAPS: Readonly<Record<string, MapDefinition>> = { [GRAYBOX_ROOM.id]: GRAYBOX_ROOM };
