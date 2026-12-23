import {
  pointBoxDistance,
  sweepSphere,
  v3,
  vAdd,
  vCross,
  vMad,
  vNorm,
  vScale,
  vSub,
  type StaticBox,
  type V3,
} from '@hvf/core';

/**
 * First- and third-person cameras for both roles (M1). Pure math with no three.js, so it runs in
 * Node tests. The third-person camera sweeps a small sphere from the actor to its desired spot
 * and stops at the first surface, so it never looks through a wall.
 */
export type CameraMode = 'first' | 'third';
export type CameraRole = 'human' | 'fly';

/** MVP-FLOW-03: human first person, fly third person by default; V or R3 switches. */
export const DEFAULT_CAMERA_MODE: Readonly<Record<CameraRole, CameraMode>> = {
  human: 'first',
  fly: 'third',
};

export interface CameraPose {
  readonly eye: V3;
  readonly target: V3;
}

export interface ThirdPersonRig {
  /** Distance behind the actor along the view direction, metres. */
  readonly back: number;
  /** Height above the actor, metres. */
  readonly up: number;
  /** Distance to the actor's right, metres: past a head too big to look over. */
  readonly side: number;
  /** Radius kept clear of every surface, metres. */
  readonly clearance: number;
}

export const FLY_RIG: ThirdPersonRig = { back: 0.07, up: 0.02, side: 0, clearance: 0.004 };
export const HUMAN_RIG: ThirdPersonRig = { back: 1.05, up: 0.2, side: 0.55, clearance: 0.05 };

const UP = v3(0, 1, 0);

/** Moves from `from` toward `to` but stops `clearance` short of the first surface in between. */
export function clearPath(boxes: readonly StaticBox[], from: V3, to: V3, clearance: number): V3 {
  const delta = vSub(to, from);
  // Next to a wall the clearance sphere would already overlap it, and a sweep ignores boxes it
  // starts inside; shrink the sphere so the wall is still seen.
  let r = clearance;
  for (const b of boxes) {
    const d = pointBoxDistance(b, from) * 0.9;
    if (d < r) r = d;
  }
  const hit = sweepSphere(boxes, from, delta, r);
  return hit ? vMad(from, delta, hit.t * 0.98) : to;
}

/** Camera following an actor at `anchor` that looks along `look` (unit). */
export function followCamera(
  boxes: readonly StaticBox[],
  anchor: V3,
  look: V3,
  mode: CameraMode,
  rig: ThirdPersonRig,
  firstPersonLift = 0,
): CameraPose {
  const dir = vNorm(look, v3(0, 0, -1));
  if (mode === 'first') {
    const eye = vMad(anchor, UP, firstPersonLift);
    return { eye, target: vAdd(eye, dir) };
  }
  const right = vScale(vNorm(vCross(dir, UP), v3(1, 0, 0)), rig.side);
  const desired = vAdd(vMad(vMad(anchor, dir, -rig.back), UP, rig.up), right);
  const eye = clearPath(boxes, anchor, desired, rig.clearance);
  // Look a little ahead of the actor so it sits below (or beside) the middle of the screen.
  return { eye, target: vAdd(vMad(anchor, dir, rig.back * 2.5), right) };
}
