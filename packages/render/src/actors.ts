import * as THREE from 'three/webgpu';
import {
  POSE_HAND_CAPSULES,
  POSE_HAND_HEADER,
  SNAPSHOT_AGENT_STRIDE,
  SNAPSHOT_HEADER,
  poseCounts,
  poseHandOffset,
  readPoseBody,
  readPoseFly,
} from '@hvf/core';

/**
 * Phase 0 placeholder actors built from plain blocks and capsules (the owner's rule: the fly, the
 * human and the effects are modelled in Blender later). Hands are drawn straight from the sim's
 * capsules, so what you see is exactly what the hit test uses.
 */
export interface ActorViews {
  /** Updates from an interpolated agent snapshot and pose buffer (see @hvf/sim writePose). */
  update(agents: Float32Array, pose: Float32Array): void;
  /** Hide the head in first person so the camera is not inside it. */
  setHeadVisible(visible: boolean): void;
  /** A faint sphere around the fly so it can be found while testing. */
  setFlyHalo(visible: boolean): void;
  /** Places the head of a human block at its eye point (posture from the sim). */
  setHumanHead(id: number, eye: readonly [number, number, number]): void;
}

const CAPSULES = POSE_HAND_CAPSULES;

export function createActorViews(scene: THREE.Scene): ActorViews {
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a27e, roughness: 0.7 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0x4a6a8a, roughness: 0.9 });
  const flyMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.5 });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xc8d4e0,
    transparent: true,
    opacity: 0.45,
  });
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffd24a,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  const deadMat = new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 0.6 });

  const humans = new Map<
    number,
    { group: THREE.Group; head: THREE.Mesh; torso: THREE.Mesh; blend: number }
  >();
  const flies = new Map<number, { group: THREE.Group; body: THREE.Mesh; halo: THREE.Mesh }>();
  const hands: THREE.Mesh[][] = [];
  let headVisible = true;
  let haloVisible = true;

  function human(id: number): {
    group: THREE.Group;
    head: THREE.Mesh;
    torso: THREE.Mesh;
    blend: number;
  } {
    let h = humans.get(id);
    if (!h) {
      const group = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.55, 0.22), shirt);
      torso.position.set(0, 0.3, 0.05);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), skin);
      head.position.set(0, 0.74, 0.05);
      group.add(torso, head);
      scene.add(group);
      h = { group, head, torso, blend: 1 };
      humans.set(id, h);
    }
    return h;
  }

  function fly(id: number): { group: THREE.Group; body: THREE.Mesh; halo: THREE.Mesh } {
    let f = flies.get(id);
    if (!f) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.0038, 0.008), flyMat);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.0032, 0.0025), flyMat);
      head.position.set(0, 0.0003, -0.005);
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0003, 0.0035), wingMat);
      wingL.position.set(-0.0045, 0.0021, 0.0012);
      const wingR = wingL.clone();
      wingR.position.x = 0.0045;
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), haloMat);
      halo.visible = haloVisible;
      group.add(body, head, wingL, wingR, halo);
      scene.add(group);
      f = { group, body, halo };
      flies.set(id, f);
    }
    return f;
  }

  const up = new THREE.Vector3(0, 1, 0);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const dir = new THREE.Vector3();

  function updateHands(pose: Float32Array): void {
    const count = poseCounts(pose).hands;
    for (let h = 0; h < count; h++) {
      const o = poseHandOffset(h) + POSE_HAND_HEADER;
      let meshes = hands[h];
      if (!meshes) {
        meshes = [];
        for (let c = 0; c < CAPSULES; c++) {
          const p = o + c * 6;
          a.set(pose[p] ?? 0, pose[p + 1] ?? 0, pose[p + 2] ?? 0);
          b.set(pose[p + 3] ?? 0, pose[p + 4] ?? 0, pose[p + 5] ?? 0);
          const radius = c < 4 ? 0.012 : c < 7 ? 0.011 : 0.009;
          const mesh = new THREE.Mesh(
            new THREE.CapsuleGeometry(radius, Math.max(1e-4, a.distanceTo(b)), 4, 12),
            skin,
          );
          scene.add(mesh);
          meshes.push(mesh);
        }
        hands[h] = meshes;
      }
      for (let c = 0; c < CAPSULES; c++) {
        const p = o + c * 6;
        const mesh = meshes[c];
        if (!mesh) continue;
        a.set(pose[p] ?? 0, pose[p + 1] ?? 0, pose[p + 2] ?? 0);
        b.set(pose[p + 3] ?? 0, pose[p + 4] ?? 0, pose[p + 5] ?? 0);
        mesh.position.copy(a).add(b).multiplyScalar(0.5);
        dir.copy(b).sub(a);
        if (dir.lengthSq() > 1e-12) mesh.quaternion.setFromUnitVectors(up, dir.normalize());
      }
    }
  }

  return {
    update(agents, pose) {
      const count = agents[1] ?? 0;
      for (let i = 0; i < count; i++) {
        const o = SNAPSHOT_HEADER + i * SNAPSHOT_AGENT_STRIDE;
        const id = agents[o] ?? 0;
        const role = agents[o + 1] ?? 0;
        const target = role === 0 ? human(id).group : fly(id).group;
        target.position.set(agents[o + 2] ?? 0, agents[o + 3] ?? 0, agents[o + 4] ?? 0);
        if (role !== 0)
          target.quaternion.set(
            agents[o + 5] ?? 0,
            agents[o + 6] ?? 0,
            agents[o + 7] ?? 0,
            agents[o + 8] ?? 1,
          );
      }
      for (const h of humans.values()) h.head.visible = headVisible;
      const counts = poseCounts(pose);
      // Fly modes: index 4 = dead (FLY_MODES in @hvf/flight).
      for (let i = 0; i < counts.flies; i++) {
        const pf = readPoseFly(pose, i);
        const f = flies.get(pf.agent);
        if (f) f.body.material = pf.mode === 4 ? deadMat : flyMat;
      }
      // Placeholder body: the torso lies along the bed (blend 0) or stands up (blend 1).
      for (let i = 0; i < counts.bodies; i++) {
        const b = readPoseBody(pose, i);
        const h = humans.get(b.human);
        if (!h) continue;
        h.blend = b.blend;
        h.torso.rotation.x = (1 - b.blend) * (-Math.PI / 2);
        h.torso.position.set(-0.4 * (1 - b.blend), 0.17 + 0.13 * b.blend, -0.05 + 0.1 * b.blend);
      }
      updateHands(pose);
    },
    setHeadVisible(visible) {
      headVisible = visible;
    },
    setHumanHead(id, eye) {
      const h = humans.get(id);
      if (!h) return;
      h.head.position.set(
        eye[0] - h.group.position.x,
        eye[1] - h.group.position.y - 0.02,
        eye[2] - h.group.position.z + 0.03,
      );
    },
    setFlyHalo(visible) {
      haloVisible = visible;
      for (const f of flies.values()) f.halo.visible = visible;
    },
  };
}
