import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Document } from '@gltf-transform/core';
import { prune, resample } from '@gltf-transform/functions';
import { buildFly, buildHuman } from './actors.ts';
import { createIO, optimizeDocument } from './optimize.ts';
import { writeWebp } from './webp.ts';

/**
 * Builds apps/web/public/models from the Blender exports. Run from the repo root:
 *   BLENDER=<path to blender> node tools/asset-pipeline/src/build-actors.ts [name]
 */
const SOURCE = 'assets/source/animation';
const OUT = 'apps/web/public/models';
const FLY_TEXTURES = { color: 1024, normal: 512, surface: 256 };
const MODELS = [
  ['human', 'HVF-Sleeper-Profile.glb', buildHuman, { color: 1024, normal: 1024, surface: 256 }],
  ['housefly', 'HVF-Housefly-Wings.glb', buildFly, FLY_TEXTURES],
  ['bluebottle', 'HVF-Bluebottle-Wings.glb', buildFly, FLY_TEXTURES],
  ['sandfly', 'HVF-Sandfly-Wings.glb', buildFly, FLY_TEXTURES],
  ['fruitfly', 'HVF-Fruitfly-Wings.glb', buildFly, FLY_TEXTURES],
] as const;

function resizeTextures(doc: Document, sizes: (typeof MODELS)[number][3]): void {
  const dir = mkdtempSync(join(tmpdir(), 'hvf-textures-'));
  try {
    const materials = doc.getRoot().listMaterials();
    const jobs = doc
      .getRoot()
      .listTextures()
      .map((texture, i) => {
        const input = join(dir, `${i}-in.${texture.getMimeType().split('/')[1]}`);
        writeFileSync(input, texture.getImage() ?? new Uint8Array());
        const size = materials.some((m) => m.getBaseColorTexture() === texture)
          ? sizes.color
          : materials.some((m) => m.getNormalTexture() === texture)
            ? sizes.normal
            : sizes.surface;
        return { texture, input, output: join(dir, `${i}-out.webp`), size, quality: 82 };
      });
    writeWebp(jobs);
    for (const { texture, output } of jobs)
      texture.setImage(readFileSync(output)).setMimeType('image/webp');
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const only = process.argv[2];
const io = await createIO();
mkdirSync(OUT, { recursive: true });
for (const [name, file, build, sizes] of MODELS) {
  if (only && only !== name) continue;
  const doc = await io.read(join(SOURCE, file));
  await build(doc);
  await doc.transform(resample(), prune());
  resizeTextures(doc, sizes);
  await optimizeDocument(doc);
  const out = join(OUT, `${name}.glb`);
  await io.write(out, doc);
  const tris = doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((s, p) => s + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  console.log(`${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB, ${tris} triangles`);
}
