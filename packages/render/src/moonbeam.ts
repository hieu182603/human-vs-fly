import * as THREE from 'three/webgpu';
import { abs, float, normalView, positionViewDirection, smoothstep, uniform, uv } from 'three/tsl';
import { SeededRng } from '@hvf/core';
import { MOON_DIRECTION, WINDOW_PANES } from './lighting.ts';

/** Inner face of the curtain, where the beam enters the room. */
const ENTRY_X = 1.8;
const BEAM_LENGTH = 2.9;
const MOTES = 260;
/** The dust floats inside these limits, metres. */
const ROOM = { x: [-1.9, 1.8], y: [0.1, 2.6], z: [-1.9, 2.2] } as const;

/** Side walls of the four slanted shafts of light behind the window panes. */
function shafts(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const along = MOON_DIRECTION.clone().multiplyScalar(-BEAM_LENGTH);
  for (const [z0, z1, y0, y1] of WINDOW_PANES) {
    const corners = [
      [y0, z0],
      [y0, z1],
      [y1, z1],
      [y1, z0],
    ] as const;
    for (let i = 0; i < 4; i++) {
      const [ya, za] = corners[i] as readonly [number, number];
      const [yb, zb] = corners[(i + 1) % 4] as readonly [number, number];
      const a = [ENTRY_X, ya, za, 0] as const;
      const b = [ENTRY_X, yb, zb, 0] as const;
      const c = [ENTRY_X + along.x, yb + along.y, zb + along.z, 1] as const;
      const d = [ENTRY_X + along.x, ya + along.y, za + along.z, 1] as const;
      for (const [x, y, z, t] of [a, b, c, a, c, d]) {
        positions.push(x, y, z);
        uvs.push(0, t);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** True where the moon shines straight through a pane. */
export function inMoonbeam(point: THREE.Vector3): boolean {
  const back = (ENTRY_X - point.x) / MOON_DIRECTION.x;
  const y = point.y + MOON_DIRECTION.y * back;
  const z = point.z + MOON_DIRECTION.z * back;
  return WINDOW_PANES.some(([z0, z1, y0, y1]) => z > z0 && z < z1 && y > y0 && y < y1);
}

export interface Moonbeam {
  /** `strength` 0..1 follows the room lights: a lamp drowns the beam. */
  update(seconds: number, strength: number, camera: THREE.Camera): void;
  dispose(): void;
}

/**
 * The shaft of moonlight from the window and the dust floating in the room. The dust also shows
 * how fast the fly moves: up close the motes stream past it. Decoration only, no collision.
 */
export function createMoonbeam(scene: THREE.Scene): Moonbeam {
  const strengthNode = uniform(0);
  const beamMaterial = new THREE.MeshBasicNodeMaterial({
    color: 0x8fb8ff,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  // Faint at both ends of the shaft and where its side is seen edge-on, so no hard outline shows.
  const facing = abs(normalView.dot(positionViewDirection));
  beamMaterial.opacityNode = float(1)
    .sub(uv().y)
    .pow(1.4)
    .mul(smoothstep(0, 0.3, uv().y))
    .mul(facing.pow(1.5))
    .mul(strengthNode)
    .mul(0.07);
  const beam = new THREE.Mesh(shafts(), beamMaterial);
  beam.name = 'moonbeam';

  const moteMaterial = new THREE.MeshBasicNodeMaterial({
    color: 0xcfe2ff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  moteMaterial.opacityNode = float(1).sub(uv().sub(0.5).length().mul(2)).clamp(0, 1).pow(1.6);
  const dust = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), moteMaterial, MOTES);
  dust.name = 'dust';
  dust.frustumCulled = false;
  dust.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const rng = new SeededRng(90);
  const within = ([from, to]: readonly [number, number]): number =>
    from + rng.nextFloat() * (to - from);
  const motes = Array.from({ length: MOTES }, () => ({
    home: new THREE.Vector3(within(ROOM.x), within(ROOM.y), within(ROOM.z)),
    size: 0.0022 + rng.nextFloat() * 0.0028,
    phase: rng.nextFloat() * Math.PI * 2,
    pace: 0.12 + rng.nextFloat() * 0.2,
  }));
  scene.add(beam, dust);

  const at = new THREE.Object3D();
  const shade = new THREE.Color();
  return {
    update(seconds, strength, camera) {
      strengthNode.value = strength;
      for (const [i, m] of motes.entries()) {
        const t = seconds * m.pace + m.phase;
        at.position.set(
          m.home.x + 0.11 * Math.sin(t),
          m.home.y + 0.09 * Math.sin(t * 0.7 + m.phase),
          m.home.z + 0.11 * Math.cos(t * 0.8),
        );
        // A mote right in front of the lens would cover the picture.
        const near = THREE.MathUtils.smoothstep(at.position.distanceTo(camera.position), 0.05, 0.2);
        at.quaternion.copy(camera.quaternion);
        at.scale.setScalar(Math.max(1e-6, m.size * near));
        at.updateMatrix();
        dust.setMatrixAt(i, at.matrix);
        const twinkle = 0.75 + 0.25 * Math.sin(t * 5);
        dust.setColorAt(i, shade.setScalar((inMoonbeam(at.position) ? strength : 0.16) * twinkle));
      }
      dust.instanceMatrix.needsUpdate = true;
      if (dust.instanceColor) dust.instanceColor.needsUpdate = true;
    },
    dispose() {
      scene.remove(beam, dust);
      beam.geometry.dispose();
      beamMaterial.dispose();
      dust.geometry.dispose();
      moteMaterial.dispose();
      dust.dispose();
    },
  };
}
