import * as THREE from 'three/webgpu';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { POSE_HAND_CAPSULES, SIM_HZ, type HumanPosture, type PoseBody } from '@hvf/core';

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
 * Size of the Blender character in the room. The body shapes in @hvf/hands are measured from it,
 * so the character keeps its own proportions and the fly still meets what it sees. The hands are
 * the exception: they are drawn at the size of the sim's hands.
 */
export const HUMAN_SCALE = 1.15;
const FOREARM_WIDTH = 0.8;
const FINGER_WIDTH = 0.43;
/** The model's palm (wrist to knuckles, index to little finger) against the sim's palm box. */
const PALM_SCALE = { across: 0.436, along: 0.61, thick: 0.43 } as const;

const UPPER_ARM = 0.22 * HUMAN_SCALE;
const FOREARM = 0.145 * HUMAN_SCALE;
const THIGH = 0.198 * HUMAN_SCALE;
const SHIN = 0.188 * HUMAN_SCALE;
const ANKLE_HEIGHT = 0.102 * HUMAN_SCALE;
const FOOT_SIDE = 0.155 * HUMAN_SCALE;

/** Metres walked in one full step cycle, and the part of it a foot stays planted. */
const STEP_CYCLE = 0.54;
const PLANTED = 0.6;
const HALF_STEP = (STEP_CYCLE * PLANTED) / 2;
const STEP_LIFT = 0.07;
/** Metres past the arm's length where the torso starts to lean, and how far it goes. */
const LEAN_START = 0.16;
const MAX_LEAN = 0.14;
/** Seconds to blend a performance in and out. */
const ACT_FADE = 0.18;

/** Landmarks of the rest pose in model space (T-pose, facing +Z, left hand toward +X). */
const REST = {
  hips: new THREE.Vector3(0, 0.4618, 0),
  shoulders: new THREE.Vector3(0, 1.0358, 0),
  headBase: new THREE.Vector3(0, 1.1068, 0),
  headCentre: new THREE.Vector3(0, 1.374, 0),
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

/** A performance from the Blender file, by its clip name in human.glb. */
export type HumanAct = 'flinch' | 'wince' | 'miss' | 'roar' | 'victory' | 'give-up';

export interface ActPose {
  readonly name: HumanAct;
  /** Seconds into the clip. */
  readonly time: number;
  /**
   * Also play the torso and arms. Only while no hand can touch the fly (cinematics, the end of a
   * match): the drawn hands then leave the ones the hit test uses.
   */
  readonly wholeBody: boolean;
}

/** Where one foot is in its cycle: along the walk (-1 back .. 1 front), its lift and its pitch. */
export function footCycle(phase: number): { along: number; lift: number; pitch: number } {
  const p = phase - Math.floor(phase);
  // Planted: the foot goes back exactly as fast as the body goes forward, so it does not slide.
  if (p < PLANTED) return { along: 1 - (2 * p) / PLANTED, lift: 0, pitch: 0 };
  const u = (p - PLANTED) / (1 - PLANTED);
  return {
    along: -Math.cos(Math.PI * u),
    lift: Math.sin(Math.PI * u),
    pitch: Math.sin(2 * Math.PI * u),
  };
}

function missing(part: string): never {
  throw new Error(`human model has no ${part}`);
}

export interface HumanRig {
  readonly object: THREE.Object3D;
  setHand(side: Side, pose: Float32Array, offset: number): void;
  /** `tick` is the sim tick of the pose; idle motion runs on it, so pauses and replays agree. */
  setBody(points: HumanBodyPoints, body: PoseBody, tick: number): void;
  /** Plays one frame of a performance over the sim's pose, or stops it. */
  setAct(act: ActPose | null): void;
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

  /** A hidden copy that plays the Blender clips; its bones are read, never drawn. */
  const actor = clone(model);
  const mixer = new THREE.AnimationMixer(actor);
  const actorBones = new Map<string, THREE.Object3D>();
  let actorFace: THREE.Mesh | undefined;
  actor.traverse((o) => {
    if (o instanceof THREE.Bone) actorBones.set(o.name, o);
    else if (o.name === 'head-face') actorFace = o as THREE.Mesh;
  });
  let act: ActPose | null = null;
  let playing: THREE.AnimationAction | null = null;
  let actWeight = 0;

  /** Puts the hidden copy at the current frame of the performance. */
  function sampleAct(): void {
    actWeight = 0;
    if (!act) return;
    const { name, time } = act;
    if (playing?.getClip().name !== name) {
      const clip = model.animations.find((c) => c.name === name) ?? missing(`clip ${name}`);
      mixer.stopAllAction();
      playing = mixer.clipAction(clip).play();
      playing.setLoop(THREE.LoopOnce, 1).clampWhenFinished = true;
    }
    const length = playing.getClip().duration;
    playing.paused = false;
    playing.enabled = true;
    playing.time = Math.max(0, Math.min(time, length));
    mixer.update(0);
    actor.updateMatrixWorld(true);
    actWeight = THREE.MathUtils.smoothstep(Math.min(time, length - time), 0, ACT_FADE);
  }

  /** How far a bone has moved from rest in the performance, in model space. */
  function acted(name: string, rest: THREE.Matrix4): THREE.Matrix4 {
    const bone = actorBones.get(name) ?? missing(name);
    return bone.matrixWorld.clone().multiply(rest.clone().invert());
  }

  function blend(from: THREE.Matrix4, to: THREE.Matrix4, weight: number): THREE.Matrix4 {
    if (weight >= 1) return to.clone();
    const a = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()] as const;
    const b = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()] as const;
    from.decompose(...a);
    to.decompose(...b);
    return new THREE.Matrix4().compose(
      a[0].lerp(b[0], weight),
      a[1].slerp(b[1], weight),
      a[2].lerp(b[2], weight),
    );
  }

  const restOf = new Map(bones.map(({ bone, rest }) => [bone.name, rest]));
  const upperBody = bones
    .map(({ bone }) => bone.name)
    .filter((name) => !/^(Root|Pelvis|Thigh|Shin|Foot|Toe)|Toe\d/.test(name));
  const actedOnly = new Set<string>();

  const hands: Partial<Record<Side, Float32Array>> = {};
  let headVisible = true;
  let flushed = 0;
  /** Step cycles walked, how much of a full step the feet take, and the same for turning. */
  let stride = 0;
  let swing = 0;
  let shuffle = 0;
  let lastTick = 0;
  let lastYaw = 0;
  const heading = new THREE.Vector3(0, 0, -1);
  const lastHips = new THREE.Vector3();

  function walk(hips: THREE.Vector3, body: PoseBody, tick: number): void {
    const seconds = Math.max(0, Math.min((tick - lastTick) / SIM_HZ, 0.1));
    lastTick = tick;
    const step = new THREE.Vector3(hips.x - lastHips.x, 0, hips.z - lastHips.z);
    lastHips.copy(hips);
    const turned = Math.abs(Math.atan2(Math.sin(body.yaw - lastYaw), Math.cos(body.yaw - lastYaw)));
    lastYaw = body.yaw;
    const upright = body.from === body.to && (body.to === 'standing' || body.to === 'crouching');
    const distance = step.length();
    if (!upright || distance > 0.2) {
      swing = shuffle = 0;
      return;
    }
    if (distance > 1e-5) {
      heading.lerp(step.divideScalar(distance), 1 - Math.exp(-distance / 0.05)).normalize();
      swing += (1 - swing) * (1 - Math.exp(-distance / 0.06));
    } else swing *= Math.exp(-seconds * 12);
    if (turned > 1e-4) shuffle += (1 - shuffle) * (1 - Math.exp(-turned / 0.25));
    else shuffle *= Math.exp(-seconds * 10);
    stride += (distance + turned * FOOT_SIDE * 1.5) / STEP_CYCLE;
  }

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
      if (lying)
        return at.addScaledVector(left, side * FOOT_SIDE).addScaledVector(up, -THIGH - SHIN);
      if (posture === 'sitting') {
        // The seat is the right edge of the bed, so the short legs dangle over that side (+X).
        const dangle = Math.sin(lastTick * 0.02 + side) * 0.03;
        return at.add(new THREE.Vector3(THIGH + 0.04 + dangle, -SHIN + 0.03, side * -FOOT_SIDE));
      }
      const { along, lift } = footCycle(stride + (side > 0 ? 0 : 0.5));
      return at
        .addScaledVector(left, side * FOOT_SIDE)
        .addScaledVector(heading, along * HALF_STEP * swing)
        .setY(ANKLE_HEIGHT + lift * STEP_LIFT * Math.max(swing, shuffle * 0.6));
    };
    const side = new THREE.Vector3(1, 0, 0);
    const sitting = posture === 'sitting';
    return {
      turn,
      feet: { L: foot(1), R: foot(-1) },
      knees: sitting ? new THREE.Vector3(0.7, 0.7, 0) : front.clone().addScaledVector(up, 0.2),
      toes: sitting ? side : front,
    };
  }

  /** Leans the torso toward hands beyond the short arms, so the arms stretch less. */
  function lean(chest: THREE.Vector3): THREE.Vector3 {
    const total = new THREE.Vector3();
    for (const side of SIDES) {
      const caps = hands[side];
      if (!caps) continue;
      const to = new THREE.Vector3().fromArray(caps).sub(chest);
      const beyond = to.length() - UPPER_ARM - FOREARM - LEAN_START;
      if (beyond > 0) total.addScaledVector(to.normalize(), Math.min(beyond * 0.5, MAX_LEAN));
    }
    return total.clampLength(0, MAX_LEAN);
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
    segment(`UpperArm${side}`, [restArm.upper, restArm.fore], shoulder, elbow, front, HUMAN_SCALE);
    segment(`Forearm${side}`, [restArm.fore, restArm.wrist], elbow, wrist, front, FOREARM_WIDTH);
  }

  /** Blends the performance over everything above the hips; the legs stay on the floor. */
  function perform(turn: THREE.Quaternion): void {
    if (!act?.wholeBody || actWeight <= 0) {
      for (const name of actedOnly) moved.delete(name);
      return;
    }
    const pelvis = moved.get('Pelvis') ?? missing('Pelvis');
    const pelvisRest = restOf.get('Pelvis') ?? missing('Pelvis');
    const base = new THREE.Matrix4()
      .compose(
        REST.hips.clone().applyMatrix4(pelvis),
        turn,
        new THREE.Vector3().setScalar(HUMAN_SCALE),
      )
      .multiply(new THREE.Matrix4().makeTranslation(REST.hips.clone().negate()))
      .multiply(acted('Pelvis', pelvisRest).invert());
    /** Where the sim's pose has each bone; one it does not place follows its parent. */
    const own = new Map<string, THREE.Matrix4>();
    for (const { bone } of bones) {
      const move = actedOnly.has(bone.name) ? undefined : moved.get(bone.name);
      own.set(bone.name, move ?? own.get(bone.parent?.name ?? '') ?? pelvis);
      if (!move) actedOnly.add(bone.name);
    }
    for (const name of upperBody) {
      const rest = restOf.get(name) ?? missing(name);
      const target = base.clone().multiply(actorBones.get(name)?.matrixWorld ?? missing(name));
      const from = (own.get(name) ?? missing(name)).clone().multiply(rest);
      moved.set(name, blend(from, target, actWeight).multiply(rest.clone().invert()));
    }
  }

  function express(asleep: boolean): void {
    const shut = asleep && flushed === 0 && !act ? 1 : 0;
    const own: Readonly<Record<string, number>> = {
      'Blink.L': shut,
      'Blink.R': shut,
      'Lips.Sleep': shut,
      BrowKnit: flushed,
      Glare: flushed,
      'Lips.Clench': act?.name === 'roar' ? 0 : flushed,
    };
    const { morphTargetDictionary: shapes, morphTargetInfluences: values } = face;
    if (!shapes || !values) return missing('face shapes');
    for (const shape of Object.keys(own)) if (!(shape in shapes)) missing(`face shape ${shape}`);
    for (const [shape, i] of Object.entries(shapes))
      values[i] = Math.max(
        own[shape] ?? 0,
        (actorFace?.morphTargetInfluences?.[i] ?? 0) * actWeight,
      );
  }

  return {
    object,
    setHand(side, pose, offset) {
      const caps = (hands[side] ??= new Float32Array(POSE_HAND_CAPSULES * 6));
      caps.set(pose.subarray(offset, offset + caps.length));
    },
    setBody(points, body, tick) {
      const hips = new THREE.Vector3(...points.hips);
      const chest = new THREE.Vector3(...points.chest);
      const head = new THREE.Vector3(...points.head);
      const t = body.from === body.to ? 1 : body.progress;

      walk(hips, body, tick);
      sampleAct();
      // Each step drops the hips a little and swings them over the planted foot.
      const cycle = stride * 2 * Math.PI;
      const sway = Math.sin(cycle - 0.6) * swing;
      const breath = Math.sin(tick * 0.014) * 0.004;
      hips.y -= swing * (0.014 - 0.012 * Math.cos(cycle * 2));
      chest.y += breath - swing * (0.008 - 0.008 * Math.cos(cycle * 2));

      const from = stance(body.from, hips, body);
      const to = stance(body.to, hips, body);
      const turn = from.turn.clone().slerp(to.turn, t);
      const front = FORWARD.clone().applyQuaternion(turn);
      const side = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
      hips.addScaledVector(side, sway * 0.02);
      chest.addScaledVector(side, -sway * 0.008).addScaledVector(heading, swing * 0.015);
      const toward = from.toes.clone().lerp(to.toes, t);
      // From the character's own eyes the shirt would cover the hands, so the torso leans back.
      if (!headVisible)
        chest
          .addScaledVector(front, -OWN_VIEW.back)
          .addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(turn), -OWN_VIEW.down);
      chest.add(lean(chest));
      for (const [bone, twist] of SPINE_TWIST) {
        const facing = front
          .clone()
          .lerp(toward, twist)
          .addScaledVector(side, Math.cos(cycle) * swing * (twist - 0.35) * 0.4);
        segment(bone, [REST.hips, REST.shoulders], hips, chest, facing, HUMAN_SCALE);
      }
      const headMatrix = new THREE.Matrix4()
        .compose(head, turn, new THREE.Vector3().setScalar(HUMAN_SCALE))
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
        headVisible ? HUMAN_SCALE : 0.01,
      );

      const pelvis = moved.get('Pelvis') as THREE.Matrix4;
      SIDES.forEach((side, i) => {
        const rest = leg[i] as (typeof leg)[number];
        const hip = rest.thigh.clone().applyMatrix4(pelvis);
        const foot = from.feet[side].clone().lerp(to.feet[side], t);
        const knee = bend(hip, foot, THIGH, SHIN, from.knees.clone().lerp(to.knees, t));
        const down = foot.clone().sub(knee);
        segment(`Thigh${side}`, [rest.thigh, rest.shin], hip, knee, toward, HUMAN_SCALE);
        segment(`Shin${side}`, [rest.shin, rest.foot], knee, foot, toward, HUMAN_SCALE);
        const flat = new THREE.Vector3(0, 1, 0);
        const { pitch } = footCycle(stride + (side === 'L' ? 0 : 0.5));
        flat.addScaledVector(toward, pitch * swing * 0.5);
        const shin = down.negate().normalize();
        const rest0 = body.from === 'lying' ? shin : flat;
        const sole = rest0.clone().lerp(body.to === 'lying' ? shin : flat, t);
        moved.set(
          `Foot${side}`,
          placement(
            rest.foot,
            new THREE.Matrix4(),
            foot,
            frame(sole, toward),
            new THREE.Vector3().setScalar(HUMAN_SCALE),
          ),
        );
      });
      SIDES.forEach((side, i) => {
        const caps = hands[side];
        if (caps) solveHand(i, caps, turn);
      });

      express(body.to === 'lying');
      perform(turn);
      // Parents come first in the list, so what they did is known before their children ask.
      const applied = new Map<string, THREE.Matrix4>();
      for (const { bone, rest } of bones) {
        const move = moved.get(bone.name) ?? applied.get(bone.parent?.name ?? '');
        if (!move) continue;
        applied.set(bone.name, move);
        bone.matrixWorld.multiplyMatrices(move, rest);
      }
    },
    setAct(next) {
      act = next;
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
