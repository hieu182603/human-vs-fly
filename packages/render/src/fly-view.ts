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

const PALETTE: Record<FlySpecies, { shell: number; light: number }> = {
  housefly: { shell: 0x363d49, light: 0x87edff },
  bluebottle: { shell: 0x087e9a, light: 0x56ffd8 },
  sandfly: { shell: 0xba8045, light: 0xffda81 },
  fruitfly: { shell: 0xdb6222, light: 0xff973c },
};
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

/** Render exclusively from pose time so pauses, replay seeks and dropped frames agree. */
export function createFlyView(scene: THREE.Object3D) {
  const ball = new THREE.SphereGeometry(1, 14, 9);
  const shell = new THREE.MeshStandardMaterial({ roughness: 0.4 });
  const wing = new THREE.MeshBasicMaterial({
    color: 0xdceafa,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const halo = glow(0xffd24a, 0.16);
  const shimmer = glow(PALETTE.sandfly.light);
  function model(name: string) {
    const group = new THREE.Group();
    group.name = name;
    const body = new THREE.Mesh<THREE.SphereGeometry, THREE.Material>(ball, shell);
    body.scale.set(0.00225, 0.0019, 0.004);
    const head = new THREE.Mesh<THREE.SphereGeometry, THREE.Material>(ball, shell);
    head.scale.set(0.0018, 0.0016, 0.0015);
    head.position.set(0, 0.0003, -0.0045);
    const left = new THREE.Mesh(ball, wing);
    left.scale.set(0.0036, 0.00016, 0.0016);
    left.rotation.y = 0.55;
    const right = left.clone();
    right.rotation.y = -0.55;
    const marker = new THREE.Mesh(ball, halo);
    marker.name = 'fly-halo';
    marker.scale.setScalar(0.012);
    group.add(body, head, left, right, marker);
    return { group, body, head, left, right, marker };
  }
  const fly = model('fly');
  // Only the local player's marker dims up close. Keep distant decoys easy to follow.
  fly.marker.material = halo.clone();
  const { group } = fly;
  const copies = Array.from({ length: CLONE_COUNT }, (_, i) => {
    const copy = model('fly-copy');
    copy.group.visible = false;
    return { ...copy, ghost: glow(PALETTE.housefly.light, 0.5 / (i + 1)) };
  });
  const armor = new THREE.Group();
  armor.name = 'chitin-armor';
  armor.visible = false;
  armor.add(new THREE.Mesh(ball, glow(PALETTE.bluebottle.light, 0.1)), lattice());
  group.add(armor);

  const flash = new THREE.Group();
  const wave = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), glow(PALETTE.housefly.light));
  wave.name = 'dash-wave';
  wave.material.side = THREE.DoubleSide;
  const trail = new THREE.Group();
  trail.name = 'dash-trail';
  const streak = new THREE.ConeGeometry(0.00095, 1, 6).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const ice = glow(PALETTE.housefly.light, 0.72);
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

  const origin = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const shard = new THREE.Object3D();
  let haloVisible = true;
  let cloaked = false;
  let dashing = false;
  let pulse = 0;
  let active = false;
  let alive = false;

  function scatter(t: number, species: FlySpecies): void {
    const broken = species === 'bluebottle';
    const sand = species === 'sandfly';
    const radius = (broken ? 0.013 : 0.003) + (sand ? 0.027 : 0.051) * (1 - (1 - t) ** 2);
    burst.position.copy(origin);
    burst.material.color.setHex(PALETTE[species].light);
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
      const palette = PALETTE[species];
      const age = FLY_SKILLS[species].cooldownSeconds - cooldownTicks / SIM_HZ;
      alive = pose.mode !== 4;
      active = alive && skillTicks > 0;
      dashing = active && species === 'housefly';
      cloaked = active && species === 'sandfly';
      origin.set(...pose.skillOrigin);
      shell.color.setHex(alive ? palette.shell : 0x7a1f1f);
      halo.color.setHex(palette.light);
      fly.marker.material.color.copy(halo.color);
      shimmer.opacity = 0.085 + 0.035 * Math.sin(age * 11);
      fly.body.material = fly.head.material = cloaked ? shimmer : shell;
      wing.opacity = cloaked ? 0.06 : 0.55;

      const flap = pose.mode === 0 || pose.mode === 2 ? 0.42 * Math.sin(tick * 0.54) + 0.28 : 0;
      function beat(left: THREE.Mesh, right: THREE.Mesh) {
        left.position.set(
          -0.0013 - 0.003 * Math.cos(flap),
          0.0015 + 0.003 * Math.sin(flap),
          0.0016,
        );
        right.position.copy(left.position);
        right.position.x *= -1;
        left.rotation.z = -flap;
        right.rotation.z = flap;
      }
      beat(fly.left, fly.right);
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
        c.body.material = c.head.material = dashing ? c.ghost : shell;
        c.left.material = c.right.material = dashing ? c.ghost : wing;
        beat(c.left, c.right);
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
      const burstTime =
        species === 'bluebottle'
          ? 1 - armorBreakTicks / (SIM_HZ * ARMOR_BREAK_SECONDS)
          : age / (species === 'sandfly' ? 0.52 : 0.35);
      burst.visible = species !== 'housefly' && burstTime < 1;
      if (burst.visible) scatter(Math.max(0, burstTime), species);
      pulse = Math.max(0, 1 - age / 0.38, armorBreakTicks / (SIM_HZ * ARMOR_BREAK_SECONDS));
      rays.material.color.setHex(palette.light);
    },
    setView(mode: CameraMode | null, camera: THREE.PerspectiveCamera, reduced: boolean) {
      group.visible = mode !== 'first';
      // At chase-camera distance the marker would otherwise fill the entire wing span.
      fly.marker.material.opacity = mode === 'third' ? 0.025 : halo.opacity;
      flash.visible = alive && !reduced;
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
