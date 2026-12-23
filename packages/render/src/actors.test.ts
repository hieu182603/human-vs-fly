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
import type { HumanAct } from './human-rig.ts';
import { shippedModels } from './test-models.ts';

const models = await shippedModels();
const STANDING: PoseBody = {
  ...readPoseBody(new Float32Array(20), 0),
  from: 'standing',
  to: 'standing',
  progress: 1,
};
/** Half the head's hit box: @hvf/hands DEFAULT_BODY_PARAMS.headHalfExtents. */
const DEFAULT_HEAD = [0.26, 0.29, 0.27] as const;
/** Standing on the floor, as @hvf/hands DEFAULT_BODY_PARAMS places it. */
const POINTS = { head: [1, 1.58, -1.3], chest: [1, 1.19, -1.3], hips: [1, 0.53, -1.3] } as const;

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
  /** Walks to a spot 1/60 s later. */
  function step(tick: number, x: number, z: number): void {
    agents[0] = tick;
    actors.update(agents, pose);
    const by = (p: Point): Point => [p[0] + x, p[1], p[2] + z];
    place({ head: by(points.head), chest: by(points.chest), hips: by(points.hips) });
  }
  return { scene, actors, caps, place, step };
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
    // The skull and jaw (not the nose, ears and hair) fill the box that a hand can touch.
    const half = DEFAULT_HEAD;
    const skull = drawn(scene, ['head-base']);
    const face = drawn(scene, ['head-face']);
    expect(Math.abs(skull.max.y - (POINTS.head[1] + half[1]))).toBeLessThan(0.03);
    expect(Math.abs(skull.min.y - (POINTS.head[1] - half[1]))).toBeLessThan(0.03);
    expect(Math.abs((face.max.x - face.min.x) / 2 - half[0])).toBeLessThan(0.03);
    expect(Math.abs((face.max.x + face.min.x) / 2 - POINTS.head[0])).toBeLessThan(0.02);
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

  it('walks without sliding: a foot on the floor stays where it is', () => {
    const { scene, step } = setup();
    const feet = (): THREE.Vector3[] =>
      ['FootL', 'FootR'].map((name) =>
        new THREE.Vector3().setFromMatrixPosition(
          scene.getObjectByName(name)?.matrixWorld ?? new THREE.Matrix4(),
        ),
      );
    let lifted = 0;
    let before: THREE.Vector3[] | undefined;
    const speed = 0.02;
    for (let i = 1; i <= 120; i++) {
      step(i * 2, 0, -speed * i);
      const now = feet();
      // Let the first step reach full length.
      if (before && i > 60) {
        const slid = now.map((f, k) => Math.abs(f.z - (before?.[k]?.z ?? 0)));
        expect(Math.min(...slid)).toBeLessThan(speed * 0.15);
        lifted = Math.max(lifted, Math.abs((now[0]?.y ?? 0) - (now[1]?.y ?? 0)));
      }
      before = now;
    }
    expect(lifted).toBeGreaterThan(0.03);
  });

  it('plays the Blender performances: face only in play, arms too when no hand can hit', () => {
    const { scene, actors } = setup();
    const palm = (): THREE.Vector3 =>
      new THREE.Vector3().setFromMatrixPosition(
        scene.getObjectByName('Index01L')?.matrixWorld ?? new THREE.Matrix4(),
      );
    const act = (name: HumanAct, wholeBody: boolean): void => {
      actors.setAct({ name, time: 0.9, wholeBody });
      actors.setHumanBody(0, POINTS, STANDING);
      scene.updateMatrixWorld(true);
    };
    const rest = palm();
    const calm = [
      ...((scene.getObjectByName('head-face') as THREE.Mesh).morphTargetInfluences ?? []),
    ];
    for (const name of ['flinch', 'wince', 'miss', 'roar', 'victory', 'give-up'] as const) {
      act(name, false);
      expect(palm().distanceTo(rest), name).toBeLessThan(1e-6);
      expect(
        (scene.getObjectByName('head-face') as THREE.Mesh).morphTargetInfluences,
        name,
      ).not.toEqual(calm);
      act(name, true);
      expect(palm().distanceTo(rest), name).toBeGreaterThan(0.05);
    }
    actors.setAct(null);
    actors.setHumanBody(0, POINTS, STANDING);
    scene.updateMatrixWorld(true);
    expect(palm().distanceTo(rest)).toBeLessThan(1e-6);
  });

  it('leaves nothing of a performance behind when the next match starts elsewhere', () => {
    const { scene, actors, caps, step } = setup();
    actors.setAct({ name: 'victory', time: 0.9, wholeBody: true });
    step(2, 0, 0);
    actors.setAct({ name: 'wince', time: 0.9, wholeBody: false });
    step(4, 0, 1);
    const box = drawn(scene, ['body-skin', 'body-base']);
    // Only the hands stay, where the pose buffer keeps them.
    expect(box.min.z).toBeGreaterThan(Math.min(...caps.filter((_, i) => i % 3 === 2)) - 0.05);
    const fresh = setup();
    fresh.step(4, 0, 1);
    const clean = drawn(fresh.scene, ['body-skin', 'body-base']);
    expect(box.min.distanceTo(clean.min)).toBeLessThan(0.02);
    expect(box.max.distanceTo(clean.max)).toBeLessThan(0.02);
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
      rig.pose({ kind: 'ground', walked: 0, moving: 0, rubbing: 0 }, 0);
      const landed = bounds();
      expect(landed.min.y).toBeCloseTo(-0.004, 4);
      expect(landed.max.z - landed.min.z).toBeCloseTo(0.0115, 4);
      const head = scene.getObjectByName('Head')?.getWorldPosition(new THREE.Vector3());
      expect(head?.z).toBeLessThan(-0.002);
      // The wings beat: over a tenth of a second their top edge travels well up and down.
      const tops: number[] = [];
      for (let i = 0; i < 24; i++) {
        rig.pose({ kind: 'air' }, i / 240);
        scene.updateMatrixWorld(true);
        tops.push(drawn(scene, [rig.wings.name]).max.y);
      }
      expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(0.001);
    },
  );
});
