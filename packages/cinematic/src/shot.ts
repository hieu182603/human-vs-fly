import {
  POSE_HAND_CAPSULES,
  POSE_HAND_HEADER,
  SNAPSHOT_AGENT_STRIDE,
  SNAPSHOT_HEADER,
  poseCounts,
  poseHandOffset,
  sweepSphere,
  pointBoxDistance,
  v3,
  vAdd,
  vClampLen,
  vDist,
  vMad,
  vSub,
  type StaticBox,
  type V3,
} from '@hvf/core';
import type { ReplayFrame } from './recorder.ts';

/**
 * Shot templates (MVP-CINE-01, MVP-CINE-02): where the camera sits for a replayed moment. Pure
 * math, no three.js, so it runs in Node tests. The camera orbits the fly, picks the clearest
 * angle once, and never goes through a surface.
 */
export interface ShotCamera {
  readonly eye: V3;
  readonly target: V3;
}

export interface ShotRig {
  /** Distance from the fly, metres. */
  readonly radius: number;
  /** Total orbit drift over the clip, radians. */
  readonly drift: number;
  /** Clearance kept from every surface, metres. */
  readonly clearance: number;
}

export const KILL_CAM_RIG: ShotRig = { radius: 0.2, drift: 0.5, clearance: 0.01 };
export const NEAR_MISS_RIG: ShotRig = { radius: 0.14, drift: 0.25, clearance: 0.01 };

/** Position of an agent in a snapshot, or undefined when the id is not there. */
export function agentPosition(agents: Float32Array, id: number): V3 | undefined {
  const n = agents[1] ?? 0;
  for (let i = 0; i < n; i++) {
    const o = SNAPSHOT_HEADER + i * SNAPSHOT_AGENT_STRIDE;
    if (agents[o] === id) return v3(agents[o + 2] ?? 0, agents[o + 3] ?? 0, agents[o + 4] ?? 0);
  }
  return undefined;
}

/** The hand capsule end closest to `p`, with its distance, or undefined when no hand exists. */
export function nearestHandPoint(
  pose: Float32Array,
  p: V3,
): { point: V3; distance: number } | undefined {
  let best: { point: V3; distance: number } | undefined;
  const hands = poseCounts(pose).hands;
  for (let h = 0; h < hands; h++) {
    const o = poseHandOffset(h) + POSE_HAND_HEADER;
    for (let c = 0; c < POSE_HAND_CAPSULES * 2; c++) {
      const q = v3(pose[o + c * 3] ?? 0, pose[o + c * 3 + 1] ?? 0, pose[o + c * 3 + 2] ?? 0);
      const d = vDist(q, p);
      if (!best || d < best.distance) best = { point: q, distance: d };
    }
  }
  return best;
}

/** Moves from `from` toward `to` and stops short of the first surface in between. */
function clearPath(boxes: readonly StaticBox[], from: V3, to: V3, clearance: number): V3 {
  // Next to a wall a clearance sphere already overlaps it and a sweep ignores boxes it starts
  // inside, so shrink the sphere to what fits (same trick as the gameplay cameras).
  let r = clearance;
  for (const b of boxes) {
    const d = pointBoxDistance(b, from) * 0.9;
    if (d < r) r = d;
  }
  const delta = vSub(to, from);
  const hit = sweepSphere(boxes, from, delta, r);
  return hit ? vMad(from, delta, hit.t * 0.98) : to;
}

const AZIMUTHS = 8;
const ELEVATIONS = [0.3, 0.7] as const;

function orbitOffset(azimuth: number, elevation: number, radius: number): V3 {
  const c = Math.cos(elevation);
  return v3(
    Math.sin(azimuth) * c * radius,
    Math.sin(elevation) * radius,
    Math.cos(azimuth) * c * radius,
  );
}

export interface ShotPlan {
  readonly rig: ShotRig;
  readonly azimuth: number;
  readonly elevation: number;
}

/**
 * Picks the orbit angle (8 azimuths x 2 elevations) whose camera spot is farthest from the fly
 * before a surface gets in the way, so the view is as open as the room allows. Ties go to the
 * lowest index: same room and same fly spot always give the same shot.
 */
export function planShot(boxes: readonly StaticBox[], focus: V3, rig: ShotRig): ShotPlan {
  let best = { azimuth: 0, elevation: ELEVATIONS[0] as number, score: -1 };
  for (const elevation of ELEVATIONS) {
    for (let i = 0; i < AZIMUTHS; i++) {
      const azimuth = (i / AZIMUTHS) * Math.PI * 2;
      const spot = vAdd(focus, orbitOffset(azimuth, elevation, rig.radius));
      const reached = clearPath(boxes, focus, spot, rig.clearance);
      const score = vDist(reached, focus);
      if (score > best.score + 1e-9) best = { azimuth, elevation, score };
    }
  }
  return { rig, azimuth: best.azimuth, elevation: best.elevation };
}

/**
 * Camera for one replayed frame. progress is 0..1 through the clip (the orbit drifts with it).
 * The camera looks a little toward the nearest hand so the strike or the dodge is in view.
 */
export function shotCamera(
  plan: ShotPlan,
  boxes: readonly StaticBox[],
  frame: ReplayFrame,
  flyId: number,
  progress: number,
): ShotCamera | undefined {
  const fly = agentPosition(frame.agents, flyId);
  if (!fly) return undefined;
  const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  const spot = vAdd(
    fly,
    orbitOffset(plan.azimuth + plan.rig.drift * p, plan.elevation, plan.rig.radius),
  );
  const eye = clearPath(boxes, fly, spot, plan.rig.clearance);
  const hand = nearestHandPoint(frame.pose, fly);
  const lean = hand ? vClampLen(vSub(hand.point, fly), 0.08) : v3(0, 0, 0);
  return { eye, target: vMad(fly, lean, 0.5) };
}
