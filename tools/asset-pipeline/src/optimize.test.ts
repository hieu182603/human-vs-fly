import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { createIO, optimizeDocument } from './optimize.ts';

function quadWithDuplicateVertices(): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  // Two triangles written as 6 separate vertices; weld should merge them to 4.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
  const pos = doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos);
  const mesh = doc.createMesh('quad').addPrimitive(prim);
  doc.createScene().addChild(doc.createNode('quad').setMesh(mesh));
  return doc;
}

describe('asset pipeline', () => {
  it('welds duplicate vertices, applies Meshopt compression and writes a valid GLB', async () => {
    const doc = await optimizeDocument(quadWithDuplicateVertices());
    const prim = doc.getRoot().listMeshes()[0]?.listPrimitives()[0];
    expect(prim?.getAttribute('POSITION')?.getCount()).toBe(4);
    expect(
      doc
        .getRoot()
        .listExtensionsUsed()
        .map((e) => e.extensionName),
    ).toContain('EXT_meshopt_compression');

    const io = await createIO();
    const glb = await io.writeBinary(doc);
    const back = await io.readBinary(glb);
    expect(back.getRoot().listMeshes()).toHaveLength(1);
  });
});
