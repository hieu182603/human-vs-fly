import { v3, vDist, type StaticBox, type V3 } from '@hvf/core';
import type { HideSpot, MapDefinition } from '@hvf/maps';
import type { LightsView } from './types.ts';

/**
 * What an agent knows about the room without looking: the layout it lives in (MVP-AIH-06, the
 * routes and hiding places declared in the map; MVP-AIF-04). It is static map data, never the
 * opponent's state. The obstacle and food lists are live, so a lamp that fell or a glass that
 * spilled shows up the moment it happens. The AI packages import only this package, so they get
 * the map through here.
 */

/** Palm centre reach from the shoulder, metres (same as @hvf/hands DEFAULT_HAND_PARAMS.reach). */
export const HAND_REACH = 1;
/** Half size of the human's head: across, up, front to back, metres (same as @hvf/hands headHalfExtents). */
export const HEAD_HALF: readonly [number, number, number] = [0.26, 0.29, 0.27];
/** A light switch can be used when a shoulder is this close, metres (same as @hvf/sim SWITCH_REACH). */
export const SWITCH_REACH = 0.9;

export interface FoodPoint {
  readonly id: string;
  readonly position: V3;
}

export interface KnownSwitch {
  readonly id: string;
  readonly position: V3;
  readonly light: 'ceiling' | 'nightlight';
}

export interface KnownHideSpot {
  readonly id: string;
  readonly surface: string;
  readonly position: V3;
  readonly normal: V3;
  readonly entry: readonly V3[];
  readonly light: number;
}

export interface NavGraph {
  readonly ids: readonly string[];
  readonly positions: readonly V3[];
  /** Neighbour indices of each node. */
  readonly neighbours: readonly (readonly number[])[];
}

export interface MapKnowledge {
  readonly mapId: string;
  readonly bounds: { readonly min: V3; readonly max: V3 };
  /** Every surface of the room as a box, live (moved props included). */
  obstacles(): readonly StaticBox[];
  /** Food the fly can eat now, live (a spilled glass adds a puddle). */
  food(): readonly FoodPoint[];
  readonly hideSpots: readonly KnownHideSpot[];
  readonly nav: NavGraph;
  readonly switches: readonly KnownSwitch[];
  /** Surfaces of the glass of soda (a fly landing on it annoys the human, MVP-AIH-05). */
  readonly glassSurfaces: ReadonlySet<string>;
  /** Where the nightlight stands, or null when the map has none. */
  readonly lampPosition: V3 | null;
  /** Where the sleeper's face is at the start of a match: the fly knows a person sleeps in the bed before it sees them. */
  readonly humanFace: V3;
  /** How well a fly stands out against a surface, 0..1. */
  contrastOf(surfaceId: string): number;
  /** 0 = dark, 1 = bright: the light at a point for the lights now on (MVP-MAP-02, MVP-MAP-06). */
  lightAt(p: V3, lights: LightsView): number;
  /** Hardness of the surface touching the point (within 1.5 cm), or null in open air. */
  hardnessAt(p: V3): 'hard' | 'soft' | null;
}

/** Brightness with every light off: only the street light through the curtain. */
export const LIGHT_OFF = 0.1;
/** Brightness at the foot of the nightlight, and how fast it fades with distance (MVP-MAP-02). */
export const NIGHTLIGHT_PEAK = 0.67;
export const NIGHTLIGHT_BASE = 0.12;
export const NIGHTLIGHT_RANGE = 2.2;

const toV3 = (p: readonly [number, number, number]): V3 => v3(p[0], p[1], p[2]);

export interface LiveMapData {
  readonly obstacles: () => readonly StaticBox[];
  readonly food?: () => readonly FoodPoint[];
}

export function buildKnowledge(map: MapDefinition, live: LiveMapData): MapKnowledge {
  const lampDef = map.props.find((p) => p.light === 'nightlight');
  const lampBoxes = lampDef ? map.surfaces.filter((s) => lampDef.surfaces.includes(s.id)) : [];
  let lampPosition: V3 | null = null;
  if (lampBoxes.length > 0) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const s of lampBoxes)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i] as number, s.box.min[i] as number);
        hi[i] = Math.max(hi[i] as number, s.box.max[i] as number);
      }
    lampPosition = v3(
      ((lo[0] as number) + (hi[0] as number)) / 2,
      ((lo[1] as number) + (hi[1] as number)) / 2,
      ((lo[2] as number) + (hi[2] as number)) / 2,
    );
  }
  const contrast = new Map(map.surfaces.map((s) => [s.id, s.contrast ?? 0.8]));
  const staticFood: FoodPoint[] = map.food.map((f) => ({ id: f.id, position: toV3(f.position) }));
  const glass = new Set(
    map.props.filter((p) => p.kind === 'glass').flatMap((p) => [...p.surfaces]),
  );
  const index = new Map(map.humanNav.nodes.map((n, i) => [n.id, i]));
  const neighbours: number[][] = map.humanNav.nodes.map(() => []);
  for (const [a, b] of map.humanNav.edges) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined) continue;
    (neighbours[i] as number[]).push(j);
    (neighbours[j] as number[]).push(i);
  }
  const hideSpots: KnownHideSpot[] = map.hideSpots.map((h: HideSpot) => ({
    id: h.id,
    surface: h.surface,
    position: toV3(h.position),
    normal: toV3(h.normal),
    entry: h.entry.map(toV3),
    light: h.light,
  }));

  return {
    mapId: map.id,
    bounds: { min: toV3(map.bounds.min), max: toV3(map.bounds.max) },
    obstacles: live.obstacles,
    food: live.food ?? (() => staticFood),
    hideSpots,
    nav: {
      ids: map.humanNav.nodes.map((n) => n.id),
      positions: map.humanNav.nodes.map((n) => toV3(n.position)),
      neighbours,
    },
    switches: map.switches.map((s) => ({
      id: s.id,
      position: toV3(s.position),
      light: s.light,
    })),
    glassSurfaces: glass,
    lampPosition,
    humanFace: toV3(map.humanFace),
    contrastOf: (id) => contrast.get(id) ?? 0.8,
    lightAt(p, lights) {
      let level = LIGHT_OFF;
      if (lights.ceiling) level = 1;
      else if (lights.nightlight && !lights.nightlightBroken && lampPosition) {
        const near = 1 - vDist(p, lampPosition) / NIGHTLIGHT_RANGE;
        level = NIGHTLIGHT_BASE + (NIGHTLIGHT_PEAK - NIGHTLIGHT_BASE) * (near > 0 ? near : 0);
      }
      for (const z of map.darkZones) {
        const c = [p.x, p.y, p.z];
        const inside = c.every(
          (v, i) => v >= (z.box.min[i] as number) && v <= (z.box.max[i] as number),
        );
        if (inside) level *= z.light;
      }
      return level;
    },
    hardnessAt(p) {
      let best: 'hard' | 'soft' | null = null;
      let bestD = 0.015;
      for (const b of live.obstacles()) {
        let sq = 0;
        const c = [p.x, p.y, p.z];
        for (let i = 0; i < 3; i++) {
          const v = c[i] as number;
          const lo = b.min[i] as number;
          const hi = b.max[i] as number;
          const e = v < lo ? lo - v : v > hi ? v - hi : 0;
          sq += e * e;
        }
        const d = Math.sqrt(sq);
        if (d <= bestD) {
          bestD = d;
          best = b.hardness;
        }
      }
      return best;
    },
  };
}
