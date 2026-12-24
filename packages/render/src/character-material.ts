import * as THREE from 'three/webgpu';
import {
  diffuseColor,
  float,
  normalView,
  normalWorld,
  positionViewDirection,
  saturate,
  uniform,
} from 'three/tsl';

/**
 * Colour of the light that outlines the characters. One shared value: the light rig changes it
 * with the room's lights, so no material is rebuilt.
 */
const rimLight = uniform(new THREE.Color(0x7fb0ff));

export function setRimLight(color: THREE.Color): void {
  rimLight.value.copy(color);
}

export interface CharacterLook {
  /** Strength of the outline. */
  readonly rim: number;
  /** How tight the outline sits to the silhouette. */
  readonly falloff: number;
  /** Part of its own colour the character keeps in full shade, per channel. */
  readonly fill: readonly [number, number, number];
  readonly clearcoat?: number;
  readonly iridescence?: number;
}

/** Orange skin turns brown-red under blue light, so it keeps more of its own colour. */
export const SKIN_LOOK: CharacterLook = { rim: 0.5, falloff: 3.2, fill: [0.2, 0.22, 0.26] };
export const CLOTH_LOOK: CharacterLook = { rim: 0.42, falloff: 3.4, fill: [0.07, 0.08, 0.1] };
/** A fly is a few pixels of dark brown at night: it needs the most help to read. */
export const FLY_LOOK: CharacterLook = {
  rim: 1.5,
  falloff: 2.1,
  fill: [0.42, 0.42, 0.46],
  clearcoat: 0.7,
};

/** Identity stays the new material's own. */
const NOT_COPIED = new Set(['uuid', 'type', 'defines']);

/**
 * The model's own material with a lit silhouette and lifted shadows. The room is dark for most of
 * a match, so a character lit by the room alone would sink into the wall behind it.
 */
export function characterMaterial(
  source: THREE.MeshStandardMaterial,
  look: CharacterLook,
): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial();
  const from = source as unknown as Record<string, unknown>;
  const to = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (NOT_COPIED.has(key) || key.startsWith('_')) continue;
    const value = from[key];
    const current = to[key];
    if (current instanceof THREE.Color && value instanceof THREE.Color) current.copy(value);
    else if (current instanceof THREE.Vector2 && value instanceof THREE.Vector2)
      current.copy(value);
    else if (key in material) to[key] = value;
  }
  material.name = source.name;
  material.clearcoat = look.clearcoat ?? 0;
  material.clearcoatRoughness = 0.28;
  material.iridescence = look.iridescence ?? 0;
  const facing = saturate(normalView.dot(positionViewDirection));
  const outline = float(1).sub(facing).pow(look.falloff);
  // Stronger on top, where the moon and the lamps are.
  const above = normalWorld.y.mul(0.5).add(0.5).mul(0.75).add(0.25);
  material.emissiveNode = rimLight
    .mul(outline.mul(above).mul(look.rim))
    .add(diffuseColor.rgb.mul(uniform(new THREE.Vector3(...look.fill))));
  return material;
}

/** Gives every opaque part of a loaded character its look; glass-like parts keep their own. */
export function dressCharacter(
  model: THREE.Object3D,
  lookFor: (mesh: THREE.Mesh) => CharacterLook,
): void {
  const made = new Map<string, THREE.Material>();
  model.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const source = part.material as THREE.MeshStandardMaterial;
    if (source.transparent) return;
    const look = lookFor(part);
    const key = `${source.uuid}:${look.rim}:${look.fill.join()}`;
    let material = made.get(key);
    if (!material) {
      material = characterMaterial(source, look);
      made.set(key, material);
    }
    part.material = material;
  });
}
