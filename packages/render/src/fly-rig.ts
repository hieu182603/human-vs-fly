import * as THREE from 'three/webgpu';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

/** Nose to tail in metres, close to the 4 mm radius sphere the sim collides with. */
const BODY_LENGTH = 0.0115;
/** The sim keeps the middle of a landed fly this far off the surface. */
const REST_HEIGHT = 0.004;

interface Wing {
  readonly bone: THREE.Object3D;
  readonly rest: THREE.Quaternion;
  /** Rotation of the parent bone in the model, at rest. */
  readonly parent: THREE.Quaternion;
  readonly direction: THREE.Vector3;
  readonly side: 1 | -1;
}

/** One posable copy of a fly model, facing -Z like the sim. */
export interface FlyRig {
  readonly object: THREE.Group;
  readonly body: THREE.Mesh;
  readonly wings: THREE.Mesh;
  /** The model's own materials. */
  readonly skin: THREE.MeshStandardMaterial;
  readonly membrane: THREE.MeshStandardMaterial;
  /** `flap` is the wing angle above level, or null for folded wings on a surface. */
  pose(flap: number | null): void;
}

export function createFlyRig(model: THREE.Object3D): FlyRig {
  const copy = clone(model);
  copy.updateMatrixWorld(true);
  const meshes: THREE.SkinnedMesh[] = [];
  const wings: Wing[] = [];
  const box = new THREE.Box3();
  copy.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) {
      o.computeBoundingBox();
      if (o.boundingBox) box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));
      // The bounds are of the rest pose, and the whole fly is a few pixels wide anyway.
      o.frustumCulled = false;
      meshes.push(o);
    }
    if ((o.name === 'WingL' || o.name === 'WingR') && o.parent) {
      wings.push({
        bone: o,
        rest: o.quaternion.clone(),
        parent: o.parent.getWorldQuaternion(new THREE.Quaternion()),
        // Blender bones point along their own Y axis.
        direction: new THREE.Vector3(0, 1, 0).applyQuaternion(
          o.getWorldQuaternion(new THREE.Quaternion()),
        ),
        side: o.name === 'WingL' ? 1 : -1,
      });
    }
  });
  const named = (name: string): THREE.SkinnedMesh => {
    const mesh = meshes.find((m) => (m.material as THREE.Material).name === name);
    if (!mesh) throw new Error(`fly model has no ${name}`);
    return mesh;
  };
  const body = named('body');
  const membrane = named('wing');
  const scale = BODY_LENGTH / (box.max.z - box.min.z);
  copy.scale.setScalar(scale);
  copy.rotation.y = Math.PI;
  const object = new THREE.Group();
  object.add(copy);

  const target = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const inverse = new THREE.Quaternion();
  return {
    object,
    body,
    wings: membrane,
    skin: body.material as THREE.MeshStandardMaterial,
    membrane: membrane.material as THREE.MeshStandardMaterial,
    pose(flap) {
      copy.position.y = flap === null ? -REST_HEIGHT - box.min.y * scale : 0;
      for (const w of wings) {
        w.bone.quaternion.copy(w.rest);
        if (flap === null) continue;
        target.set(w.side * Math.cos(flap), Math.sin(flap), -0.45).normalize();
        turn.setFromUnitVectors(w.direction, target);
        inverse.copy(w.parent).invert();
        w.bone.quaternion.premultiply(w.parent).premultiply(turn).premultiply(inverse);
      }
    },
  };
}
