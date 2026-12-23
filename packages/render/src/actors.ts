import * as THREE from 'three/webgpu';
import {
  POSE_HAND_HEADER,
  SNAPSHOT_AGENT_STRIDE,
  SNAPSHOT_HEADER,
  poseCounts,
  poseHandOffset,
  readPoseFly,
  type PoseBody,
} from '@hvf/core';
import type { CameraMode } from './camera.ts';
import { createFlyView } from './fly-view.ts';
import { createHumanRig, type ActPose, type HumanBodyPoints, type HumanRig } from './human-rig.ts';
import type { ActorModels } from './models.ts';

/**
 * The characters in the room. Every hand bone follows its sim capsule, so what you see is what the
 * hit test uses.
 */
export interface ActorViews {
  /** Hide all characters and effects for the empty-room title shot. */
  setVisible(visible: boolean): void;
  /** Updates from an interpolated agent snapshot and pose buffer (see @hvf/sim writePose). */
  update(agents: Float32Array, pose: Float32Array): void;
  /** Hide the head in first person so the camera is not inside it. */
  setHeadVisible(visible: boolean): void;
  /** Redden and clench the face, independently of the hands. */
  setFlush(amount: number): void;
  /** A faint sphere around the fly so it can be found while testing. */
  setFlyHalo(visible: boolean): void;
  /** Set after positioning the camera. Only the local fly gets peripheral skill cues. */
  setFlyView(
    localFly: number | null,
    mode: CameraMode,
    camera: THREE.PerspectiveCamera,
    reduceMotion?: boolean,
  ): void;
  /** Plays a Blender performance on the human, or stops it. Call before setHumanBody. */
  setAct(act: ActPose | null): void;
  /** Poses a human around its body points from the sim. Call after update. */
  setHumanBody(id: number, points: HumanBodyPoints, body: PoseBody): void;
}

export function createActorViews(parent: THREE.Scene, models: ActorModels): ActorViews {
  const scene = new THREE.Group();
  scene.name = 'actors';
  parent.add(scene);
  const flush = new THREE.Color(0xe04624);
  const humans = new Map<number, HumanRig>();
  const flies = new Map<number, ReturnType<typeof createFlyView>>();
  let headVisible = true;
  let haloVisible = true;
  let tick = 0;

  function human(id: number): HumanRig {
    let h = humans.get(id);
    if (!h) {
      h = createHumanRig(models.human, flush);
      h.setHeadVisible(headVisible);
      scene.add(h.object);
      humans.set(id, h);
    }
    return h;
  }

  function fly(id: number): ReturnType<typeof createFlyView> {
    let f = flies.get(id);
    if (!f) {
      f = createFlyView(scene, models.flies);
      f.setHalo(haloVisible);
      flies.set(id, f);
    }
    return f;
  }

  return {
    setVisible(visible) {
      scene.visible = visible;
    },
    update(agents, pose) {
      tick = agents[0] ?? 0;
      const count = agents[1] ?? 0;
      for (let i = 0; i < count; i++) {
        const o = SNAPSHOT_HEADER + i * SNAPSHOT_AGENT_STRIDE;
        const id = agents[o] ?? 0;
        const role = agents[o + 1] ?? 0;
        if (role === 0) {
          human(id);
          continue;
        }
        const { group } = fly(id);
        group.position.set(agents[o + 2] ?? 0, agents[o + 3] ?? 0, agents[o + 4] ?? 0);
        group.quaternion.set(
          agents[o + 5] ?? 0,
          agents[o + 6] ?? 0,
          agents[o + 7] ?? 0,
          agents[o + 8] ?? 1,
        );
      }
      const counts = poseCounts(pose);
      for (let i = 0; i < counts.flies; i++) {
        const pf = readPoseFly(pose, i);
        flies.get(pf.agent)?.update(pf, agents[0] ?? 0);
      }
      for (let i = 0; i < counts.hands; i++) {
        const o = poseHandOffset(i);
        humans
          .get(pose[o] ?? 0)
          ?.setHand(pose[o + 1] === 0 ? 'L' : 'R', pose, o + POSE_HAND_HEADER);
      }
    },
    setHeadVisible(visible) {
      headVisible = visible;
      for (const h of humans.values()) h.setHeadVisible(visible);
    },
    setFlush(amount) {
      for (const h of humans.values()) h.setFlush(amount);
    },
    setHumanBody(id, points, body) {
      humans.get(id)?.setBody(points, body, tick);
    },
    setAct(act) {
      for (const h of humans.values()) h.setAct(act);
    },
    setFlyHalo(visible) {
      haloVisible = visible;
      for (const f of flies.values()) f.setHalo(visible);
    },
    setFlyView(localFly, mode, camera, reduceMotion = false) {
      for (const [id, f] of flies) f.setView(id === localFly ? mode : null, camera, reduceMotion);
    },
  };
}
