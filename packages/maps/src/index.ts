import type { StaticBox } from '@hvf/core';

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

/**
 * A loose object the hands can knock over (MVP-HAND-08, MVP-MAP-06). Its collision boxes are
 * ordinary surfaces in `surfaces` (so the fly lands on it); Rapier moves them once it is hit.
 */
export interface PropDef {
  readonly id: string;
  readonly kind: 'lamp' | 'glass' | 'phone' | 'other';
  /** Ids of the surfaces that make up the prop; they move together. */
  readonly surfaces: readonly string[];
  /** kg */
  readonly mass: number;
  /**
   * A sudden change of speed larger than this against the room or another prop breaks it, m/s
   * (the hand itself never breaks a prop directly). null: it never breaks.
   */
  readonly breakSpeed: number | null;
  /** True: it is gone once broken (glass, lamp). False: it stays where it fell (the phone). */
  readonly shatters: boolean;
  /** Damage counted when it breaks or falls (score, MVP-MATCH-03). */
  readonly damage: number;
  /** The light this prop gives (the nightlight); breaking it darkens its zone. */
  readonly light?: 'nightlight';
}

export type RoomLight = 'ceiling' | 'nightlight';

/** A light switch the human can reach with a hand (MVP-HAND-09). */
export interface LightSwitch {
  readonly id: string;
  readonly position: Vec3;
  readonly light: RoomLight;
}

export interface MapDefinition {
  readonly id: string;
  readonly name: string;
  readonly bounds: Aabb;
  readonly surfaces: readonly Surface[];
  readonly food: readonly FoodSource[];
  readonly darkZones: readonly DarkZone[];
  readonly props: readonly PropDef[];
  readonly switches: readonly LightSwitch[];
  /** Waypoints the human may walk along. */
  readonly humanRoute: readonly Vec3[];
  /** Human agent position at match start (the seat point on the bed edge, MVP-FLOW-04). */
  readonly humanStart: Vec3;
  /** Where the human's face is while lying asleep at match start. */
  readonly humanFace: Vec3;
  /** Fly start points; one is drawn at random per match from the seed (MVP-FLOW-04). */
  readonly flySpawns: readonly Vec3[];
}

/** MVP-FLOW-04: the fly starts at least this far from the sleeping human's face, metres. */
export const MIN_FLY_SPAWN_DISTANCE = 1.5;
/** A fly spawn must be at least this clear of every surface, metres. */
export const FLY_SPAWN_CLEARANCE = 0.05;
export const FLY_SPAWN_COUNT = 4;
/** MVP-MAP-06: at most this many Rapier props move at once (5 on the Mobile preset, M5). */
export const MAX_DYNAMIC_PROPS = 8;

function dist(a: Vec3, b: Vec3): number {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  const z = a[2] - b[2];
  return Math.sqrt(x * x + y * y + z * z);
}

/** Distance from a point to a box (0 inside). */
function boxDistance(b: Aabb, p: Vec3): number {
  let sq = 0;
  for (let i = 0; i < 3; i++) {
    const v = p[i] as number;
    const lo = b.min[i] as number;
    const hi = b.max[i] as number;
    const d = v < lo ? lo - v : v > hi ? v - hi : 0;
    sq += d * d;
  }
  return Math.sqrt(sq);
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
  const all = [...map.surfaces, ...map.food, ...map.darkZones, ...map.props, ...map.switches];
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
  if (map.props.length > MAX_DYNAMIC_PROPS)
    errors.push(`props: at most ${MAX_DYNAMIC_PROPS} are allowed`);
  const owner = new Map<string, string>();
  for (const p of map.props) {
    if (p.surfaces.length === 0) errors.push(`prop ${p.id}: needs at least one surface`);
    for (const id of p.surfaces) {
      if (!map.surfaces.some((s) => s.id === id))
        errors.push(`prop ${p.id}: unknown surface ${id}`);
      const other = owner.get(id);
      if (other) errors.push(`prop ${p.id}: surface ${id} already belongs to ${other}`);
      owner.set(id, p.id);
    }
    if (!(p.mass > 0)) errors.push(`prop ${p.id}: mass must be above 0`);
    if (p.breakSpeed !== null && !(p.breakSpeed > 0))
      errors.push(`prop ${p.id}: breakSpeed must be above 0 or null`);
    if (!(p.damage >= 0)) errors.push(`prop ${p.id}: damage must be 0 or more`);
  }
  for (const sw of map.switches)
    if (!inside(sw.position, map.bounds)) errors.push(`switch ${sw.id}: outside bounds`);
  if (!inside(map.humanStart, map.bounds)) errors.push('humanStart: outside bounds');
  if (!inside(map.humanFace, map.bounds)) errors.push('humanFace: outside bounds');
  if (map.flySpawns.length !== FLY_SPAWN_COUNT)
    errors.push(`flySpawns: exactly ${FLY_SPAWN_COUNT} points are required`);
  map.flySpawns.forEach((p, i) => {
    if (!inside(p, map.bounds)) errors.push(`flySpawns[${i}]: outside bounds`);
    if (dist(p, map.humanFace) < MIN_FLY_SPAWN_DISTANCE)
      errors.push(`flySpawns[${i}]: closer than ${MIN_FLY_SPAWN_DISTANCE} m to the human's face`);
    for (const s of map.surfaces)
      if (boxDistance(s.box, p) < FLY_SPAWN_CLEARANCE)
        errors.push(`flySpawns[${i}]: inside or touching ${s.id}`);
  });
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
  props: [],
  switches: [],
  humanRoute: [
    [0, 0, 1],
    [1.2, 0, 1],
  ],
  humanStart: [0, 0.5, 1],
  humanFace: [0, 1.2, 1],
  flySpawns: [
    [-1.5, 1.5, -1],
    [1.5, 1.5, -1],
    [-1.5, 2.2, 0.8],
    [1.5, 2.2, 0.8],
  ],
};

const box = (
  id: string,
  min: Vec3,
  max: Vec3,
  hardness: 'hard' | 'soft',
  landable = true,
): Surface => ({ id, box: { min, max }, hardness, landable });

/**
 * Phase 0 bedroom gray box: the MVP room (spec MVP-MAP-01, 3.5 x 2.7 x 4 m) built from plain
 * boxes so flight, hands and hit rules can be tested in the real layout before any art exists.
 * Sizes are proposals; the final layout and art arrive in M3 and M4. Hard and soft surfaces
 * follow MVP-MAP-03.
 */
export const BEDROOM_GRAYBOX: MapDefinition = {
  id: 'bedroom-graybox',
  name: 'Phòng ngủ (khối xám)',
  bounds: { min: [-1.75, 0, -2], max: [1.75, 2.7, 2] },
  surfaces: [
    box('floor', [-1.75, -0.05, -2], [1.75, 0, 2], 'hard'),
    box('ceiling', [-1.75, 2.7, -2], [1.75, 2.75, 2], 'hard'),
    box('wall-north', [-1.8, 0, -2.05], [1.8, 2.7, -2], 'hard'),
    box('wall-south', [-1.8, 0, 2], [1.8, 2.7, 2.05], 'hard'),
    box('wall-west', [-1.8, 0, -2], [-1.75, 2.7, 2], 'hard'),
    box('wall-east', [1.75, 0, -2], [1.8, 2.7, 2], 'hard'),
    box('headboard', [-0.85, 0, -2], [0.85, 1.05, -1.94], 'hard'),
    box('mattress', [-0.8, 0.2, -1.94], [0.8, 0.5, 0.06], 'soft'),
    box('blanket', [-0.8, 0.5, -1.2], [0.8, 0.54, 0.06], 'soft'),
    box('pillow', [-0.7, 0.5, -1.9], [0.7, 0.62, -1.5], 'soft'),
    box('nightstand-left', [-1.4, 0, -2], [-0.9, 0.55, -1.55], 'hard'),
    box('nightstand-right', [0.9, 0, -2], [1.4, 0.55, -1.55], 'hard'),
    box('lamp-base', [1.2, 0.55, -1.93], [1.3, 0.85, -1.83], 'hard'),
    box('lamp-shade', [1.13, 0.85, -2], [1.37, 1.03, -1.76], 'hard'),
    box('soda-glass', [-1.21, 0.55, -1.81], [-1.15, 0.67, -1.75], 'hard'),
    box('phone', [0.98, 0.55, -1.76], [1.06, 0.558, -1.6], 'hard'),
    box('wardrobe', [-1.75, 0, 0.6], [-1.15, 2.1, 1.8], 'hard'),
    box('curtain', [1.68, 0.3, -0.8], [1.75, 2.4, 0.8], 'soft'),
    box('ceiling-lamp', [-0.2, 2.55, -0.2], [0.2, 2.7, 0.2], 'hard'),
  ],
  food: [{ id: 'soda', position: [-1.18, 0.68, -1.78] }],
  darkZones: [
    { id: 'under-bed', box: { min: [-0.8, 0, -1.94], max: [0.8, 0.2, 0.06] }, light: 0.05 },
  ],
  // Values are first proposals, tuned with playtests (M7).
  props: [
    {
      id: 'lamp',
      kind: 'lamp',
      surfaces: ['lamp-base', 'lamp-shade'],
      mass: 1.2,
      breakSpeed: 2,
      shatters: true,
      damage: 150,
      light: 'nightlight',
    },
    {
      id: 'glass',
      kind: 'glass',
      surfaces: ['soda-glass'],
      mass: 0.25,
      breakSpeed: 2.5,
      shatters: true,
      damage: 50,
    },
    // A fall to the floor counts as damage (MVP-MATCH-03); the phone stays where it lands.
    {
      id: 'mobile',
      kind: 'phone',
      surfaces: ['phone'],
      mass: 0.18,
      breakSpeed: 2.5,
      shatters: false,
      damage: 200,
    },
  ],
  switches: [
    // Beside the door, on the wall at the foot of the bed.
    { id: 'switch-ceiling', position: [-0.6, 1.2, 1.99], light: 'ceiling' },
    // Pull switch on the nightlight's cord, on the right nightstand.
    { id: 'switch-nightlight', position: [1.15, 0.58, -1.62], light: 'nightlight' },
  ],
  humanRoute: [
    [0.75, 0, -1.3],
    [0.75, 0, 1.5],
  ],
  humanStart: [0.75, 0.5, -1.3],
  // Lying on the back, head on the pillow (seat point + @hvf/hands lyingEye).
  humanFace: [0.35, 0.72, -1.68],
  flySpawns: [
    [-1.0, 1.5, 1.2], // by the door, next to the wardrobe
    [1.4, 1.6, 0.4], // in front of the curtain
    [-1.3, 2.2, -1.2], // high above the left nightstand
    [0.2, 1.2, 1.4], // past the foot of the bed
  ],
};

/** Collision boxes for the sim systems (flight, hands, hit). */
export function toStaticBoxes(map: MapDefinition): StaticBox[] {
  return map.surfaces.map((s) => ({
    id: s.id,
    min: s.box.min,
    max: s.box.max,
    hardness: s.hardness,
    landable: s.landable,
  }));
}

/** Maps known to the build, by id. The finished bedroom (MVP map) arrives in M3 and M4; the kitchen follows in Alpha. */
export const MAPS: Readonly<Record<string, MapDefinition>> = {
  [GRAYBOX_ROOM.id]: GRAYBOX_ROOM,
  [BEDROOM_GRAYBOX.id]: BEDROOM_GRAYBOX,
};
