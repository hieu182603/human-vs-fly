import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

/**
 * Asset pipeline step: Blender export (.glb) -> dedup, prune, weld -> Meshopt-compressed .glb.
 * Textures go to KTX2 with the KTX-Software `toktx` CLI in a later step (locked in
 * docs/TECH_STACK.md, set up in Phase 0 "chốt pipeline asset").
 */
export async function createIO(): Promise<NodeIO> {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
}

export async function optimizeDocument(doc: Document): Promise<Document> {
  await MeshoptEncoder.ready;
  await doc.transform(
    dedup(),
    prune(),
    weld(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  return doc;
}

export async function optimizeFile(input: string, output: string): Promise<void> {
  const io = await createIO();
  const doc = await io.read(input);
  await optimizeDocument(doc);
  await io.write(output, doc);
}
