import {
  CommandKind,
  HumanFlag,
  decodeCommand,
  dcos,
  dsin,
  sweepSphere,
  v3,
  vAdd,
  vScale,
  type AgentId,
  type HumanPosture,
  type StaticBox,
  type StepContext,
  type V3,
  type WorldState,
} from '@hvf/core';

/**
 * Human body (MVP-FLOW-04, MVP-HAND-09): lying in bed, sitting up, standing, crouching, walking
 * with collision and turning to face where the player looks. The body decides where the
 * shoulders, the eyes and the head are; hands reach from the shoulders. Pure sim code.
 */
export interface PostureShape {
  /** Offsets from the agent position with the body facing -Z (yaw 0), metres. */
  readonly leftShoulder: readonly [number, number, number];
  readonly rightShoulder: readonly [number, number, number];
  readonly eye: readonly [number, number, number];
  /** Centre of the head collision box. */
  readonly head: readonly [number, number, number];
  /** Middle of the hips (for drawing the body). */
  readonly hips: readonly [number, number, number];
}

export interface BodyParams {
  readonly shapes: Readonly<Record<HumanPosture, PostureShape>>;
  /** Seconds for each move between postures. */
  readonly sitUpSeconds: number;
  readonly standUpSeconds: number;
  readonly crouchSeconds: number;
  /**
   * Where the body goes when it stands up from the bed edge, from the seat point (metres). The
   * agent position moves by this much when the move ends; walking starts from there.
   */
  readonly standUpShift: readonly [number, number, number];
  /** m/s (MVP-HAND-09: up to 1.2 m/s standing). */
  readonly walkSpeed: number;
  readonly crouchWalkSpeed: number;
  /** rad/s */
  readonly turnRate: number;
  /** Body collision: spheres of this radius at these heights above the agent position. */
  readonly bodyRadius: number;
  readonly bodySphereHeights: readonly number[];
  /** Half size of the head box (a hard surface the fly can land on and a hand can slap). */
  readonly headHalfExtents: readonly [number, number, number];
}

/**
 * Starting values, set for the bedroom: the agent position is the seat point on the right bed
 * edge (0.75, 0.5, -1.3). Lying is on the back, head on the pillow toward -Z, so the person's
 * left is +X. Standing offsets are relative to the standing spot after standUpShift.
 * Sizes are those of the Blender character drawn at 1.15 times (@hvf/render human-rig.ts): a huge
 * head on a long torso with very short legs, so sitting on the bed is higher than standing.
 */
export const DEFAULT_BODY_PARAMS: BodyParams = {
  shapes: {
    lying: {
      leftShoulder: [-0.167, 0.24, 0.19],
      rightShoulder: [-0.633, 0.24, 0.19],
      eye: [-0.4, 0.52, -0.22],
      head: [-0.4, 0.36, -0.2],
      hips: [-0.4, 0.2, 0.85],
    },
    sitting: {
      leftShoulder: [-0.233, 0.8, 0],
      rightShoulder: [0.233, 0.8, 0],
      eye: [0, 1.21, -0.02],
      head: [0, 1.19, 0],
      hips: [0, 0.14, 0],
    },
    standing: {
      leftShoulder: [-0.233, 0.69, 0],
      rightShoulder: [0.233, 0.69, 0],
      eye: [0, 1.1, -0.02],
      head: [0, 1.08, 0],
      hips: [0, 0.03, 0],
    },
    crouching: {
      leftShoulder: [-0.233, 0.42, -0.14],
      rightShoulder: [0.233, 0.42, -0.14],
      eye: [0, 0.8, -0.14],
      head: [0, 0.78, -0.12],
      hips: [0, -0.2, 0.08],
    },
  },
  sitUpSeconds: 1.2,
  standUpSeconds: 1,
  crouchSeconds: 0.3,
  standUpShift: [0.4, 0, 0],
  walkSpeed: 1.2,
  crouchWalkSpeed: 0.6,
  turnRate: 6,
  bodyRadius: 0.2,
  bodySphereHeights: [0, 0.75],
  headHalfExtents: [0.26, 0.29, 0.27],
};

export interface HumanBody {
  readonly human: AgentId;
  /** Posture the body is in, or moving to. */
  posture: HumanPosture;
  /** Posture the current move started from (equal to posture when still). */
  from: HumanPosture;
  /** Substeps left in the current move, and its total. */
  transition: number;
  transitionTotal: number;
  /** Facing, radians (0 = -Z, positive toward +X). Fixed at 0 while lying or sitting. */
  yaw: number;
  /** The stand key was held last substep (a move starts on a new press). */
  standHeld: boolean;
  /** Initial bed anchor for the forfeit shot. */
  readonly bed: readonly [number, number, number];
  roll: number;
  covered: boolean;
}

export interface BodyPose {
  readonly from: HumanPosture;
  readonly to: HumanPosture;
  /** 0 at the start of a move, 1 when still. */
  readonly progress: number;
  readonly yaw: number;
  readonly roll?: number;
}

export function bodyPose(b: HumanBody): BodyPose {
  return {
    from: b.from,
    to: b.posture,
    progress: b.transition > 0 ? 1 - b.transition / b.transitionTotal : 1,
    yaw: b.yaw,
    roll: b.roll,
  };
}

/** Shift applied to the agent position at the end of a move between two postures. */
export function postureShift(
  params: BodyParams,
  from: HumanPosture,
  to: HumanPosture,
): readonly [number, number, number] {
  return from === 'sitting' && to === 'standing' ? params.standUpShift : [0, 0, 0];
}

/** Rotates a body-frame offset (x right, y up, z back) by yaw into the world frame. */
export function rotateYaw(o: readonly [number, number, number], yaw: number): V3 {
  if (yaw === 0) return v3(o[0], o[1], o[2]);
  const c = dcos(yaw);
  const s = dsin(yaw);
  return v3(o[0] * c - o[2] * s, o[1], o[0] * s + o[2] * c);
}

function lerp(a: V3, b: V3, t: number): V3 {
  // a * (1 - t) + b * t is exact at both ends.
  const u = 1 - t;
  return v3(a.x * u + b.x * t, a.y * u + b.y * t, a.z * u + b.z * t);
}

export type BodyPoint = keyof PostureShape;

/**
 * World offset of a body point (shoulder, eye, head) from the agent position for a body pose.
 * The main thread uses the same function for the camera, so the view matches the sim.
 */
export function bodyPointOffset(params: BodyParams, pose: BodyPose, point: BodyPoint): V3 {
  if (pose.to === 'lying' && pose.roll) {
    const [x, y, z] = params.shapes.lying[point];
    const pivot = params.shapes.lying.hips;
    const dx = x - pivot[0];
    const dy = y - pivot[1];
    const c = dcos(pose.roll);
    const s = dsin(pose.roll);
    // Roll about the spine and raise the near shoulder clear of the mattress.
    return v3(pivot[0] + dx * c - dy * s + 0.08 * s, pivot[1] + dx * s + dy * c + 0.17 * s, z);
  }
  const a = rotateYaw(params.shapes[pose.from][point], pose.yaw);
  const target = rotateYaw(params.shapes[pose.to][point], pose.yaw);
  const shift = postureShift(params, pose.from, pose.to);
  const b = vAdd(target, v3(shift[0], shift[1], shift[2]));
  if (pose.progress >= 1) return pose.from === pose.to ? target : b;
  return lerp(a, b, pose.progress);
}

/** Head boxes are hard, landable surfaces that move with the body (MVP-HAND-07, FLY-03). */
export interface HeadBox extends StaticBox {
  readonly min: [number, number, number];
  readonly max: [number, number, number];
}

export function headBoxId(human: AgentId): string {
  return `face:${human}`;
}

/** Creates one head box per human; add them to the collision boxes every system uses. */
export function createHeadBoxes(world: WorldState): HeadBox[] {
  return world.agents
    .filter((a) => a.role === 'human')
    .map((a) => ({
      id: headBoxId(a.id),
      min: [0, -10, 0],
      max: [0.01, -9.99, 0.01],
      hardness: 'hard' as const,
      landable: true,
    }));
}

function rotateTowardsAngle(from: number, to: number, maxStep: number): number {
  const tau = 2 * Math.PI;
  let d = to - from;
  d -= tau * Math.floor((d + Math.PI) / tau);
  if (d > maxStep) d = maxStep;
  else if (d < -maxStep) d = -maxStep;
  let r = from + d;
  r -= tau * Math.floor((r + Math.PI) / tau);
  return r;
}

const isHead = (b: StaticBox): boolean => b.id.startsWith('face:');

/**
 * Steps one body for one substep: posture moves (Space sits up, then stands; C crouches while
 * held), turning and walking with collision against the room (never through walls, the bed or
 * furniture). Raises HumanPosture when a move ends.
 */
export function stepBody(
  world: WorldState,
  b: HumanBody,
  boxes: readonly StaticBox[],
  params: BodyParams,
  ctx: StepContext,
): void {
  const agent = world.agents[b.human];
  if (!agent) return;
  const cmd = decodeCommand(agent.command);
  const human = cmd.kind === CommandKind.Human ? cmd : null;
  const flags = human ? human.flags : 0;
  if (b.covered) return;
  if (
    (flags & HumanFlag.Cover) !== 0 &&
    world.events.peek().some((e) => e.type === 'MatchEnded' && e.reason === 'forfeit')
  ) {
    // The clock and score are already final. Cut back to the bed for the closing pose.
    agent.position.set(b.bed);
    b.posture = b.from = 'lying';
    b.yaw = b.roll = b.transition = 0;
    b.standHeld = false;
    b.covered = true;
    world.events.push({ type: 'HumanPosture', tick: ctx.tick, human: b.human, posture: 'lying' });
    return;
  }
  const stand = (flags & HumanFlag.Stand) !== 0;
  const crouch = (flags & HumanFlag.Crouch) !== 0;
  const pressed = stand && !b.standHeld;
  b.standHeld = stand;
  const substeps = (s: number): number => Math.max(1, Math.ceil(s / ctx.dt - 1e-9));
  const start = (to: HumanPosture, seconds: number): void => {
    b.from = b.posture;
    b.posture = to;
    b.transitionTotal = substeps(seconds);
    b.transition = b.transitionTotal;
  };

  if (b.transition > 0) {
    b.transition--;
    if (b.transition === 0) {
      const shift = postureShift(params, b.from, b.posture);
      agent.position[0] = (agent.position[0] as number) + shift[0];
      agent.position[1] = (agent.position[1] as number) + shift[1];
      agent.position[2] = (agent.position[2] as number) + shift[2];
      b.from = b.posture;
      world.events.push({
        type: 'HumanPosture',
        tick: ctx.tick,
        human: b.human,
        posture: b.posture,
      });
    }
    return;
  }

  if (b.posture === 'lying') {
    const turn = (flags & HumanFlag.TurnOver) !== 0;
    b.roll = Math.max(0, Math.min(0.85, b.roll + (turn ? ctx.dt : -ctx.dt)));
    if (pressed) {
      b.roll = 0;
      start('sitting', params.sitUpSeconds);
    }
    return;
  }
  if (b.posture === 'sitting') {
    if (pressed) start('standing', params.standUpSeconds);
    return;
  }
  if (b.posture === 'standing' && crouch) {
    start('crouching', params.crouchSeconds);
    return;
  }
  if (b.posture === 'crouching' && !crouch) {
    start('standing', params.crouchSeconds);
    return;
  }

  // Standing or crouching: turn toward the view and walk.
  if (!human) return;
  b.yaw = rotateTowardsAngle(b.yaw, human.yaw ?? b.yaw, params.turnRate * ctx.dt);
  const mx = human.move?.[0] ?? 0;
  const mz = human.move?.[1] ?? 0;
  const len = Math.sqrt(mx * mx + mz * mz);
  if (len < 1e-3) return;
  const k =
    (len > 1 ? 1 / len : 1) *
    (b.posture === 'crouching' ? params.crouchWalkSpeed : params.walkSpeed);
  // Body frame: x right, z forward. World: forward = (sin yaw, 0, -cos yaw), right = (cos yaw, 0, sin yaw).
  const c = dcos(b.yaw);
  const s = dsin(b.yaw);
  const vel = v3((mx * c + mz * s) * k, 0, (mx * s - mz * c) * k);
  // Move one axis at a time so the body slides along walls.
  for (const axis of ['x', 'z'] as const) {
    const d = axis === 'x' ? v3(vel.x * ctx.dt, 0, 0) : v3(0, 0, vel.z * ctx.dt);
    if (d.x === 0 && d.z === 0) continue;
    let t = 1;
    for (const h of params.bodySphereHeights) {
      const p = v3(
        agent.position[0] as number,
        (agent.position[1] as number) + h,
        agent.position[2] as number,
      );
      const hit = sweepSphere(boxes, p, d, params.bodyRadius, (box) => !isHead(box));
      if (hit && hit.t < t) t = hit.t;
    }
    const step = vScale(d, Math.max(0, t - 1e-3));
    agent.position[0] = (agent.position[0] as number) + step.x;
    agent.position[2] = (agent.position[2] as number) + step.z;
  }
}

/** Moves the head box of a body to where its head is now. */
export function placeHead(
  world: WorldState,
  b: HumanBody,
  head: HeadBox,
  params: BodyParams,
): void {
  const agent = world.agents[b.human];
  if (!agent) return;
  const o = bodyPointOffset(params, bodyPose(b), 'head');
  const e = params.headHalfExtents;
  const cx = (agent.position[0] as number) + o.x;
  const cy = (agent.position[1] as number) + o.y;
  const cz = (agent.position[2] as number) + o.z;
  head.min[0] = cx - e[0];
  head.min[1] = cy - e[1];
  head.min[2] = cz - e[2];
  head.max[0] = cx + e[0];
  head.max[1] = cy + e[1];
  head.max[2] = cz + e[2];
}
