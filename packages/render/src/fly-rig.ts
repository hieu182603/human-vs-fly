import * as THREE from 'three/webgpu';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

/** Nose to tail in metres, close to the 4 mm radius sphere the sim collides with. */
const BODY_LENGTH = 0.0115;
/** The sim keeps the middle of a landed fly this far off the surface. */
const REST_HEIGHT = 0.004;
/** The Blender clip beats six times a second, right for a big close-up. In the room it runs faster. */
const WING_SPEED = 3.7;
/** Seconds of the clip between the wing and its two motion-blur copies. */
const BLUR_STEP = 1 / 18;
const BLUR_OPACITY = 0.35;
/** Metres crawled in one full step cycle. */
const CRAWL_CYCLE = 0.0045;
const MODEL_X = new THREE.Vector3(1, 0, 0);
const MODEL_Y = new THREE.Vector3(0, 1, 0);
const MODEL_Z = new THREE.Vector3(0, 0, 1);

export type FlyPosture =
  /** Beating wings and hanging legs, from the Blender clip. */
  | { readonly kind: 'air' }
  /** On a surface: `walked` metres so far, `moving` 0..1, `rubbing` the front legs 0..1. */
  | {
      readonly kind: 'ground';
      readonly walked: number;
      readonly moving: number;
      readonly rubbing: number;
    }
  /** Stunned or dead: legs curled up, wings loose. */
  | { readonly kind: 'limp' };

interface Joint {
  readonly bone: THREE.Object3D;
  readonly rest: THREE.Quaternion;
  /** Rotation of the parent bone in the model, at rest. */
  readonly parent: THREE.Quaternion;
}

interface Leg {
  readonly coxa: Joint;
  readonly femur: Joint;
  readonly tibia: Joint;
  readonly side: 1 | -1;
  readonly front: boolean;
  /** Which half of the step cycle this leg swings in: neighbours take turns. */
  readonly offset: number;
}

/** One posable copy of a fly model, facing -Z like the sim. */
export interface FlyRig {
  readonly object: THREE.Group;
  readonly body: THREE.Mesh;
  readonly wings: THREE.Mesh;
  /** Faint copies of the wings elsewhere in the beat; hidden unless flying. */
  readonly blur: readonly THREE.Mesh[];
  /** The model's own materials. */
  readonly skin: THREE.MeshStandardMaterial;
  readonly membrane: THREE.MeshStandardMaterial;
  readonly blurred: THREE.MeshStandardMaterial;
  pose(posture: FlyPosture, seconds: number): void;
}

export function createFlyRig(model: THREE.Object3D): FlyRig {
  const copy = clone(model);
  copy.updateMatrixWorld(true);
  const meshes: THREE.SkinnedMesh[] = [];
  const joints = new Map<string, Joint>();
  const box = new THREE.Box3();
  copy.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) {
      o.computeBoundingBox();
      if (o.boundingBox) box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));
      // The bounds are of the rest pose, and the whole fly is a few pixels wide anyway.
      o.frustumCulled = false;
      meshes.push(o);
    }
    if (o instanceof THREE.Bone && o.parent)
      joints.set(o.name, {
        bone: o,
        rest: o.quaternion.clone(),
        parent: o.parent.getWorldQuaternion(new THREE.Quaternion()),
      });
  });
  const named = (name: string): THREE.SkinnedMesh => {
    const mesh = meshes.find((m) => (m.material as THREE.Material).name === name);
    if (!mesh) throw new Error(`fly model has no ${name}`);
    return mesh;
  };
  const joint = (name: string): Joint => {
    const found = joints.get(name);
    if (!found) throw new Error(`fly model has no bone ${name}`);
    return found;
  };
  const body = named('body');
  const membrane = named('wing');

  // Front to back; neighbours step in turn, and so do the two sides (a fly's tripod walk).
  const pairs = ['Front', 'MidFront', 'Middle', 'MidBack', 'Hind'].filter((p) =>
    joints.has(`${p}CoxaL`),
  );
  const legs: Leg[] = pairs.flatMap((pair, i) =>
    (['L', 'R'] as const).map((side, j) => ({
      coxa: joint(`${pair}Coxa${side}`),
      femur: joint(`${pair}Femur${side}`),
      tibia: joint(`${pair}Tibia${side}`),
      side: side === 'L' ? (1 as const) : (-1 as const),
      front: i === 0,
      offset: ((i + j) % 2) / 2,
    })),
  );

  const flight = model.animations.find((a) => a.name === 'flight');
  if (!flight) throw new Error('fly model has no flight clip');
  const tracks = flight.tracks
    .filter((t) => t.name.endsWith('.quaternion'))
    .map((t) => {
      const bone = t.name.slice(0, -'.quaternion'.length);
      return {
        joint: joint(bone),
        wing: bone.startsWith('Wing') ? bone : null,
        // Only linear and step tracks come out of the pipeline; both are sampled the same way.
        at: (t as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant(),
      };
    });

  const blurred = (membrane.material as THREE.MeshStandardMaterial).clone();
  blurred.transparent = true;
  blurred.depthWrite = false;
  blurred.opacity *= BLUR_OPACITY;
  const ghosts = [-BLUR_STEP, BLUR_STEP].map((shift) => {
    // The same skin on the same bones, except for two extra wing bones of its own.
    const own = new Map<string, THREE.Bone>();
    for (const name of ['WingL', 'WingR']) {
      const { bone } = joint(name);
      const extra = new THREE.Bone();
      extra.position.copy(bone.position);
      extra.scale.copy(bone.scale);
      bone.parent?.add(extra);
      own.set(name, extra);
    }
    const { skeleton } = membrane;
    const mesh = new THREE.SkinnedMesh(membrane.geometry, blurred);
    mesh.name = 'fly-wing-blur';
    mesh.frustumCulled = false;
    mesh.applyMatrix4(membrane.matrix);
    membrane.parent?.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(
      new THREE.Skeleton(
        skeleton.bones.map((b) => own.get(b.name) ?? b),
        skeleton.boneInverses,
      ),
      membrane.bindMatrix,
    );
    return { mesh, own, shift };
  });

  const scale = BODY_LENGTH / (box.max.z - box.min.z);
  copy.scale.setScalar(scale);
  copy.rotation.y = Math.PI;
  const object = new THREE.Group();
  object.add(copy);

  const spin = new THREE.Quaternion();
  const inverse = new THREE.Quaternion();
  /** Turns a bone about an axis of the model. */
  function turn(j: Joint, axis: THREE.Vector3, angle: number): void {
    spin.setFromAxisAngle(axis, angle);
    inverse.copy(j.parent).invert();
    j.bone.quaternion.premultiply(j.parent).premultiply(spin).premultiply(inverse);
  }
  const sample = (at: THREE.Interpolant, seconds: number): ArrayLike<number> =>
    at.evaluate(((seconds % flight.duration) + flight.duration) % flight.duration);

  return {
    object,
    body,
    wings: membrane,
    blur: ghosts.map((g) => g.mesh),
    skin: body.material as THREE.MeshStandardMaterial,
    membrane: membrane.material as THREE.MeshStandardMaterial,
    blurred,
    pose(posture, seconds) {
      const flying = posture.kind === 'air';
      copy.position.y = flying ? 0 : -REST_HEIGHT - box.min.y * scale;
      for (const { bone, rest } of joints.values()) bone.quaternion.copy(rest);
      for (const { mesh } of ghosts) mesh.visible = flying;
      if (flying) {
        for (const { joint: j, wing, at } of tracks) {
          const time = wing ? seconds * WING_SPEED : seconds;
          j.bone.quaternion.fromArray(sample(at, time));
          if (wing)
            for (const { own, shift } of ghosts)
              own.get(wing)?.quaternion.fromArray(sample(at, time + shift));
        }
        return;
      }
      if (posture.kind === 'limp') {
        for (const leg of legs) {
          turn(leg.femur, MODEL_Z, -leg.side * 0.5);
          turn(leg.tibia, MODEL_Z, -leg.side * 0.9);
        }
        return;
      }
      const { walked, moving, rubbing } = posture;
      for (const leg of legs) {
        const phase = 2 * Math.PI * (walked / CRAWL_CYCLE + leg.offset);
        // Up while swinging forward, down while pushing back.
        const lift = Math.max(0, Math.cos(phase)) * moving;
        turn(leg.coxa, MODEL_Y, -leg.side * Math.sin(phase) * 0.32 * moving);
        turn(leg.femur, MODEL_Z, leg.side * lift * 0.35);
        if (!leg.front || rubbing <= 0) continue;
        const rub = Math.sin(seconds * 26 + (leg.side > 0 ? 0 : Math.PI));
        turn(leg.coxa, MODEL_Y, -leg.side * 0.5 * rubbing);
        turn(leg.femur, MODEL_X, -(0.35 + 0.18 * rub) * rubbing);
      }
    },
  };
}
