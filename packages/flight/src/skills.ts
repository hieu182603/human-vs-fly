import {
  CLONE_COUNT,
  CommandKind,
  FLY_SKILLS,
  SIM_HZ,
  TICK_SECONDS,
  dcos,
  decodeCommand,
  dsin,
  sweepSphere,
  v3,
  vAdd,
  vClampLen,
  vCross,
  vDot,
  vFromArray,
  vLen,
  vMad,
  vNorm,
  vScale,
  type FlyCommand,
  type FlySpecies,
  type StateHasher,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import type { FlyState } from './index.ts';

const UP = v3(0, 1, 0);
const DASH_SPEED = 5.5;

export interface SkillState {
  readonly species: FlySpecies;
  lastSkillSeq: number;
  skillTicks: number;
  cooldownTicks: number;
  armorBreakTicks: number;
  skillOrigin: V3;
  /** No world agents or collision targets are allocated for illusions. */
  readonly clones: V3[];
  readonly cloneVelocities: V3[];
}

export function createSkillState(species: FlySpecies): SkillState {
  return {
    species,
    lastSkillSeq: 0,
    skillTicks: 0,
    cooldownTicks: 0,
    armorBreakTicks: 0,
    skillOrigin: v3(0, 0, 0),
    clones: [],
    cloneVelocities: [],
  };
}

export function hashSkill(s: SkillState, h: StateHasher): void {
  h.u32(s.lastSkillSeq).u32(s.skillTicks).u32(s.cooldownTicks).u32(s.armorBreakTicks);
  h.f64(s.skillOrigin.x).f64(s.skillOrigin.y).f64(s.skillOrigin.z);
  h.u32(s.clones.length);
  for (const p of s.clones) h.f64(p.x).f64(p.y).f64(p.z);
  for (const v of s.cloneVelocities) h.f64(v.x).f64(v.y).f64(v.z);
}

export function cancelSkill(s: SkillState): void {
  s.skillTicks = 0;
  s.clones.length = 0;
  s.cloneVelocities.length = 0;
}

function dash(world: WorldState, s: FlyState, cmd: FlyCommand): void {
  const right = vNorm(vCross(s.forward, UP), v3(1, 0, 0));
  const [x, y, z] = cmd.thrust;
  const input = vMad(vMad(vScale(right, x), UP, y), s.forward, z);
  const look = vNorm(vFromArray(cmd.look), s.forward);
  let direction = vLen(input) > 0.05 ? vNorm(input) : vLen(s.vel) > 0.05 ? vNorm(s.vel) : look;
  if (s.mode !== 'flying') {
    // Leave a wall, ceiling or the palm without dashing into the supporting surface.
    direction = vNorm(
      vMad(direction, s.normal, Math.max(0, 0.32 - vDot(direction, s.normal))),
      s.normal,
    );
    s.mode = 'flying';
    s.surfaceId = '';
    s.timer = 0;
    world.events.push({ type: 'FlyTookOff', tick: world.tick, fly: s.agent });
  }
  s.vel = vScale(direction, DASH_SPEED);
}

function split(s: FlyState): void {
  const up = s.mode === 'flying' ? UP : s.normal;
  const right = vNorm(vCross(s.forward, up), v3(1, 0, 0));
  const forward = s.mode === 'flying' ? s.forward : vCross(up, right);
  // Fan out in front of the chase camera before the three paths start weaving apart.
  for (let i = 0; i < CLONE_COUNT; i++) {
    const angle = (i - 1) * 0.64;
    const heading = vAdd(vScale(right, dsin(angle)), vScale(forward, dcos(angle)));
    const lift = s.mode === 'flying' ? (i === 1 ? 0.32 : -0.16) : 0.32 + i * 0.13;
    s.clones.push(s.skillOrigin);
    s.cloneVelocities.push(vScale(vNorm(vMad(heading, up, lift)), 1.25));
  }
}

/** Move decoys once per tick along separate weaving paths, reflecting off room geometry. */
function moveClones(s: SkillState, boxes: readonly StaticBox[], radius: number): void {
  for (let i = 0; i < s.clones.length; i++) {
    const p = s.clones[i] as V3;
    const v = s.cloneVelocities[i] as V3;
    const phase = s.skillTicks * TICK_SECONDS * 4 + i * 2;
    const turn = vMad(vCross(v, UP), UP, 0.55 * dcos(phase));
    const next = vScale(vNorm(vMad(v, turn, 2 * TICK_SECONDS * dsin(phase))), 1.25);
    const delta = vScale(next, TICK_SECONDS);
    const hit = sweepSphere(boxes, p, delta, radius);
    s.clones[i] = hit ? vMad(vMad(p, delta, hit.t), hit.normal, 1e-6) : vAdd(p, delta);
    s.cloneVelocities[i] = hit ? vMad(next, hit.normal, -2 * vDot(next, hit.normal)) : next;
  }
}

/** Called only on substep zero, so all durations and the HUD share the 120 Hz clock. */
export function tickSkill(
  world: WorldState,
  s: FlyState,
  boxes: readonly StaticBox[],
  radius: number,
  cruiseSpeed: number,
): void {
  if (s.cooldownTicks > 0) s.cooldownTicks--;
  if (s.armorBreakTicks > 0) s.armorBreakTicks--;
  if (s.skillTicks > 0 && --s.skillTicks === 0) {
    if (s.species === 'housefly') s.vel = vClampLen(s.vel, cruiseSpeed);
    cancelSkill(s);
  }
  const agent = world.agents[s.agent];
  const cmd = agent && decodeCommand(agent.command);
  if (cmd?.kind === CommandKind.Fly && (cmd.skillSeq ?? 0) !== s.lastSkillSeq) {
    // Consume rejected presses as well. A held command cannot fire on recovery.
    s.lastSkillSeq = cmd.skillSeq ?? 0;
    if (
      s.cooldownTicks === 0 &&
      (s.mode === 'flying' || s.mode === 'landed' || s.mode === 'takeoff')
    ) {
      const skill = FLY_SKILLS[s.species];
      s.skillTicks = Math.round(skill.durationSeconds * SIM_HZ);
      s.cooldownTicks = skill.cooldownSeconds * SIM_HZ;
      s.skillOrigin = s.prev;
      if (s.species === 'housefly') dash(world, s, cmd);
      if (s.species === 'fruitfly') split(s);
      world.events.push({
        type: 'FlySkillUsed',
        tick: world.tick,
        fly: s.agent,
        species: s.species,
      });
    }
  }
  if (s.clones.length) moveClones(s, boxes, radius);
}
