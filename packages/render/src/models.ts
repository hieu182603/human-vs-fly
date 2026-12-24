import type * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FLY_SPECIES, type FlySpecies } from '@hvf/core';
import { CLOTH_LOOK, FLY_LOOK, SKIN_LOOK, dressCharacter } from './character-material.ts';

export type FlyModels = Readonly<Record<FlySpecies, THREE.Object3D>>;

/** Characters built by tools/asset-pipeline/src/build-actors.ts. */
export interface ActorModels {
  readonly human: THREE.Object3D;
  readonly flies: FlyModels;
}

/** `read` returns the bytes of a file in apps/web/public/models. */
export async function loadActorModels(
  read: (file: string) => Promise<ArrayBuffer>,
): Promise<ActorModels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const load = async (name: string): Promise<THREE.Object3D> => {
    const { scene, animations } = await loader.parseAsync(await read(`${name}.glb`), '');
    scene.animations = animations;
    return scene;
  };
  const [human, ...flies] = await Promise.all([load('human'), ...FLY_SPECIES.map(load)]);
  if (human)
    dressCharacter(human, (part) => (/skin|face/.test(part.name) ? SKIN_LOOK : CLOTH_LOOK));
  FLY_SPECIES.forEach((species, i) => {
    const model = flies[i];
    // Only the bluebottle has the oily blue-green shell.
    const look = species === 'bluebottle' ? { ...FLY_LOOK, iridescence: 0.8 } : FLY_LOOK;
    if (model) dressCharacter(model, () => look);
  });
  return {
    human,
    flies: Object.fromEntries(FLY_SPECIES.map((s, i) => [s, flies[i]])) as unknown as FlyModels,
  };
}
