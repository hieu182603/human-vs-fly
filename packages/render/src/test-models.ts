/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { loadActorModels, type ActorModels } from './models.ts';

/** For tests: the models the game ships, without textures (Node has no image decoder). */
export async function shippedModels(): Promise<ActorModels> {
  const scope = globalThis as { self?: unknown };
  scope.self ??= globalThis;
  const { error } = console;
  console.error = () => {};
  try {
    return await loadActorModels(async (file) => {
      const url = new URL(`../../../apps/web/public/models/${file}`, import.meta.url);
      return new Uint8Array(await readFile(url)).buffer;
    });
  } finally {
    console.error = error;
  }
}
