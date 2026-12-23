import * as THREE from 'three/webgpu';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { POSE_HAND_CAPSULES, type HumanPosture, type PoseBody } from '@hvf/core';

type Point = readonly [number, number, number];

/** Where the sim says the body is, in world space. */
export interface HumanBodyPoints {
  readonly head: Point;
  /** Middle of the shoulders. */
  readonly chest: Point;
  readonly hips: Point;
}

type Side = 'L' | 'R';
const SIDES: readonly Side[] = ['L', 'R'];

/**
 * The character is drawn as a cartoon with a huge head and short limbs, while the sim hits a body
 * of normal proportions. Each part is resized to the sim's shape, so what the fly sees is what
 * the hit test uses.
 */
const HEAD_SCALE = 0.42;
const TORSO_WIDTH = 0.85;
const LEG_WIDTH = 0.8;
const ARM_WIDTH = 0.62;
const FINGER_WIDTH = 0.43;
/** The model's palm (wrist to knuckles, index to little finger) against the sim's palm box. */
const PALM_SCALE = { across: 0.436, along: 0.61, thick: 0.43 } as const;

const UPPER_ARM = 0.31;
const FOREARM = 0.29;
const THIGH = 0.45;
const SHIN = 0.45;
const ANKLE_HEIGHT = 0.085;

/** Landmarks of the rest pose in model space (T-pose, facing +Z, left hand toward +X). */
const REST = {
  hips: new THREE.Vector3(0, 0.4618, 0),
  shoulders: new THREE.Vector3(0, 1.0358, 0),
  headBase: new THREE.Vector3(0, 1.1068, 0),
  headCentre: new THREE.Vector3(0, 1.42, 0.03),
} as const;
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const;
const PALM_ROWS = 4;
const FINGER_TIP_RADIUS = 0.009;

/** Metres the shoulders move out of the player's own view. */
const OWN_VIEW = { back: 0.2, down: 0.06 } as const;

const BLUSHING: ReadonlySet<string> = new Set(['head-skin', 'head-base', 'head-beard']);
/** How much of the turn toward the knees each part of the spine takes. */
const SPINE_TWIST = [
  ['Pelvis', 0.7],
  ['Spine', 0.35],
  ['Chest', 0],
] as const;

const FORWARD = new THREE.Vector3(0, 0, 1);

/** Axes with Y along `along` and Z as close to `front` as possible. */
function frame(along: THREE.Vector3, front: THREE.Vector3): THREE.Matrix4 {
  const y = along.clone().normalize();
  const x = y.clone().cross(front);
  // Any side will do when the hint runs along the limb.
  if (x.lengthSq() < 1e-8) x.set(y.y, y.z, y.x).cross(y);
  x.normalize();
  return new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y));
}

/** Moves a part from its rest placement to its target: where, which way, and how it stretches. */
function placement(
  restAt: THREE.Vector3,
  restFrame: THREE.Matrix4,
  at: THREE.Vector3,
  target: THREE.Matrix4,
  scale: THREE.Vector3,
): THREE.Matrix4 {
  return target
    .clone()
    .setPosition(at)
    .scale(scale)
    .multiply(restFrame.clone().setPosition(restAt).invert());
}

/** Elbow or knee between two joints; the limb stretches when the target is out of reach. */
function bend(
  from: THREE.Vector3,
  to: THREE.Vector3,
  upper: number,
  lower: number,
  pole: THREE.Vector3,
): THREE.Vector3 {
  const axis = to.clone().sub(from);
  const length = Math.max(axis.length(), 1e-4);
  axis.divideScalar(length);
  const reach = Math.min(length, upper + lower);
  const along = Math.min(
    length,
    ((upper * upper - lower * lower + reach * reach) / (2 * reach)) * (length / reach),
  );
  const out = pole.clone().addScaledVector(axis, -pole.dot(axis));
  if (out.lengthSq() < 1e-8) out.set(axis.y, axis.z, axis.x);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  return from.clone().addScaledVector(axis, along).addScaledVector(out.normalize(), height);
}

interface Stance {
  /** Turns the model (up +Y, front +Z) into the posture. */
  readonly turn: THREE.Quaternion;
  readonly feet: Readonly<Record<Side, THREE.Vector3>>;
  readonly knees: THREE.Vector3;
  readonly toes: THREE.Vector3;
}

function missing(part: string): never {
  throw new Error(`human model has no ${part}`);
}

export interface HumanRig {
  readonly object: THREE.Object3D;
  setHand(side: Side, pose: Float32Array, offset: number): void;
  setBody(points: HumanBodyPoints, body: PoseBody): void;
  setHeadVisible(visible: boolean): void;
  /** 0 calm .. 1 red with rage. */
  setFlush(amount: number): void;
}

export function createHumanRig(model: THREE.Object3D, flushColor: THREE.Color): HumanRig {
  const object = clone(model);
  object.updateMatrixWorld(true);
  const bones: { bone: THREE.Bone; rest: THREE.Matrix4 }[] = [];
  const headGroup = new THREE.Group();
  headGroup.name = 'human-head';
  const meshes: THREE.SkinnedMesh[] = [];
  object.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push({ bone: o, rest: o.matrixWorld.clone() });
    else if (o instanceof THREE.SkinnedMesh) meshes.push(o);
  });
  const blush: { material: THREE.MeshStandardMaterial; calm: THREE.Color }[] = [];
  for (const mesh of meshes) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Bones move far from the rest pose the bounds were measured in.
    mesh.frustumCulled = false;
    if (!mesh.name.startsWith('head-')) continue;
    headGroup.add(mesh);
    if (BLUSHING.has(mesh.name)) {
      // The hands share these materials in the file and must not turn red.
      const material = (mesh.material as THREE.MeshStandardMaterial).clone();
      mesh.material = material;
      blush.push({ material, calm: material.color.clone() });
    }
  }
  object.add(headGroup);
  const face = meshes.find((m) => m.name === 'head-face') ?? missing('face');
  // Every bone matrix is written directly below.
  for (const { bone } of bones) bone.matrixWorldAutoUpdate = false;
  const restAt = (name: string): THREE.Vector3 => {
    const found = bones.find((b) => b.bone.name === name);
    if (!found) return missing(name);
    return new THREE.Vector3().setFromMatrixPosition(found.rest);
  };

  /** How far each part has moved from rest. A bone without an entry follows its parent. */
  const moved = new Map<string, THREE.Matrix4>();
  function segment(
    bone: string,
    rest: readonly [THREE.Vector3, THREE.Vector3],
    from: THREE.Vector3,
    to: THREE.Vector3,
    front: THREE.Vector3,
    width: number,
  ): void {
    const restAxis = rest[1].clone().sub(rest[0]);
    const axis = to.clone().sub(from);
    const stretch = Math.max(axis.length(), 1e-4) / restAxis.length();
    moved.set(
      bone,
      placement(
        rest[0],
        frame(restAxis, FORWARD),
        from,
        frame(axis, front),
        new THREE.Vector3(width, stretch, width),
      ),
    );
  }

  const fingers = SIDES.map((side) =>
    FINGERS.map((finger) => {
      const joints = [1, 2, 3].map((i) => restAt(`${finger}0${i}${side}`));
      const [, middle, last] = joints as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      return [...joints, last.clone().addScaledVector(last.clone().sub(middle), 1.1)];
    }),
  );
  const arm = SIDES.map((side) => ({
    upper: restAt(`UpperArm${side}`),
    fore: restAt(`Forearm${side}`),
    wrist: restAt(`Palm${side}`),
    palm: restAt(`Palm${side}`)
      .add(restAt(`Middle01${side}`))
      .multiplyScalar(0.5)
      .setY((restAt(`Index01${side}`).y + restAt(`Little01${side}`).y) / 2),
  }));
  const leg = SIDES.map((side) => ({
    thigh: restAt(`Thigh${side}`),
    shin: restAt(`Shin${side}`),
    foot: restAt(`Foot${side}`),
  }));

  const hands: Partial<Record<Side, Float32Array>> = {};
  let headVisible = true;
  let flushed = 0;
  let stride = 0;
  let swing = 0;
  const lastHips = new THREE.Vector3();

  function stance(posture: HumanPosture, hips: THREE.Vector3, body: PoseBody): Stance {
    const lying = posture === 'lying';
    const yaw = lying ? 0 : body.yaw;
    const up = lying ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const front = lying
      ? new THREE.Vector3(-Math.sin(body.roll), Math.cos(body.roll), 0)
      : new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
    const left = up.clone().cross(front);
    const turn = new THREE.Quaternion().setFromRotationMatrix(frame(up, front));
    const foot = (side: number): THREE.Vector3 => {
      const at = hips.clone();
      if (lying) return at.addScaledVector(left, side * 0.09).addScaledVector(up, -0.86);
      if (posture === 'sitting') {
        // The seat is the right edge of the bed, so the legs hang over that side (+X).
        return at.add(new THREE.Vector3(0.4, 0, side * -0.1)).setY(ANKLE_HEIGHT);
      }
      const phase = Math.sin(stride) * side * swing;
      return at
        .addScaledVector(left, side * 0.11)
        .addScaledVector(front, phase * 0.2)
        .setY(ANKLE_HEIGHT + Math.max(0, Math.cos(stride) * side) * swing * 0.05);
    };
    const side = new THREE.Vector3(1, 0, 0);
    const sitting = posture === 'sitting';
    return {
      turn,
      feet: { L: foot(1), R: foot(-1) },
      knees: sitting ? new THREE.Vector3(0.7, 0.7, 0) : front,
      toes: sitting ? side : front,
    };
  }

  function solveHand(index: number, caps: Float32Array, body: THREE.Quaternion): void {
    const side = SIDES[index] as Side;
    const restArm = arm[index];
    const restFingers = fingers[index];
    const torso = moved.get('Chest');
    if (!restArm || !restFingers || !torso) return;
    const at = (capsule: number, end: 0 | 1): THREE.Vector3 =>
      new THREE.Vector3().fromArray(caps, capsule * 6 + end * 3);
    const middle = (capsule: number): THREE.Vector3 =>
      at(capsule, 0).add(at(capsule, 1)).multiplyScalar(0.5);
    const along = at(0, 1).sub(at(0, 0)).normalize();
    const thumb = middle(0).sub(middle(PALM_ROWS - 1));
    const facing = thumb.cross(along).normalize();
    if (side === 'L') facing.negate();
    const centre = middle(0)
      .add(middle(PALM_ROWS - 1))
      .multiplyScalar(0.5);
    const palm = placement(
      restArm.palm,
      frame(new THREE.Vector3(side === 'L' ? 1 : -1, 0, 0), FORWARD),
      centre,
      frame(along, facing),
      new THREE.Vector3(PALM_SCALE.across, PALM_SCALE.along, PALM_SCALE.thick),
    );
    moved.set(`Palm${side}`, palm);
    restFingers.forEach((joints, f) => {
      for (let j = 0; j < 3; j++) {
        const c = PALM_ROWS + f * 3 + j;
        const from = at(c, 0);
        const to = at(c, 1);
        const axis = to.clone().sub(from).normalize();
        // The capsule's round cap is part of the fingertip.
        if (j === 2) to.addScaledVector(axis, FINGER_TIP_RADIUS);
        segment(
          `${FINGERS[f]}0${j + 1}${side}`,
          [joints[j] as THREE.Vector3, joints[j + 1] as THREE.Vector3],
          from,
          to,
          facing,
          FINGER_WIDTH,
        );
      }
    });
    const shoulder = restArm.upper.clone().applyMatrix4(torso);
    const wrist = restArm.wrist.clone().applyMatrix4(palm);
    // Elbows hang down and out.
    const pole = new THREE.Vector3(side === 'L' ? 0.5 : -0.5, -0.7, -0.15).applyQuaternion(body);
    const elbow = bend(shoulder, wrist, UPPER_ARM, FOREARM, pole);
    const front = facing.clone().addScaledVector(pole, 0.01);
    segment(`UpperArm${side}`, [restArm.upper, restArm.fore], shoulder, elbow, front, ARM_WIDTH);
    segment(`Forearm${side}`, [restArm.fore, restArm.wrist], elbow, wrist, front, ARM_WIDTH);
  }

  function express(asleep: boolean): void {
    const set = (shape: string, value: number): void => {
      const i = face.morphTargetDictionary?.[shape];
      if (i === undefined || !face.morphTargetInfluences)
        throw new Error(`human model has no face shape ${shape}`);
      face.morphTargetInfluences[i] = value;
    };
    const shut = asleep && flushed === 0 ? 1 : 0;
    set('Blink.L', shut);
    set('Blink.R', shut);
    set('Lips.Sleep', shut);
    set('BrowKnit', flushed);
    set('Glare', flushed);
    set('Lips.Clench', flushed);
  }

  return {
    object,
    setHand(side, pose, offset) {
      const caps = (hands[side] ??= new Float32Array(POSE_HAND_CAPSULES * 6));
      caps.set(pose.subarray(offset, offset + caps.length));
    },
    setBody(points, body) {
      const hips = new THREE.Vector3(...points.hips);
      const chest = new THREE.Vector3(...points.chest);
      const head = new THREE.Vector3(...points.head);
      const t = body.from === body.to ? 1 : body.progress;

      const upright = body.to === 'standing' || body.to === 'crouching';
      const step = Math.hypot(hips.x - lastHips.x, hips.z - lastHips.z);
      const walking = upright && t >= 1 && step > 1e-4 && step < 0.2;
      if (walking) stride += step * 9;
      swing += ((walking ? 1 : 0) - swing) * 0.15;
      lastHips.copy(hips);

      const from = stance(body.from, hips, body);
      const to = stance(body.to, hips, body);
      const turn = from.turn.clone().slerp(to.turn, t);
      const front = FORWARD.clone().applyQuaternion(turn);
      const toward = from.toes.clone().lerp(to.toes, t);
      // From the character's own eyes the shirt would cover the hands, so the torso leans back.
      if (!headVisible)
        chest
          .addScaledVector(front, -OWN_VIEW.back)
          .addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(turn), -OWN_VIEW.down);
      for (const [bone, twist] of SPINE_TWIST) {
        const facing = front.clone().lerp(toward, twist);
        segment(bone, [REST.hips, REST.shoulders], hips, chest, facing, TORSO_WIDTH);
      }
      const headMatrix = new THREE.Matrix4()
        .compose(head, turn, new THREE.Vector3().setScalar(HEAD_SCALE))
        .multiply(new THREE.Matrix4().makeTranslation(REST.headCentre.clone().negate()));
      moved.set('Head', headMatrix);
      // Without a head the neck would be an open tube in front of the camera.
      const neckTop = headVisible
        ? REST.headBase.clone().applyMatrix4(headMatrix)
        : chest.clone().lerp(hips, 0.1);
      segment(
        'Neck',
        [REST.shoulders, REST.headBase],
        chest,
        neckTop,
        front,
        headVisible ? 0.6 : 0.01,
      );

      const pelvis = moved.get('Pelvis') as THREE.Matrix4;
      SIDES.forEach((side, i) => {
        const rest = leg[i] as (typeof leg)[number];
        const hip = rest.thigh.clone().applyMatrix4(pelvis);
        const foot = from.feet[side].clone().lerp(to.feet[side], t);
        const knee = bend(hip, foot, THIGH, SHIN, from.knees.clone().lerp(to.knees, t));
        const down = foot.clone().sub(knee);
        segment(`Thigh${side}`, [rest.thigh, rest.shin], hip, knee, toward, LEG_WIDTH);
        segment(`Shin${side}`, [rest.shin, rest.foot], knee, foot, toward, LEG_WIDTH);
        const sole = body.to === 'lying' && t >= 1 ? down.negate() : new THREE.Vector3(0, 1, 0);
        moved.set(
          `Foot${side}`,
          placement(
            rest.foot,
            new THREE.Matrix4(),
            foot,
            frame(sole, toward),
            new THREE.Vector3().setScalar(LEG_WIDTH),
          ),
        );
      });
      SIDES.forEach((side, i) => {
        const caps = hands[side];
        if (caps) solveHand(i, caps, turn);
      });

      express(body.to === 'lying');
      // Parents come first in the list, so what they did is known before their children ask.
      const applied = new Map<string, THREE.Matrix4>();
      for (const { bone, rest } of bones) {
        const move = moved.get(bone.name) ?? applied.get(bone.parent?.name ?? '');
        if (!move) continue;
        applied.set(bone.name, move);
        bone.matrixWorld.multiplyMatrices(move, rest);
      }
    },
    setHeadVisible(visible) {
      headVisible = visible;
      headGroup.visible = visible;
    },
    setFlush(amount) {
      flushed = Math.max(0, Math.min(amount, 1));
      for (const { material, calm } of blush)
        material.color.copy(calm).lerp(flushColor, flushed * 0.6);
    },
  };
}
