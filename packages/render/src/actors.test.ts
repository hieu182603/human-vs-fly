import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  FLY_SPECIES,
  POSE_HAND_CAPSULES,
  POSE_HAND_HEADER,
  poseHandOffset,
  poseLength,
  readPoseBody,
  snapshotLength,
  type PoseBody,
} from '@hvf/core';
import { createActorViews } from './actors.ts';
import { createFlyRig } from './fly-rig.ts';
import { shippedModels } from './test-models.ts';

const models = await shippedModels();
const STANDING: PoseBody = {
  ...readPoseBody(new Float32Array(20), 0),
  from: 'standing',
  to: 'standing',
  progress: 1,
};
const POINTS = { head: [1, 1.63, -1.22], chest: [1, 1.45, -1.3], hips: [1, 0.95, -1.28] } as const;

/** A flat left hand pointing at -Z, laid out like @hvf/hands writes it. */
function setup(body = STANDING, points: Parameters<typeof place>[0] = POINTS) {
  const scene = new THREE.Scene();
  const actors = createActorViews(scene, models);
  const agents = new Float32Array(snapshotLength(1));
  agents.set([0, 1, 0, 0]);
  const pose = new Float32Array(poseLength(1, 0, 0));
  pose[0] = 1;
  const caps: number[] = [];
  for (const x of [0.03, 0.01, -0.01, -0.03]) caps.push(0.8 + x, 1.3, -1.764, 0.8 + x, 1.3, -1.836);
  for (let f = 0; f < 5; f++)
    for (let j = 0; j < 3; j++) {
      const x = 0.85 - f * 0.02;
      caps.push(x, 1.3, -1.85 - j * 0.03, x, 1.3, -1.88 - j * 0.03);
    }
  expect(caps).toHaveLength(POSE_HAND_CAPSULES * 6);
  pose.set(caps, poseHandOffset(0) + POSE_HAND_HEADER);
  actors.update(agents, pose);
  place(points);
  function place(at: { head: Point; chest: Point; hips: Point }) {
    actors.setHumanBody(0, at, body);
    scene.updateMatrixWorld(true);
  }
  return { scene, actors, caps };
}
type Point = readonly [number, number, number];

/** Bounds of the drawn vertices, after skinning. */
function drawn(scene: THREE.Scene, names: readonly string[]): THREE.Box3 {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  scene.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || !names.includes(o.name)) return;
    for (let i = 0; i < o.geometry.getAttribute('position').count; i++)
      box.expandByPoint(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld));
  });
  return box;
}

function shape(scene: THREE.Scene, name: string): number | undefined {
  const face = scene.getObjectByName('head-face') as THREE.SkinnedMesh;
  return face.morphTargetInfluences?.[face.morphTargetDictionary?.[name] ?? -1];
}

describe('human model follows the sim', () => {
  it('puts every finger bone at the start of its hit capsule', () => {
    const { scene, caps } = setup();
    ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].forEach((finger, f) => {
      for (let j = 0; j < 3; j++) {
        const at = new THREE.Vector3().setFromMatrixPosition(
          scene.getObjectByName(`${finger}0${j + 1}L`)?.matrixWorld ?? new THREE.Matrix4(),
        );
        const start = new THREE.Vector3().fromArray(caps, (4 + f * 3 + j) * 6);
        expect(at.distanceTo(start)).toBeLessThan(1e-5);
      }
    });
  });

  it('stands on the floor with a face close to the size of the head hit box', () => {
    const { scene } = setup();
    expect(Math.abs(drawn(scene, ['body-skin', 'body-base']).min.y)).toBeLessThan(0.03);
    const face = drawn(scene, ['head-face']);
    const centre = face.getCenter(new THREE.Vector3());
    expect(centre.distanceTo(new THREE.Vector3(...POINTS.head))).toBeLessThan(0.15);
    expect(face.max.x - face.min.x).toBeGreaterThan(0.14);
    expect(face.max.x - face.min.x).toBeLessThan(0.24);
  });

  it('moves only the torso, never the hands, out of the first-person view', () => {
    const { scene, actors } = setup();
    const at = (bone: string): THREE.Vector3 =>
      new THREE.Vector3().setFromMatrixPosition(
        scene.getObjectByName(bone)?.matrixWorld ?? new THREE.Matrix4(),
      );
    const hand = at('Index01L');
    const shoulder = at('UpperArmL');
    actors.setHeadVisible(false);
    actors.setHumanBody(0, POINTS, STANDING);
    expect(at('Index01L').distanceTo(hand)).toBeLessThan(1e-6);
    expect(at('UpperArmL').z).toBeGreaterThan(shoulder.z + 0.1);
  });

  it('shuts the eyes in bed and opens them for a Rage shot', () => {
    const lying: PoseBody = { ...STANDING, from: 'lying', to: 'lying' };
    const bed = { head: [0.35, 0.66, -1.7], chest: [0.35, 0.66, -1.45], hips: [0.35, 0.62, -1] };
    const { scene, actors } = setup(lying, bed as unknown as typeof POINTS);
    expect(shape(scene, 'Blink.L')).toBe(1);
    actors.setFlush(1);
    actors.setHumanBody(0, POINTS, lying);
    expect(shape(scene, 'Blink.L')).toBe(0);
    expect(shape(scene, 'Glare')).toBe(1);
    expect(shape(setup().scene, 'Blink.L')).toBe(0);
  });
});

describe('fly models', () => {
  it.each(FLY_SPECIES)(
    '%s faces -Z, matches the hit size and rests its feet on the surface',
    (s) => {
      const rig = createFlyRig(models.flies[s]);
      const scene = new THREE.Scene();
      scene.add(rig.object);
      const bounds = (): THREE.Box3 => {
        scene.updateMatrixWorld(true);
        return drawn(
          scene,
          [rig.body, rig.wings].map((m) => m.name),
        );
      };
      rig.pose(null);
      const landed = bounds();
      expect(landed.min.y).toBeCloseTo(-0.004, 4);
      expect(landed.max.z - landed.min.z).toBeCloseTo(0.0115, 4);
      const head = scene.getObjectByName('Head')?.getWorldPosition(new THREE.Vector3());
      expect(head?.z).toBeLessThan(-0.002);
      rig.pose(0);
      const flying = bounds();
      expect(flying.max.x - flying.min.x).toBeGreaterThan(landed.max.x - landed.min.x);
    },
  );
});
