import { SURFACE_MATERIALS, type StaticBox, type SurfaceMaterial } from '@hvf/core';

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
  /** What it is made of, for the impact sound (MVP-AUD-02). Every map in MAPS must name it. */
  readonly material?: SurfaceMaterial;
  /**
   * How well a fly stands out against this surface, 0..1 (1: a dark fly on white linen, 0: invisible).
   * Perception uses it for the human's chance to see a fly (MVP-AIH-01). 0.8 when left out.
   */
  readonly contrast?: number;
}

export interface FoodSource {
  readonly id: string;
  readonly position: Vec3;
  /** Id of the prop this food sits in (the glass); when that prop spills the source moves to the floor (MVP-MAP-05). */
  readonly prop?: string;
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

/**
 * A place the fly can hide (MVP-MAP-04): it lands on `surface` at `position`, facing `normal`, and
 * reaches it through the open-air points of `entry` in order (the last one is where the final
 * approach to the landing point starts). `light` is how bright it is there, 0..1.
 */
export interface HideSpot {
  readonly id: string;
  readonly surface: string;
  readonly position: Vec3;
  readonly normal: Vec3;
  readonly entry: readonly Vec3[];
  readonly light: number;
}

/** A point on the floor the human can walk through (MVP-AIH-06); y is the floor height. */
export interface NavNode {
  readonly id: string;
  readonly position: Vec3;
}

/** The walkable graph of a map: nodes and the pairs of node ids a person can walk between. */
export interface HumanNav {
  readonly nodes: readonly NavNode[];
  readonly edges: readonly (readonly [string, string])[];
}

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
  /** Hiding places of the fly (MVP-MAP-04). */
  readonly hideSpots: readonly HideSpot[];
  /** Walkable graph the human AI follows when it searches and chases (MVP-AIH-06). */
  readonly humanNav: HumanNav;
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
  for (const s of map.surfaces)
    if (s.material !== undefined && !SURFACE_MATERIALS.includes(s.material))
      errors.push(`surface ${s.id}: unknown material ${s.material}`);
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
  errors.push(...validateHideSpots(map), ...validateNav(map));
  for (const s of map.surfaces) {
    if (s.hardness !== 'hard' && s.hardness !== 'soft')
      errors.push(`surface ${s.id}: hardness must be hard or soft`);
    if (s.contrast !== undefined && (s.contrast < 0 || s.contrast > 1))
      errors.push(`surface ${s.id}: contrast must be 0..1`);
  }
  for (const f of map.food) {
    if (f.prop !== undefined && !map.props.some((p) => p.id === f.prop))
      errors.push(`food ${f.id}: unknown prop ${f.prop}`);
  }
  return errors;
}

/** How far a hide spot or its entry may be from a box face and still count as touching it, metres. */
const FACE_TOLERANCE = 0.02;

/** Distance from the point to the face of a box the unit axis normal points out of (large when off the face). */
function faceDistance(b: Aabb, p: Vec3, n: Vec3): number {
  for (let i = 0; i < 3; i++) {
    const ni = n[i] as number;
    if (ni === 0) continue;
    const plane = ni > 0 ? (b.max[i] as number) : (b.min[i] as number);
    const off = ((p[i] as number) - plane) * (ni > 0 ? 1 : -1);
    for (let j = 0; j < 3; j++) {
      if (j === i) continue;
      const v = p[j] as number;
      if (v < (b.min[j] as number) - FACE_TOLERANCE || v > (b.max[j] as number) + FACE_TOLERANCE)
        return Infinity;
    }
    return off;
  }
  return Infinity;
}

/** Hiding places (MVP-MAP-04): on a real surface face, with an entry in the open and a light level. */
function validateHideSpots(map: MapDefinition): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const h of map.hideSpots) {
    if (seen.has(h.id)) errors.push(`duplicate hide spot id: ${h.id}`);
    seen.add(h.id);
    const s = map.surfaces.find((x) => x.id === h.surface);
    if (!s) {
      errors.push(`hide spot ${h.id}: unknown surface ${h.surface}`);
      continue;
    }
    if (!s.landable) errors.push(`hide spot ${h.id}: surface ${h.surface} is not landable`);
    const axes = h.normal.filter((v) => v !== 0);
    if (axes.length !== 1 || Math.abs(axes[0] as number) !== 1)
      errors.push(`hide spot ${h.id}: normal must be a unit axis`);
    else {
      const d = faceDistance(s.box, h.position, h.normal);
      if (!(d >= 0 && d <= FACE_TOLERANCE))
        errors.push(`hide spot ${h.id}: position is not on the face of ${h.surface}`);
    }
    if (h.light < 0 || h.light > 1) errors.push(`hide spot ${h.id}: light must be 0..1`);
    if (h.entry.length === 0) errors.push(`hide spot ${h.id}: needs an entry`);
    for (const p of [h.position, ...h.entry])
      if (!inside(p, map.bounds)) errors.push(`hide spot ${h.id}: point outside bounds`);
    for (const p of h.entry)
      for (const o of map.surfaces)
        if (boxDistance(o.box, p) < 0.005) errors.push(`hide spot ${h.id}: entry inside ${o.id}`);
  }
  return errors;
}

/** The walking graph (MVP-AIH-06): nodes in bounds, edges between known nodes, one connected piece. */
function validateNav(map: MapDefinition): string[] {
  const errors: string[] = [];
  const nodes = map.humanNav.nodes;
  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length) errors.push('humanNav: duplicate node id');
  for (const n of nodes)
    if (!inside(n.position, map.bounds)) errors.push(`humanNav: node ${n.id} outside bounds`);
  for (const [a, b] of map.humanNav.edges)
    if (!ids.has(a) || !ids.has(b)) errors.push(`humanNav: edge ${a}-${b} has an unknown node`);
  if (nodes.length > 0 && errors.length === 0) {
    const reach = new Set<string>([(nodes[0] as NavNode).id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [a, b] of map.humanNav.edges) {
        if (reach.has(a) !== reach.has(b)) {
          reach.add(a);
          reach.add(b);
          grew = true;
        }
      }
    }
    if (reach.size !== nodes.length) errors.push('humanNav: the graph is not connected');
  }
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
      material: 'wood',
      landable: true,
    },
    {
      id: 'ceiling',
      box: { min: [-2, 2.7, -1.5], max: [2, 2.75, 1.5] },
      hardness: 'hard',
      material: 'wall',
      landable: true,
    },
    {
      id: 'table',
      box: { min: [-0.6, 0.72, -0.4], max: [0.6, 0.75, 0.4] },
      hardness: 'hard',
      material: 'wood',
      landable: true,
    },
    {
      id: 'wall-n',
      box: { min: [-2, 0, -1.55], max: [2, 2.7, -1.5] },
      hardness: 'hard',
      material: 'wall',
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
  hideSpots: [],
  humanNav: {
    nodes: [
      { id: 'a', position: [0, 0, 1] },
      { id: 'b', position: [1.2, 0, 1] },
    ],
    edges: [['a', 'b']],
  },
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
  material: SurfaceMaterial,
  contrast = 0.8,
  landable = true,
): Surface => ({ id, box: { min, max }, hardness, material, landable, contrast });

// Grow from the headboard, so the bed, the human's reach and the movable props stay put.
const WEST = -1.95;
const EAST = 1.95;
const SOUTH = 2.3;

/**
 * Bedroom collision layout (MVP-MAP-01, 3.9 x 2.7 x 4.3 m). Keep the original id for saved
 * matches. The renderer anchors its furniture to these boxes by surface id.
 */
export const BEDROOM_GRAYBOX: MapDefinition = {
  id: 'bedroom-graybox',
  name: 'Phòng ngủ',
  bounds: { min: [WEST, 0, -2], max: [EAST, 2.7, SOUTH] },
  surfaces: [
    box('floor', [WEST, -0.05, -2], [EAST, 0, SOUTH], 'hard', 'wood', 0.6),
    box('ceiling', [WEST, 2.7, -2], [EAST, 2.75, SOUTH], 'hard', 'wall', 0.85),
    box('wall-north', [WEST - 0.05, 0, -2.05], [EAST + 0.05, 2.7, -2], 'hard', 'wall', 0.8),
    box(
      'wall-south',
      [WEST - 0.05, 0, SOUTH],
      [EAST + 0.05, 2.7, SOUTH + 0.05],
      'hard',
      'wall',
      0.8,
    ),
    box('wall-west', [WEST - 0.05, 0, -2], [WEST, 2.7, SOUTH], 'hard', 'wall', 0.8),
    box('wall-east', [EAST, 0, -2], [EAST + 0.05, 2.7, SOUTH], 'hard', 'wall', 0.8),
    box('headboard', [-0.85, 0, -2], [0.85, 1.05, -1.94], 'hard', 'wood', 0.5),
    box('mattress', [-0.8, 0.2, -1.94], [0.8, 0.5, 0.06], 'soft', 'fabric', 0.8),
    box('blanket', [-0.8, 0.5, -1.2], [0.8, 0.54, 0.06], 'soft', 'fabric', 0.7),
    // A ridge of the blanket: its foot-side face is a fold the fly can hide in.
    box('blanket-fold', [-0.5, 0.54, -0.7], [0.5, 0.6, -0.5], 'soft', 'fabric', 0.7),
    box('pillow', [-0.7, 0.5, -1.9], [0.7, 0.62, -1.5], 'soft', 'fabric', 1),
    box('nightstand-left', [-1.4, 0, -2], [-0.9, 0.55, -1.55], 'hard', 'wood', 0.5),
    box('nightstand-right', [0.9, 0, -2], [1.4, 0.55, -1.55], 'hard', 'wood', 0.5),
    box('lamp-base', [1.2, 0.55, -1.93], [1.3, 0.85, -1.83], 'hard', 'plastic', 0.5),
    box('lamp-shade', [1.13, 0.85, -2], [1.37, 1.03, -1.76], 'hard', 'plastic', 0.9),
    box('soda-glass', [-1.21, 0.55, -1.81], [-1.15, 0.67, -1.75], 'hard', 'glass', 0.6),
    box('phone', [0.98, 0.55, -1.76], [1.06, 0.558, -1.6], 'hard', 'plastic', 0.3),
    box('wardrobe', [WEST, 0, SOUTH - 1.4], [WEST + 0.6, 2.1, SOUTH - 0.2], 'hard', 'wood', 0.4),
    // The curtain hangs 6 cm off the east wall, so a fly can hide in the gap behind it.
    box('curtain', [EAST - 0.14, 0.3, -0.8], [EAST - 0.06, 2.4, 0.8], 'soft', 'fabric', 0.5),
    box('ceiling-lamp', [-0.2, 2.55, -0.2], [0.2, 2.7, 0.2], 'hard', 'plastic', 0.9),
    // Leave the aisle open along the west side of the bed, including the chair tucked in.
    box('desk', [WEST, 0.71, -1.28], [WEST + 0.26, 0.75, 0.43], 'hard', 'wood', 0.6),
    box('monitor', [WEST, 0.89, -0.71], [WEST + 0.06, 1.32, 0.09], 'hard', 'glass', 0.95),
    box(
      'chair-seat',
      [WEST + 0.02, 0.42, -0.64],
      [WEST + 0.35, 0.48, -0.22],
      'soft',
      'fabric',
      0.4,
    ),
    box(
      'chair-back',
      [WEST + 0.34, 0.46, -0.64],
      [WEST + 0.41, 1.14, -0.22],
      'soft',
      'fabric',
      0.4,
    ),
  ],
  food: [{ id: 'soda', position: [-1.18, 0.68, -1.78], prop: 'glass' }],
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
    { id: 'switch-ceiling', position: [-0.6, 1.2, SOUTH - 0.01], light: 'ceiling' },
    // Pull switch on the nightlight's cord, on the right nightstand.
    { id: 'switch-nightlight', position: [1.15, 0.58, -1.62], light: 'nightlight' },
  ],
  humanRoute: [
    [0.75, 0, -1.3],
    [0.75, 0, 1.5],
  ],
  // MVP-MAP-04: five hiding places. Each has an entry through open air and a landing on a face.
  hideSpots: [
    {
      id: 'under-bed',
      surface: 'mattress',
      position: [0.1, 0.2, -0.9],
      normal: [0, -1, 0],
      entry: [
        [1.0, 0.1, -0.9],
        [0.1, 0.1, -0.9],
      ],
      light: 0.05,
    },
    {
      id: 'behind-curtain',
      surface: 'wall-east',
      position: [EAST, 1.2, 0],
      normal: [-1, 0, 0],
      entry: [
        [EAST - 0.3, 2.55, 0],
        [EAST - 0.03, 2.55, 0],
        [EAST - 0.03, 1.2, 0],
      ],
      light: 0.2,
    },
    {
      id: 'blanket-fold',
      surface: 'blanket-fold',
      position: [0, 0.57, -0.5],
      normal: [0, 0, 1],
      entry: [
        [0, 0.9, 0.8],
        [0, 0.57, -0.3],
      ],
      light: 0.5,
    },
    {
      id: 'ceiling',
      surface: 'ceiling',
      position: [0.9, 2.7, -0.9],
      normal: [0, -1, 0],
      entry: [
        [0.9, 2.2, -0.9],
        [0.9, 2.55, -0.9],
      ],
      light: 0.3,
    },
    {
      id: 'lamp-shade',
      surface: 'lamp-shade',
      position: [1.16, 0.85, -1.85],
      normal: [0, -1, 0],
      entry: [
        [1.1, 0.72, -1.7],
        [1.16, 0.72, -1.85],
      ],
      light: 0.6,
    },
  ],
  // MVP-AIH-06: the walking paths leave room for the body between the chair and bed.
  humanNav: {
    nodes: [
      { id: 'bed-head', position: [1.15, 0, -1.3] },
      { id: 'right-mid', position: [1.15, 0, -0.5] },
      { id: 'right-foot', position: [1.15, 0, 0.5] },
      { id: 'foot-right', position: [0.9, 0, 1.3] },
      { id: 'foot-mid', position: [0, 0, 1.3] },
      { id: 'door', position: [-0.6, 0, SOUTH - 0.5] },
      { id: 'foot-left', position: [-0.7, 0, 0.9] },
      { id: 'left-foot', position: [-0.95, 0, 0.35] },
      { id: 'left-mid', position: [-1.28, 0, 0.25] },
      { id: 'left-head', position: [-1.28, 0, -1] },
    ],
    edges: [
      ['bed-head', 'right-mid'],
      ['right-mid', 'right-foot'],
      ['right-foot', 'foot-right'],
      ['foot-right', 'foot-mid'],
      ['foot-mid', 'door'],
      ['door', 'foot-left'],
      ['foot-mid', 'foot-left'],
      ['foot-left', 'left-foot'],
      ['left-foot', 'left-mid'],
      ['left-mid', 'left-head'],
    ],
  },
  humanStart: [0.75, 0.5, -1.3],
  // Lying on the back, head on the pillow (seat point + @hvf/hands lyingEye).
  humanFace: [0.35, 1.02, -1.52],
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

/** Maps known to the build, by id. */
export const MAPS: Readonly<Record<string, MapDefinition>> = {
  [GRAYBOX_ROOM.id]: GRAYBOX_ROOM,
  [BEDROOM_GRAYBOX.id]: BEDROOM_GRAYBOX,
};
