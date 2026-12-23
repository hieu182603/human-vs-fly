import { join } from 'node:path';
import type { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { HUMAN_CLIPS, KEPT_SHAPES, openRims } from './actors.ts';
import { createIO } from './optimize.ts';

const io = await createIO();
const read = (name: string): Promise<Document> =>
  io.read(join(import.meta.dirname, '../../../apps/web/public/models', `${name}.glb`));
const triangles = (doc: Document): number =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((s, p) => s + (p.getIndices()?.getCount() ?? 0) / 3, 0);

describe('shipped actor models', () => {
  it('human keeps the head apart from the body, only the driven face shapes and the six performances', async () => {
    const doc = await read('human');
    const root = doc.getRoot();
    expect(
      root
        .listMeshes()
        .map((m) => m.getName())
        .sort(),
    ).toEqual([
      'body-base',
      'body-skin',
      'head-base',
      'head-beard',
      'head-face',
      'head-hair',
      'head-skin',
    ]);
    const face = root.listMeshes().find((m) => m.getName() === 'head-face');
    expect(face?.getExtras()['targetNames']).toEqual([...KEPT_SHAPES]);
    expect(
      root
        .listAnimations()
        .map((a) => a.getName())
        .sort(),
    ).toEqual(Object.values(HUMAN_CLIPS).sort());
    // Quantizing gives each mesh its own bind matrices, but they must all move with one rig.
    const rigs = root.listSkins().map((skin) => skin.listJoints());
    for (const joints of rigs) expect(joints).toEqual(rigs[0]);
    // No pinholes to see through in the cheeks or at the hairline.
    for (const name of ['head-base', 'head-beard']) {
      const mesh = root.listMeshes().find((m) => m.getName() === name);
      const rims = mesh?.listPrimitives().flatMap(openRims) ?? [];
      expect(Math.min(...rims.map((r) => r.length)), name).toBeGreaterThan(16);
    }
    expect(triangles(doc)).toBeLessThan(65_000);
  });

  it.each(['housefly', 'bluebottle', 'sandfly', 'fruitfly'])(
    '%s has a body and a wing material, one flight clip and few triangles',
    async (name) => {
      const doc = await read(name);
      const root = doc.getRoot();
      const materials = root.listMeshes().flatMap((m) => m.listPrimitives());
      expect(new Set(materials.map((p) => p.getMaterial()?.getName()))).toEqual(
        new Set(['body', 'wing']),
      );
      expect(root.listAnimations().map((a) => a.getName())).toEqual(['flight']);
      expect(triangles(doc)).toBeLessThan(20_000);
    },
  );
});
