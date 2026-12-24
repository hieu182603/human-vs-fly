import {
  CommandKind,
  dcos,
  decodeCommand,
  dsin,
  v3,
  vAdd,
  vScale,
  type AgentId,
  type SimSystem,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import { createFlyAiSystem, type FlyAiSystem } from '@hvf/ai-fly';
import {
  createEmotionSystem,
  createHumanAiSystem,
  type EmotionSystem,
  type HumanAiSystem,
} from '@hvf/ai-human';
import type { FlightSystem, FoodPoint } from '@hvf/flight';
import { bodyPointOffset, bodyPose, headBoxId, rotateYaw, type HandsSystem } from '@hvf/hands';
import type { MapDefinition } from '@hvf/maps';
import {
  buildKnowledge,
  createPerceptionSystem,
  type FlyView,
  type HumanView,
  type LightsView,
  type PerceptionSources,
  type PerceptionSystem,
} from '@hvf/perception';
import type { PropsSystem } from '@hvf/props';
import {
  DEFAULT_DIFFICULTY,
  HUMAN_REACTION_FLOOR_MS,
  difficultyParams,
  type Difficulty,
} from './difficulty.ts';
import { RAGE_COST } from './rage.ts';
import type { MatchSystem } from './match.ts';
import type { RoomSystem } from './room.ts';
import { createSpillSystem, type SpillSystem } from './spill.ts';

/** Which agents the AI may drive; the AI only ever writes their Command. */
export interface AiOptions {
  readonly difficulty?: Difficulty;
  /**
   * Bot matches only: this side stands in for the player, so it keeps the Normal skill and only its
   * opponent follows the difficulty (MVP-MATCH-04). Left out: both sides follow it.
   */
  readonly player?: 'human' | 'fly';
}

export interface AiParts {
  readonly systems: readonly SimSystem[];
  readonly perception: PerceptionSystem;
  readonly emotion: EmotionSystem;
  readonly humanAi: HumanAiSystem;
  readonly flyAi: FlyAiSystem;
  readonly spill: SpillSystem;
}

export interface AiInputs {
  readonly map: MapDefinition;
  readonly world: WorldState;
  readonly boxes: StaticBox[];
  readonly hands: HandsSystem;
  readonly flight: FlightSystem;
  readonly propsSystem: PropsSystem;
  readonly room: RoomSystem;
  /** The live food list the flight system eats from; the spill edits it. */
  readonly food: FoodPoint[];
  readonly match?: MatchSystem | undefined;
  readonly options?: AiOptions;
}

const FACE_UP = v3(0, 1, 0);

/**
 * Wires perception, emotion and the two AI systems into a match (MVP-AIH-*, MVP-AIF-*, MVP-MAP-05).
 * The sim describes bodies as plain views; the AI packages only ever see the PerceptionSnapshot
 * built from them. The glass spill is wired here too because it feeds the live food list the
 * fly AI and the flight system share.
 */
export function createAi(inp: AiInputs): AiParts {
  const { map, world, boxes, hands, flight, propsSystem, room, food } = inp;
  const difficulty = inp.options?.difficulty ?? DEFAULT_DIFFICULTY;
  const dp = difficultyParams(difficulty);
  const skill = (role: 'human' | 'fly'): Difficulty =>
    inp.options?.player === role ? DEFAULT_DIFFICULTY : difficulty;
  const humanSkill = difficultyParams(skill('human'));
  const flySkill = difficultyParams(skill('fly'));

  const spill = createSpillSystem(map, propsSystem, boxes, food);
  const knowledge = buildKnowledge(map, {
    obstacles: () => boxes,
    food: () =>
      food.map((f) => ({ id: f.id, position: v3(f.position[0], f.position[1], f.position[2]) })),
  });

  const eyes: { open: (id: AgentId) => boolean } = { open: () => true };

  const humanView = (id: AgentId): HumanView | undefined => {
    const a = world.agents[id];
    const body = hands.body(id);
    if (!a || !body) return undefined;
    const at = v3(a.position[0] as number, a.position[1] as number, a.position[2] as number);
    const pose = bodyPose(body);
    const off = (p: 'eye' | 'head' | 'leftShoulder' | 'rightShoulder'): V3 =>
      vAdd(at, bodyPointOffset(hands.bodyParams, pose, p));
    const head = off('head');
    const right = rotateYaw([1, 0, 0], body.yaw);
    const lying = body.posture === 'lying';
    const forward = rotateYaw([0, 0, -1], body.yaw);
    const eyesOpen = eyes.open(id);
    const cmd = decodeCommand(a.command);
    const moving =
      body.transition > 0 ||
      (cmd.kind === CommandKind.Human &&
        cmd.move !== undefined &&
        (cmd.move[0] !== 0 || cmd.move[1] !== 0));
    const ear = hands.bodyParams.headHalfExtents[0] + 0.01;
    return {
      agent: id,
      position: at,
      posture: body.posture,
      moving,
      yaw: body.yaw,
      eye: off('eye'),
      gaze:
        cmd.kind === CommandKind.Human && cmd.pitch !== undefined
          ? rotateYaw(
              [0, dsin(cmd.pitch), -dcos(cmd.pitch)],
              // A player turns the camera; the AI has no camera, so its eyes turn with the body.
              a.controller === 'ai' ? body.yaw : (cmd.yaw ?? 0),
            )
          : lying
            ? FACE_UP
            : forward,
      eyesOpen,
      head,
      ears: [vAdd(head, vScale(right, -ear)), vAdd(head, vScale(right, ear))],
      right,
      faceTop: vAdd(head, v3(0, hands.bodyParams.headHalfExtents[1], 0)),
      leftShoulder: off('leftShoulder'),
      rightShoulder: off('rightShoulder'),
      hands: (['left', 'right'] as const).flatMap((side) => {
        const h = hands.get(id, side);
        return h
          ? [
              {
                side,
                palm: h.palm,
                vel: h.vel,
                phase: h.phase,
                holding: h.holding >= 0,
                pain: h.painTimer > 0,
              },
            ]
          : [];
      }),
      rage: inp.match?.state.rage.phase === 'active',
      faceBox: headBoxId(id),
    };
  };

  const flyView = (id: AgentId): FlyView | undefined => {
    const s = flight.get(id);
    if (!s) return undefined;
    const a = world.agents[id];
    if (!a) return undefined;
    return {
      agent: id,
      position: v3(a.position[0] as number, a.position[1] as number, a.position[2] as number),
      velocity: s.vel,
      forward: s.forward,
      up: s.up,
      normal: s.normal,
      mode: s.mode,
      surfaceId: s.surfaceId,
      loudness: s.loudness,
      stamina: s.stamina,
      exhausted: s.exhausted,
      buzzReady: s.buzzTimer <= 0 && s.buzzCooldown <= 0,
      skillReady: s.cooldownTicks === 0,
      camouflaged: s.species === 'sandfly' && s.skillTicks > 0,
      clones: s.clones,
      cloneVelocities: s.cloneVelocities,
      eatReady: s.eatCooldown <= 0,
      eats: s.eats,
    };
  };

  const sources: PerceptionSources = {
    humans: () =>
      world.agents.flatMap((a) => {
        if (a.role !== 'human') return [];
        const v = humanView(a.id);
        return v ? [v] : [];
      }),
    flies: () =>
      world.agents.flatMap((a) => {
        if (a.role !== 'fly') return [];
        const v = flyView(a.id);
        return v ? [v] : [];
      }),
    lights: (): LightsView => {
      const lamp = map.props.find((p) => p.light === 'nightlight');
      return {
        ceiling: room.lights.ceiling,
        nightlight: room.lights.nightlight,
        nightlightBroken: lamp ? propsSystem.isBroken(lamp.id) : false,
      };
    },
  };

  const aiAgents = new Set<AgentId>(
    world.agents.filter((a) => a.controller === 'ai').map((a) => a.id),
  );
  const perception = createPerceptionSystem({ sources, knowledge, observers: aiAgents });
  const emotion = createEmotionSystem({ sources, knowledge, gain: dp.annoyanceGain });
  const humanAi = createHumanAiSystem({
    knowledge,
    perception,
    emotion,
    params: {
      reactionMs: humanSkill.humanReactionMs,
      reactionFloorMs: HUMAN_REACTION_FLOOR_MS[skill('human')],
      aimNoiseM: humanSkill.humanAimNoiseM,
      rageAimNoise: RAGE_COST.aimNoise,
    },
  });
  eyes.open = (id) => humanAi.eyesOpen(id);
  const flyAi = createFlyAiSystem({
    knowledge,
    perception,
    params: {
      reactionMs: flySkill.flyReactionMs,
      memorySeconds: flySkill.flyMemorySeconds,
      passChance: flySkill.flyPassChance,
      earOffset: flySkill.flyEarOffset,
      shelterSeconds: flySkill.flyShelterSeconds,
    },
  });
  return {
    systems: [perception, emotion, humanAi, flyAi, spill],
    perception,
    emotion,
    humanAi,
    flyAi,
    spill,
  };
}
