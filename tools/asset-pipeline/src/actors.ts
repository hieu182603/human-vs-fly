import {
  type Document,
  type Material,
  type Node,
  type Primitive,
  type Skin,
  type TypedArray,
} from '@gltf-transform/core';
import { compactPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * Turns the owner's Blender exports into the models the game ships: far fewer triangles, few draw
 * calls, only the acted clips the game plays, and a head that is its own set
 * of meshes so first person can hide it and Rage can redden it.
 */

/** Face shapes the game or its clips drive; the export has 35. */
export const KEPT_SHAPES = [
  'Blink.L',
  'Blink.R',
  'Gaze.L',
  'Gaze.R',
  'Gaze.Up',
  'Gaze.Down',
  'Brow.L',
  'Brow.R',
  'PupilShrink',
  'EyesWide',
  'Glare',
  'BrowKnit',
  'BrowWorry',
  'BrowRest',
  'BrowSurprise',
  'CheekPuff',
  'CheekLift',
  'Lips.Sleep',
  'Lips.O',
  'Lips.Wince',
  'Lips.Pout',
  'Lips.Clench',
  'Lips.Roar',
  'Lips.Grin',
  'Lips.Sigh',
  'Correct.Lips',
] as const;

/** Blender performances the game plays, by the name it asks for (@hvf/render human-rig.ts). */
export const HUMAN_CLIPS: Readonly<Record<string, string>> = {
  'HVF 08 • Flinch': 'flinch',
  'HVF 09 • Slap and wince': 'wince',
  'HVF 11 • Missed again': 'miss',
  'HVF 14 • Roar': 'roar',
  'HVF 15 • Victory pump': 'victory',
  'HVF 16 • Give up': 'give-up',
};

export const FLY_BODY_TRIANGLES = 9000;
const FLY_WING_TRIANGLES = 900;

/** Triangles kept per human material; anything not listed keeps half. */
const HUMAN_TRIANGLES: Readonly<Record<string, number>> = {
  Sleeper: 11000,
  Peaches: 7500,
  'Ink waves': 5000,
  'Ear warmth': 1500,
  'Soft beard fade': 1200,
  'Short stubble': 1600,
  // Thin layers a few millimetres apart: fewer triangles push the lips through the teeth.
  Mouth: Infinity,
  Lip: Infinity,
  Enamel: Infinity,
  Tongue: Infinity,
  'Mouth interior': Infinity,
};

const triangles = (p: Primitive): number => (p.getIndices()?.getCount() ?? 0) / 3;
const materialKey = (p: Primitive): string =>
  (p.getMaterial()?.getName() ?? '').replace(/^HVF \| /, '');

/**
 * Plain parts may collapse across normal seams, which would otherwise keep most of the
 * triangles. Textured parts keep their UV seams and count texture stretch as an error, or the
 * shirt's colours bleed into the skin.
 */
function reduce(prim: Primitive, target: number, textured: boolean): void {
  weldPrimitive(prim);
  const position = prim.getAttribute('POSITION')?.getArray();
  const index = prim.getIndices();
  if (!index || !(position instanceof Float32Array)) throw new Error('expected indexed floats');
  if (triangles(prim) <= target) return;
  const source = new Uint32Array(index.getArray() ?? []);
  const count = Math.floor(target) * 3;
  const uv = prim.getAttribute('TEXCOORD_0')?.getArray();
  const keepUv = (at: Float32Array) =>
    MeshoptSimplifier.simplifyWithAttributes(source, position, 3, at, 2, [1, 1], null, count, 0.05);
  const [kept] =
    textured && uv instanceof Float32Array
      ? keepUv(uv)
      : MeshoptSimplifier.simplify(source, position, 3, count, 0.05, ['Permissive']);
  prim.setIndices(index.clone().setArray(new Uint32Array(kept)));
  compactPrimitive(prim);
}

/** Removes the other clips and the other characters' empty rigs that Blender exported along. */
function keepSkinnedOnly(doc: Document, clips: Readonly<Record<string, string>>): Skin {
  const root = doc.getRoot();
  for (const a of root.listAnimations()) {
    const name = clips[a.getName()];
    if (name) a.setName(name);
    else a.dispose();
  }
  const missing = Object.values(clips).filter(
    (name) => !root.listAnimations().some((a) => a.getName() === name),
  );
  if (missing.length > 0) throw new Error(`the export has no clip for ${missing.join(', ')}`);
  const skins = root.listSkins();
  const skin = skins[0];
  if (skins.length !== 1 || !skin) throw new Error(`expected one skin, found ${skins.length}`);
  for (const scene of root.listScenes())
    for (const node of scene.listChildren()) {
      let used = false;
      node.traverse((n) => {
        used ||= n.getMesh() !== null || skin.listJoints().includes(n);
      });
      if (!used) node.dispose();
    }
  return skin;
}

export async function buildFly(doc: Document): Promise<void> {
  await MeshoptSimplifier.ready;
  keepSkinnedOnly(doc, { Animation: 'flight' });
  // The sim decides where the fly is.
  for (const clip of doc.getRoot().listAnimations())
    for (const channel of clip.listChannels())
      if (channel.getTargetNode()?.getName() === 'Root') channel.dispose();
  for (const mesh of doc.getRoot().listMeshes()) {
    mesh.setName('fly');
    for (const prim of mesh.listPrimitives()) {
      const wing = materialKey(prim).includes('Wing');
      reduce(prim, wing ? FLY_WING_TRIANGLES : FLY_BODY_TRIANGLES, true);
      prim.getMaterial()?.setName(wing ? 'wing' : 'body');
    }
  }
}

interface Part {
  readonly prim: Primitive;
  /** Multiplied into the vertex colours, so parts with different flat colours share a material. */
  readonly tint: readonly number[];
}

/** Joins the chosen triangles of several primitives, with the kept morph targets. */
function merge(
  doc: Document,
  parts: readonly Part[],
  options: {
    readonly uv: boolean;
    readonly shapes: readonly number[];
    readonly keep: (part: Primitive, vertex: number) => boolean;
  },
): Primitive | null {
  const semantics: [string, 'VEC2' | 'VEC3' | 'VEC4'][] = [
    ['POSITION', 'VEC3'],
    ['NORMAL', 'VEC3'],
    ['JOINTS_0', 'VEC4'],
    ['WEIGHTS_0', 'VEC4'],
  ];
  if (options.uv) semantics.push(['TEXCOORD_0', 'VEC2']);
  const data = new Map<string, number[]>(semantics.map(([s]) => [s, []]));
  const colors: number[] = [];
  const morphs = options.shapes.map(() => ({
    POSITION: [] as number[],
    NORMAL: [] as number[],
  }));
  const indices: number[] = [];
  let count = 0;
  for (const { prim, tint } of parts) {
    const index = prim.getIndices();
    if (!index) throw new Error('expected indexed triangles');
    const remap = new Map<number, number>();
    const targets = prim.listTargets();
    const add = (v: number): number => {
      const known = remap.get(v);
      if (known !== undefined) return known;
      const el: number[] = [];
      for (const [semantic] of semantics) {
        const accessor = prim.getAttribute(semantic);
        if (!accessor) throw new Error(`${materialKey(prim)} has no ${semantic}`);
        data.get(semantic)?.push(...accessor.getElement(v, el));
        el.length = 0;
      }
      const color = prim.getAttribute('COLOR_0')?.getElement(v, el) ?? [1, 1, 1];
      for (let c = 0; c < 3; c++) colors.push(Math.min(1, (color[c] ?? 1) * (tint[c] ?? 1)));
      options.shapes.forEach((shape, m) => {
        for (const semantic of ['POSITION', 'NORMAL'] as const) {
          const delta = targets[shape]?.getAttribute(semantic)?.getElement(v, []) ?? [0, 0, 0];
          morphs[m]?.[semantic].push(...delta);
        }
      });
      remap.set(v, count);
      return count++;
    };
    for (let i = 0; i < index.getCount(); i += 3) {
      const tri = [index.getScalar(i), index.getScalar(i + 1), index.getScalar(i + 2)];
      if (options.keep(prim, tri[0] as number)) for (const v of tri) indices.push(add(v));
    }
  }
  if (indices.length === 0) return null;
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const accessor = (type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4', array: TypedArray) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const out = doc
    .createPrimitive()
    .setIndices(
      accessor('SCALAR', count > 65534 ? new Uint32Array(indices) : new Uint16Array(indices)),
    );
  for (const [semantic, type] of semantics) {
    const values = data.get(semantic) ?? [];
    out.setAttribute(
      semantic,
      accessor(type, semantic === 'JOINTS_0' ? new Uint8Array(values) : new Float32Array(values)),
    );
  }
  out.setAttribute(
    'COLOR_0',
    accessor('VEC3', new Uint16Array(colors.map((c) => Math.round(c * 65535)))).setNormalized(true),
  );
  morphs.forEach((m, i) =>
    out.addTarget(
      doc
        .createPrimitiveTarget(KEPT_SHAPES[i])
        .setAttribute('POSITION', accessor('VEC3', new Float32Array(m.POSITION)))
        .setAttribute('NORMAL', accessor('VEC3', new Float32Array(m.NORMAL))),
    ),
  );
  return out;
}

/** Longest rim, in edges, of a gap that is a flaw and not an opening (neck, eye sockets, hairline). */
const MAX_HOLE_EDGES = 16;

/** Open rims of a mesh as directed edges between vertices; vertices at one spot count as one. */
export function openRims(prim: Primitive): [number, number][][] {
  const position = prim.getAttribute('POSITION');
  const index = prim.getIndices();
  if (!position || !index) throw new Error('expected indexed triangles');
  const first = new Map<string, number>();
  const spot = Array.from({ length: position.getCount() }, (_, i) => {
    const key = position
      .getElement(i, [])
      .map((v) => Math.round(v * 1e5))
      .join();
    if (!first.has(key)) first.set(key, i);
    return first.get(key) as number;
  });
  const edges = new Map<string, [number, number]>();
  for (let i = 0; i < index.getCount(); i += 3)
    for (let j = 0; j < 3; j++) {
      const a = spot[index.getScalar(i + j)] as number;
      const b = spot[index.getScalar(i + ((j + 1) % 3))] as number;
      if (a !== b && !edges.delete(`${b},${a}`)) edges.set(`${a},${b}`, [a, b]);
    }
  const rims: [number, number][][] = [];
  for (const edge of edges.values()) {
    const touching = rims.filter((r) => r.some((e) => e.some((v) => edge.includes(v))));
    for (const r of touching) rims.splice(rims.indexOf(r), 1);
    rims.push([...touching.flat(), edge]);
  }
  return rims;
}

/** Closes the little gaps left where the simplifier dropped a patch of another material. */
export function fillSmallHoles(prim: Primitive): void {
  const index = prim.getIndices();
  const added = openRims(prim)
    .filter((rim) => rim.length <= MAX_HOLE_EDGES)
    .flatMap((rim) => {
      const apex = (rim[0] as [number, number])[0];
      return rim.flatMap(([a, b]) => (a === apex || b === apex ? [] : [apex, b, a]));
    });
  const old = index?.getArray();
  if (!index || !old || added.length === 0) return;
  index.setArray(
    old instanceof Uint16Array
      ? Uint16Array.from([...old, ...added])
      : Uint32Array.from([...old, ...added]),
  );
}

/**
 * Points the face tracks of every clip at the new face mesh, with only the kept shapes. Tracks of
 * the skin around the face go: those shapes are not in the shipped model.
 */
function keepShapes(
  doc: Document,
  from: Node | undefined,
  face: Node,
  kept: readonly number[],
  total: number,
): void {
  for (const clip of doc.getRoot().listAnimations())
    for (const channel of clip.listChannels()) {
      if (channel.getTargetPath() !== 'weights') continue;
      if (channel.getTargetNode() !== from) {
        channel.dispose();
        continue;
      }
      const output = channel.getSampler()?.getOutput();
      const all = output?.getArray();
      if (!output || !all) throw new Error(`${clip.getName()} has an empty face track`);
      const values = new Float32Array((all.length / total) * kept.length);
      for (let key = 0; key < all.length / total; key++)
        kept.forEach((shape, i) => {
          values[key * kept.length + i] = all[key * total + shape] ?? 0;
        });
      channel.getSampler()?.setOutput(output.clone().setArray(values));
      channel.setTargetNode(face);
    }
}

export async function buildHuman(doc: Document): Promise<void> {
  await MeshoptSimplifier.ready;
  const skin = keepSkinnedOnly(doc, HUMAN_CLIPS);
  const headJoint = skin.listJoints().findIndex((j) => j.getName() === 'Head');
  if (headJoint < 0) throw new Error('no Head bone');
  const root = doc.getRoot();
  const nodes = root.listNodes().filter((n) => n.getMesh());
  const face: Part[] = [];
  const flat: Part[] = [];
  const cloth: Part[] = [];
  const hair: Part[] = [];
  const beard: Part[] = [];
  let shapes: number[] = [];
  let shapeCount = 0;
  let faceNode: Node | undefined;
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const names = (mesh.getExtras()['targetNames'] ?? []) as string[];
    const isFace = names.includes('Blink.L');
    if (isFace) {
      shapes = KEPT_SHAPES.map((s) => names.indexOf(s));
      shapeCount = names.length;
      faceNode = node;
      if (shapes.includes(-1)) throw new Error('a face shape is missing from the export');
    }
    for (const prim of mesh.listPrimitives()) {
      const key = materialKey(prim);
      reduce(prim, HUMAN_TRIANGLES[key] ?? triangles(prim) / 2, key === 'Sleeper');
      const tint = prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const group = isFace
        ? face
        : key === 'Sleeper'
          ? cloth
          : key === 'Ink waves'
            ? hair
            : key === 'Soft beard fade'
              ? beard
              : flat;
      group.push({ prim, tint });
    }
  }
  const weightOn = (prim: Primitive, vertex: number, joint: number): number => {
    const joints = prim.getAttribute('JOINTS_0')?.getElement(vertex, []) ?? [];
    const weights = prim.getAttribute('WEIGHTS_0')?.getElement(vertex, []) ?? [];
    return joints.reduce((s, j, i) => s + (j === joint ? (weights[i] ?? 0) : 0), 0);
  };
  const onHead = (prim: Primitive, vertex: number): boolean =>
    weightOn(prim, vertex, headJoint) > 0.5;
  const offHead = (prim: Primitive, vertex: number): boolean => !onHead(prim, vertex);
  const material = (name: string, from?: Material | null): Material =>
    (from ? from.clone() : doc.createMaterial().setMetallicFactor(0).setRoughnessFactor(0.65))
      .setName(name)
      .setDoubleSided(true);
  const clothMaterial = cloth[0]?.prim.getMaterial();
  const groups = [
    ['head-face', face, false, shapes, () => true, null],
    ['head-skin', flat, false, [], onHead, null],
    ['head-base', cloth, true, [], onHead, clothMaterial],
    ['head-hair', hair, true, [], () => true, hair[0]?.prim.getMaterial()],
    ['head-beard', beard, true, [], () => true, beard[0]?.prim.getMaterial()],
    ['body-skin', flat, false, [], offHead, null],
    ['body-base', cloth, true, [], offHead, clothMaterial],
  ] as const;
  const scene = root.listScenes()[0];
  for (const [name, parts, uv, kept, keep, from] of groups) {
    const prim = merge(doc, parts, { uv, shapes: kept, keep });
    if (!prim) throw new Error(`${name} is empty`);
    if (name === 'head-base' || name === 'head-beard') fillSmallHoles(prim);
    const mesh = doc.createMesh(name).addPrimitive(prim.setMaterial(material(name, from)));
    if (kept.length > 0) {
      mesh.setWeights(kept.map(() => 0));
    }
    const node = doc.createNode(name).setMesh(mesh).setSkin(skin);
    scene?.addChild(node);
    if (kept.length > 0) keepShapes(doc, faceNode, node, kept, shapeCount);
  }
  for (const node of nodes) node.dispose();
}
