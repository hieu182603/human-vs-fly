import * as THREE from 'three/webgpu';
import {
  ARMOR_BREAK_SECONDS,
  CLONE_COUNT,
  FLY_SKILLS,
  SIM_HZ,
  type FlySpecies,
  type PoseFly,
} from '@hvf/core';
import type { CameraMode } from './camera.ts';
import { createFlyRig, type FlyPosture, type FlyRig } from './fly-rig.ts';
import type { FlyModels } from './models.ts';

const LIGHT: Record<FlySpecies, number> = {
  housefly: 0x87edff,
  bluebottle: 0x56ffd8,
  sandfly: 0xffda81,
  fruitfly: 0xff973c,
};
const HALO_OPACITY = 0.16;
const DEAD_TINT = 0xb04040;
const FORWARD = new THREE.Vector3(0, 0, -1);
const Z = new THREE.Vector3(0, 0, 1);

function glow(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    opacity,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Connect adjacent face centres to form a shell of hexagons with twelve pentagonal caps. */
function lattice(): THREE.LineSegments {
  const sphere = new THREE.IcosahedronGeometry(1, 1);
  const vertices = sphere.getAttribute('position');
  const edges = new Map<string, THREE.Vector3>();
  const lines: THREE.Vector3[] = [];
  for (let i = 0; i < vertices.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(vertices, i);
    const b = new THREE.Vector3().fromBufferAttribute(vertices, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(vertices, i + 2);
    const centre = a.clone().add(b).add(c).normalize();
    for (const midpoint of [a.clone().add(b), b.clone().add(c), c.clone().add(a)]) {
      const key = midpoint.toArray().join(',');
      const other = edges.get(key);
      if (other) lines.push(centre, other);
      else edges.set(key, centre);
    }
  }
  sphere.dispose();
  return new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(lines),
    new THREE.LineBasicMaterial({
      color: 0x94ffed,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
}

/** Tapered peripheral highlights, in camera-local units. Leave the centre clear for aiming. */
function edgeRays(): THREE.BufferGeometry {
  const positions: number[] = [];
  for (let i = 0; i < 48; i++) {
    const angle = (i * Math.PI) / 24;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    const edge = 1 / Math.max(Math.abs(x), Math.abs(y));
    const length = (0.64 + (i % 5) * 0.073) * edge;
    positions.push(x * length, y * length, 0);
    for (const w of [-0.02, 0.02])
      positions.push(x * edge * 1.15 - y * w, y * edge * 1.15 + x * w, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

/** Dashes of light behind a flying fly: where it was over the last third of a second. */
const TRAIL = { points: 14, step: 1 / 40, minSpeed: 0.35, width: 0.0026, length: 0.007 } as const;

/** One dashed trail in room space. A jump in time or place starts it afresh. */
function flightTrail(scene: THREE.Object3D, ball: THREE.BufferGeometry, material: THREE.Material) {
  const dashes = new THREE.InstancedMesh(ball, material, TRAIL.points);
  dashes.name = 'flight-trail';
  dashes.frustumCulled = false;
  dashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(dashes);
  const past: THREE.Vector3[] = [];
  const dash = new THREE.Object3D();
  const heading = new THREE.Vector3();
  let sampledAt = -Infinity;
  return {
    dashes,
    update(at: THREE.Vector3, seconds: number, flying: boolean): void {
      const newest = past[0];
      const jumped = newest !== undefined && newest.distanceTo(at) > 0.3;
      if (!flying || jumped || seconds < sampledAt || seconds - sampledAt > 0.25) past.length = 0;
      if (past.length === 0 || seconds - sampledAt >= TRAIL.step) {
        past.unshift(at.clone());
        past.length = Math.min(past.length, TRAIL.points + 1);
        sampledAt = seconds;
      }
      for (let i = 0; i < TRAIL.points; i++) {
        const from = past[i];
        const to = past[i + 1];
        const length = from && to ? from.distanceTo(to) : 0;
        // A slow fly leaves no trail; the first dash stays clear of the body.
        const shown = from && to && i > 0 && length > TRAIL.minSpeed * TRAIL.step;
        if (shown) {
          dash.position.addVectors(from, to).multiplyScalar(0.5);
          dash.quaternion.setFromUnitVectors(Z, heading.subVectors(to, from).normalize());
          const width = (TRAIL.width / 2) * (1 - i / TRAIL.points);
          dash.scale.set(width, width, Math.min(length * 0.3, TRAIL.length));
        } else dash.scale.setScalar(0);
        dash.updateMatrix();
        dashes.setMatrixAt(i, dash.matrix);
      }
      dashes.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Render exclusively from pose time so pauses, replay seeks and dropped frames agree. */
export function createFlyView(scene: THREE.Object3D, models: FlyModels) {
  const ball = new THREE.SphereGeometry(1, 14, 9);
  const halo = glow(0xffd24a, HALO_OPACITY);
  const shimmer = glow(LIGHT.sandfly);
  /** The body turns red once the fly is dead. */
  const deadBodies = new Map<FlySpecies, THREE.MeshStandardMaterial>();
  function deadBody(species: FlySpecies, body: THREE.MeshStandardMaterial): THREE.Material {
    let dead = deadBodies.get(species);
    if (!dead) {
      dead = body.clone();
      dead.color.setHex(DEAD_TINT);
      deadBodies.set(species, dead);
    }
    return dead;
  }
  function model(name: string) {
    const group = new THREE.Group();
    group.name = name;
    const marker = new THREE.Mesh(ball, halo.clone());
    marker.name = 'fly-halo';
    marker.scale.setScalar(0.012);
    group.add(marker);
    const rigs = new Map<FlySpecies, FlyRig>();
    let shown: FlyRig | undefined;
    /** Shows one species in the given pose; `material` replaces the model's own look. */
    function draw(
      species: FlySpecies,
      posture: FlyPosture,
      attitude: THREE.Quaternion,
      seconds: number,
      alive: boolean,
      material?: THREE.Material,
    ): void {
      let rig = rigs.get(species);
      if (!rig) {
        rig = createFlyRig(models[species]);
        rigs.set(species, rig);
        group.add(rig.object);
      }
      if (shown !== rig) {
        if (shown) shown.object.visible = false;
        rig.object.visible = true;
        shown = rig;
      }
      rig.body.material = material ?? (alive ? rig.skin : deadBody(species, rig.skin));
      rig.wings.material = material ?? rig.membrane;
      for (const ghost of rig.blur) ghost.material = material ?? rig.blurred;
      rig.object.quaternion.copy(attitude);
      rig.pose(posture, seconds);
    }
    return { group, marker, draw };
  }
  const fly = model('fly');
  // Only the local player's marker dims up close. Keep distant decoys easy to follow.
  const { group } = fly;
  const copies = Array.from({ length: CLONE_COUNT }, (_, i) => {
    const copy = model('fly-copy');
    copy.group.visible = false;
    return { ...copy, ghost: glow(LIGHT.housefly, 0.5 / (i + 1)) };
  });
  const armor = new THREE.Group();
  armor.name = 'chitin-armor';
  armor.visible = false;
  armor.add(new THREE.Mesh(ball, glow(LIGHT.bluebottle, 0.1)), lattice());
  group.add(armor);

  const flash = new THREE.Group();
  const wave = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), glow(LIGHT.housefly));
  wave.name = 'dash-wave';
  wave.material.side = THREE.DoubleSide;
  const trail = new THREE.Group();
  trail.name = 'dash-trail';
  const streak = new THREE.ConeGeometry(0.00095, 1, 6).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const ice = glow(LIGHT.housefly, 0.72);
  for (const x of [-0.005, 0.005]) {
    const ray = new THREE.Mesh(streak, ice);
    ray.position.x = x;
    trail.add(ray);
  }
  const burst = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), glow(0xffffff), 36);
  burst.name = 'skill-burst';
  burst.frustumCulled = false;
  burst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const rays = new THREE.Mesh(edgeRays(), glow(0xffffff));
  rays.name = 'skill-rays';
  rays.visible = false;
  rays.material.depthTest = false;
  rays.renderOrder = 10;
  flash.add(wave, trail, burst, rays);
  flash.visible = false;
  scene.add(group, flash, ...copies.map((c) => c.group));
  const wake = glow(0xffffff, 0.34);
  // The decoys leave the same trail as the fly, or the trail would give the real one away.
  const ownTrail = flightTrail(scene, ball, wake);
  const decoyTrails = copies.map((c) => ({
    leader: c.group,
    ...flightTrail(scene, ball, wake),
  }));

  const origin = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const shard = new THREE.Object3D();
  let haloVisible = true;
  let cloaked = false;
  let dashing = false;
  let pulse = 0;
  let active = false;
  let alive = false;

  /** Tilt of the drawn body on top of the sim's facing. */
  const attitude = new THREE.Quaternion();
  const tilt = new THREE.Euler();
  const facing = new THREE.Vector3();
  const lastFacing = new THREE.Vector3();
  const lastAt = new THREE.Vector3();
  let lastTick = -1;
  let walked = 0;
  let moving = 0;
  let still = 0;
  let limpFor = 0;

  /** Follows how the fly moves: banks into turns, steps with its crawl, rolls over when it falls. */
  function move(mode: number, tick: number): FlyPosture {
    const seconds = (tick - lastTick) / SIM_HZ;
    facing.copy(FORWARD).applyQuaternion(group.quaternion);
    const step = group.position.distanceTo(lastAt);
    if (lastTick < 0 || seconds < 0 || seconds > 0.25) {
      // A new match, a seek or a long stall: nothing to follow from.
      tilt.set(0, 0, 0);
      moving = still = limpFor = 0;
    } else if (seconds > 0) {
      const settle = 1 - Math.exp(-seconds * 10);
      const airborne = mode === 0 || mode === 2;
      const turning = Math.atan2(
        lastFacing.z * facing.x - lastFacing.x * facing.z,
        lastFacing.x * facing.x + lastFacing.z * facing.z,
      );
      const bank = airborne ? THREE.MathUtils.clamp((turning / seconds) * 0.14, -0.9, 0.9) : 0;
      const nose = airborne ? -Math.min(step / seconds, 2.5) * 0.12 : 0;
      limpFor = mode === 3 || mode === 4 ? limpFor + seconds : 0;
      if (mode === 4) tilt.z += (Math.PI - tilt.z) * settle;
      else if (mode === 3) tilt.z = Math.sin(limpFor * 22) * 0.6 * Math.exp(-limpFor);
      else tilt.z += (bank - tilt.z) * settle;
      tilt.x += (nose - tilt.x) * settle;
      const crawling = mode === 1 && step > 1e-6 && step / seconds < 0.1;
      if (crawling) walked += step;
      moving += ((crawling ? 1 : 0) - moving) * settle;
      still = crawling || mode !== 1 ? 0 : still + seconds;
    }
    if (seconds !== 0) {
      lastAt.copy(group.position);
      lastFacing.copy(facing);
      lastTick = tick;
    }
    attitude.setFromEuler(tilt);
    if (mode === 1) {
      // A resting fly cleans its front legs every few seconds.
      const beat = (still % 4) - 1.5;
      const rubbing = THREE.MathUtils.clamp(Math.min(beat, 1.6 - beat) * 5, 0, 1);
      return { kind: 'ground', walked, moving, rubbing };
    }
    // A caught fly (mode 5) beats its wings in the hand.
    return mode === 3 || mode === 4 ? { kind: 'limp' } : { kind: 'air' };
  }

  function scatter(t: number, species: FlySpecies): void {
    const broken = species === 'bluebottle';
    const sand = species === 'sandfly';
    const radius = (broken ? 0.013 : 0.003) + (sand ? 0.027 : 0.051) * (1 - (1 - t) ** 2);
    burst.position.copy(origin);
    burst.material.color.setHex(LIGHT[species]);
    burst.material.opacity = 0.92 * (1 - t * t);
    for (let i = 0; i < burst.count; i++) {
      const angle = i * 2.4 + (sand ? t * 2 : 0);
      const y = ((i + 0.5) * 2) / burst.count - 1;
      const radial = Math.sqrt(1 - y * y);
      shard.position
        .set(radial * Math.cos(angle), y, radial * Math.sin(angle))
        .multiplyScalar(radius * (0.64 + 0.09 * (i % 5)));
      shard.position.y += (sand ? 0.023 : -0.028) * t * t;
      shard.rotation.set(angle + t * 5, i + t * 3, angle);
      const size = (broken ? 0.0033 : 0.0015) * (1 - t * 0.7);
      shard.scale.set(size, size * (broken ? 1.6 : 1), size * 0.55);
      shard.updateMatrix();
      burst.setMatrixAt(i, shard.matrix);
    }
    burst.instanceMatrix.needsUpdate = true;
  }

  function refreshHalo(): void {
    fly.marker.visible = haloVisible && !cloaked && !armor.visible;
    for (const c of copies) c.marker.visible = haloVisible && !dashing;
  }

  return {
    group,
    setHalo(visible: boolean) {
      haloVisible = visible;
      refreshHalo();
    },
    update(pose: PoseFly, tick: number) {
      const { species, skillTicks, cooldownTicks, armorBreakTicks } = pose;
      const age = FLY_SKILLS[species].cooldownSeconds - cooldownTicks / SIM_HZ;
      alive = pose.mode !== 4;
      active = alive && skillTicks > 0;
      dashing = active && species === 'housefly';
      cloaked = active && species === 'sandfly';
      origin.set(...pose.skillOrigin);
      halo.color.setHex(LIGHT[species]);
      for (const { marker } of [fly, ...copies]) marker.material.color.copy(halo.color);
      shimmer.opacity = 0.085 + 0.035 * Math.sin(age * 11);
      const posture = move(pose.mode, tick);
      const seconds = tick / SIM_HZ;
      fly.draw(species, posture, attitude, seconds, alive, cloaked ? shimmer : undefined);
      armor.visible = active && species === 'bluebottle';
      if (armor.visible) {
        armor.scale.setScalar(0.014 * Math.min(1, 0.54 + age * 6, 0.54 + skillTicks * 0.04));
        armor.rotation.y = age * 0.9;
      }
      refreshHalo();

      flash.visible = alive;
      wave.visible = species === 'housefly' && age < 0.3;
      trail.visible = false;
      if (wave.visible) {
        axis.subVectors(group.position, origin);
        const len = axis.length();
        trail.visible = dashing && len >= 1e-6;
        if (len < 1e-6) axis.copy(FORWARD).applyQuaternion(group.quaternion);
        wave.position.copy(origin);
        wave.quaternion.setFromUnitVectors(Z, axis.normalize());
        wave.scale.setScalar(0.01 + age * 0.28);
        wave.material.opacity = 0.85 * (1 - age / 0.3);
        trail.position.copy(origin);
        trail.quaternion.copy(wave.quaternion);
        trail.scale.z = len;
      }
      for (const [i, c] of copies.entries()) {
        const clone = species === 'fruitfly' && active ? pose.clones[i] : undefined;
        c.group.visible = dashing || clone !== undefined;
        if (!c.group.visible) continue;
        c.draw(
          species,
          posture,
          attitude,
          seconds + i * 0.03,
          alive,
          dashing ? c.ghost : undefined,
        );
        if (clone) {
          c.group.position.set(...clone);
          axis.subVectors(c.group.position, origin);
          if (axis.lengthSq() > 1e-10)
            c.group.quaternion.setFromUnitVectors(FORWARD, axis.normalize());
          else c.group.quaternion.copy(group.quaternion);
        } else {
          c.group.position.lerpVectors(group.position, origin, (i + 1) / (CLONE_COUNT + 1));
          c.group.quaternion.copy(group.quaternion);
        }
      }
      wake.color.setHex(LIGHT[species]);
      const flying = pose.mode === 0 && !cloaked;
      ownTrail.update(group.position, seconds, flying);
      for (const t of decoyTrails)
        t.update(t.leader.position, seconds, flying && species === 'fruitfly' && t.leader.visible);
      const burstTime =
        species === 'bluebottle'
          ? 1 - armorBreakTicks / (SIM_HZ * ARMOR_BREAK_SECONDS)
          : age / (species === 'sandfly' ? 0.52 : 0.35);
      burst.visible = species !== 'housefly' && burstTime < 1;
      if (burst.visible) scatter(Math.max(0, burstTime), species);
      pulse = Math.max(0, 1 - age / 0.38, armorBreakTicks / (SIM_HZ * ARMOR_BREAK_SECONDS));
      rays.material.color.setHex(LIGHT[species]);
    },
    setView(mode: CameraMode | null, camera: THREE.PerspectiveCamera, reduced: boolean) {
      group.visible = mode !== 'first';
      // The marker helps to find a distant fly; up close it would hide the model.
      for (const { group: at, marker } of [fly, ...copies])
        marker.material.opacity =
          HALO_OPACITY *
          THREE.MathUtils.smoothstep(at.position.distanceTo(camera.position), 0.5, 1.2);
      flash.visible = alive && !reduced;
      ownTrail.dashes.visible = mode !== 'first' && !reduced;
      for (const t of decoyTrails) t.dashes.visible = !reduced;
      if (dashing) for (const c of copies) c.group.visible = !reduced;
      rays.visible = mode !== null && (pulse > 0 || (mode === 'first' && active));
      if (!rays.visible) return;
      const depth = camera.near * 2;
      const half = depth * Math.tan((camera.fov * Math.PI) / 360);
      const scale = half * (1.18 - pulse * 0.24);
      rays.position.set(0, 0, -depth).applyQuaternion(camera.quaternion).add(camera.position);
      rays.quaternion.copy(camera.quaternion);
      rays.scale.set(scale * camera.aspect, scale, 1);
      rays.material.opacity = 0.1 + 0.55 * pulse;
    },
  };
}
