import { SURFACE_MATERIALS, type SimEvent, type SurfaceMaterial } from '@hvf/core';

/**
 * Impact sounds by material (MVP-AUD-02). Every surface in the map maps to one of six materials;
 * an unknown surface still gets a sound from its hardness, so no collision is ever silent.
 */
export const SOUND_MATERIALS = SURFACE_MATERIALS;
export type SoundMaterial = SurfaceMaterial;

/** Surface id to material, built from the map's surfaces (MVP-AUD-02). */
export type SurfaceMaterialTable = ReadonlyMap<string, SoundMaterial>;

/** What a map surface needs for its sound: the map's material, or its hardness when it has none. */
export interface SurfaceSoundSource {
  readonly id: string;
  readonly hardness: 'hard' | 'soft';
  readonly material?: SoundMaterial;
}

export function surfaceMaterialTable(
  surfaces: readonly SurfaceSoundSource[],
): SurfaceMaterialTable {
  return new Map(surfaces.map((s) => [s.id, s.material ?? byHardness(s.hardness)]));
}

function byHardness(hardness: 'hard' | 'soft'): SoundMaterial {
  return hardness === 'soft' ? 'fabric' : 'wall';
}

const NO_SURFACES: SurfaceMaterialTable = new Map();

/** Props that break or fall: the material of the sound they make. */
export const PROP_MATERIALS: Readonly<Record<string, SoundMaterial>> = {
  lamp: 'glass',
  glass: 'glass',
  mobile: 'plastic',
};

/** Material for a surface id; face:N (a human head box) is skin, which sounds like leather. */
export function materialOf(
  surfaceId: string,
  table: SurfaceMaterialTable = NO_SURFACES,
  hardness: 'hard' | 'soft' = 'hard',
): SoundMaterial {
  const known = table.get(surfaceId);
  if (known) return known;
  if (surfaceId.startsWith('face:')) return 'leather';
  return byHardness(hardness);
}

export type CueKind = 'hit' | 'break' | 'slap' | 'clap' | 'squash' | 'tap' | 'switch' | 'thud';

/** A sound to play now, decided from one sim event. */
export interface SoundCue {
  readonly kind: CueKind;
  readonly material: SoundMaterial;
  /** 0..1, from the impact speed. */
  readonly gain: number;
  readonly bus: 'sfx' | 'ui';
}

/** Speed (m/s) at which an impact is at full level. */
export const IMPACT_FULL_SPEED = 10;
/** Even the lightest touch is audible. */
export const IMPACT_MIN_GAIN = 0.06;

/** Gentle taps to hard strikes: 0.06 at rest up to 1 at 10 m/s, rising faster at first. */
export function impactGain(speed: number): number {
  const t = Math.min(1, Math.max(0, speed) / IMPACT_FULL_SPEED);
  return IMPACT_MIN_GAIN + (1 - IMPACT_MIN_GAIN) * Math.sqrt(t);
}

/**
 * The sound a sim event makes, or null for events that are silent by design (match flow, mode
 * changes). Every event where two things collide returns a cue.
 */
export function cueForEvent(
  event: SimEvent,
  surfaces: SurfaceMaterialTable = NO_SURFACES,
): SoundCue | null {
  switch (event.type) {
    case 'HandImpact':
      return {
        kind: 'hit',
        material: materialOf(event.surfaceId, surfaces),
        gain: impactGain(event.speed),
        bus: 'sfx',
      };
    case 'HitConfirmed':
      return { kind: 'squash', material: 'leather', gain: 0.5, bus: 'sfx' };
    case 'SelfSlap':
      return { kind: 'slap', material: 'leather', gain: impactGain(event.speed), bus: 'sfx' };
    case 'Clap':
      return { kind: 'clap', material: 'leather', gain: impactGain(event.speed), bus: 'sfx' };
    case 'PropBroken':
      return {
        kind: event.prop === 'mobile' ? 'thud' : 'break',
        material: PROP_MATERIALS[event.prop] ?? 'plastic',
        gain: Math.min(1, 0.6 + event.damage / 500),
        bus: 'sfx',
      };
    case 'FlyLanded':
      return {
        kind: 'tap',
        material: materialOf(event.surfaceId, surfaces),
        gain: 0.06,
        bus: 'sfx',
      };
    case 'FlyStunned':
      return {
        kind: 'tap',
        material: event.cause === 'soft' ? 'fabric' : 'wall',
        gain: 0.25,
        bus: 'sfx',
      };
    case 'FlyCaught':
    case 'FlyThrown':
      return { kind: 'squash', material: 'leather', gain: 0.3, bus: 'sfx' };
    case 'LightChanged':
      return { kind: 'switch', material: 'plastic', gain: 0.5, bus: 'ui' };
    default:
      return null;
  }
}

/** How each material rings. Noise through a filter, shaped by a fast decay. */
export interface MaterialSynth {
  readonly filter: 'bandpass' | 'lowpass' | 'highpass';
  readonly hz: number;
  readonly q: number;
  /** Seconds the sound takes to die away. */
  readonly decay: number;
  /** A pitched tone mixed in (glass rings, plastic clicks), Hz, or 0 for none. */
  readonly toneHz: number;
  readonly toneGain: number;
}

export const MATERIAL_SYNTH: Readonly<Record<SoundMaterial, MaterialSynth>> = {
  wood: { filter: 'bandpass', hz: 420, q: 1.4, decay: 0.16, toneHz: 180, toneGain: 0.25 },
  wall: { filter: 'lowpass', hz: 260, q: 0.8, decay: 0.22, toneHz: 90, toneGain: 0.35 },
  fabric: { filter: 'lowpass', hz: 160, q: 0.5, decay: 0.12, toneHz: 0, toneGain: 0 },
  leather: { filter: 'bandpass', hz: 900, q: 0.9, decay: 0.09, toneHz: 0, toneGain: 0 },
  plastic: { filter: 'bandpass', hz: 2200, q: 2.5, decay: 0.07, toneHz: 1500, toneGain: 0.18 },
  glass: { filter: 'highpass', hz: 3200, q: 3, decay: 0.45, toneHz: 4800, toneGain: 0.3 },
};

/** Extra multiplier on the decay by cue kind (a breaking glass rings and tinkles longer). */
export const KIND_DECAY: Readonly<Record<CueKind, number>> = {
  hit: 1,
  break: 3.2,
  slap: 0.8,
  clap: 0.7,
  squash: 0.6,
  tap: 0.3,
  switch: 0.35,
  thud: 1.4,
};
