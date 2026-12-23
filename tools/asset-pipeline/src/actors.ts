import {
  type Document,
  type Material,
  type Primitive,
  type Skin,
  type TypedArray,
} from '@gltf-transform/core';
import { compactPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * Turns the owner's Blender exports into the models the game ships: far fewer triangles, few draw
 * calls, no baked clips (the game poses every bone from the sim), and a head that is its own set
 * of meshes so first person can hide it and Rage can redden it.
 */

/** Face shapes the game drives; the export has 35. */
export const KEPT_SHAPES = [
  'Blink.L',
  'Blink.R',
  'BrowKnit',
  'Glare',
  'Lips.Sleep',
  'Lips.Clench',
] as const;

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

/** Distance from the middle of the body where the sleeves already cover the shoulder, metres. */
const SLEEVE_START = 0.19;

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

/** Removes clips and the other characters' empty rigs that Blender exported along. */
function keepSkinnedOnly(doc: Document): Skin {
  const root = doc.getRoot();
  for (const a of root.listAnimations()) a.dispose();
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
  keepSkinnedOnly(doc);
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

export async function buildHuman(doc: Document): Promise<void> {
  await MeshoptSimplifier.ready;
  const skin = keepSkinnedOnly(doc);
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
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const names = (mesh.getExtras()['targetNames'] ?? []) as string[];
    const isFace = names.includes('Blink.L');
    if (isFace) {
      shapes = KEPT_SHAPES.map((s) => names.indexOf(s));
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
  const upperArms = ['UpperArm.L', 'UpperArm.R'].map((name) =>
    skin.listJoints().findIndex((j) => j.getName() === name),
  );
  const onHead = (prim: Primitive, vertex: number): boolean =>
    weightOn(prim, vertex, headJoint) > 0.5;
  const offHead = (prim: Primitive, vertex: number): boolean => !onHead(prim, vertex);
  /** The base body under the separate sleeves pokes through them once the arm bends. */
  const underSleeve = (prim: Primitive, vertex: number): boolean =>
    Math.abs(prim.getAttribute('POSITION')?.getElement(vertex, [])[0] ?? 0) > SLEEVE_START &&
    upperArms.some((joint) => weightOn(prim, vertex, joint) > 0.5);
  const uncovered = (prim: Primitive, vertex: number): boolean =>
    offHead(prim, vertex) && !underSleeve(prim, vertex);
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
    ['body-base', cloth, true, [], uncovered, clothMaterial],
  ] as const;
  const scene = root.listScenes()[0];
  for (const [name, parts, uv, kept, keep, from] of groups) {
    const prim = merge(doc, parts, { uv, shapes: kept, keep });
    if (!prim) throw new Error(`${name} is empty`);
    const mesh = doc.createMesh(name).addPrimitive(prim.setMaterial(material(name, from)));
    if (kept.length > 0) {
      mesh.setWeights(kept.map(() => 0));
    }
    scene?.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
  }
  for (const node of nodes) node.dispose();
}
