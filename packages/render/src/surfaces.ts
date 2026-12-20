import type { Surface } from '@hvf/maps';

/**
 * How each surface of the room looks (MVP-MAP-03): hard surfaces (nightstand, wall, headboard,
 * ceiling, lamp shade, phone, face) read as solid and smooth, soft ones (blanket, pillow, mattress,
 * curtain) as rough cloth in a different hue, so the player can tell at a glance where a strike
 * kills and where it only stuns. Placeholder colours until the Blender room arrives.
 */
export interface SurfaceLook {
  readonly color: number;
  readonly roughness: number;
}

export const HARD_LOOK: SurfaceLook = { color: 0x9aa0a6, roughness: 0.55 };
export const SOFT_LOOK: SurfaceLook = { color: 0x7486a8, roughness: 1 };

const BY_ID: Readonly<Record<string, SurfaceLook>> = {
  floor: { color: 0x6b5a4a, roughness: 0.6 },
  ceiling: { color: 0xc9ccd1, roughness: 0.9 },
  headboard: { color: 0x5b4636, roughness: 0.5 },
  'nightstand-left': { color: 0x6a5240, roughness: 0.5 },
  'nightstand-right': { color: 0x6a5240, roughness: 0.5 },
  wardrobe: { color: 0x5a4a3c, roughness: 0.55 },
  'soda-glass': { color: 0xa9c7d8, roughness: 0.15 },
  phone: { color: 0x1d1f24, roughness: 0.2 },
  mattress: { color: 0xdad6cf, roughness: 1 },
  blanket: { color: 0x7486a8, roughness: 1 },
  'blanket-fold': { color: 0x6a7c9e, roughness: 1 },
  pillow: { color: 0xe6e2dc, roughness: 1 },
  curtain: { color: 0x8a6f86, roughness: 1 },
};

/** Look of a surface: its own entry, else by hardness. Soft is always rougher than hard. */
export function surfaceLook(surface: Pick<Surface, 'id' | 'hardness'>): SurfaceLook {
  const own = BY_ID[surface.id];
  if (own) return own;
  if (surface.id.startsWith('wall')) return { color: 0xb9b4a8, roughness: 0.85 };
  return surface.hardness === 'soft' ? SOFT_LOOK : HARD_LOOK;
}
