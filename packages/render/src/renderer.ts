import * as THREE from 'three/webgpu';
import { readPoseProp, poseCounts, type LightState } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';
import type { BackendPreference } from './interpolate.ts';

export interface GameRenderer {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** 'webgpu' or 'webgl2', whichever three.js actually started. */
  readonly backend: 'webgpu' | 'webgl2';
  resize(width: number, height: number, pixelRatio: number): void;
  /** Room light (MVP-MAP-02): dark with street light, nightlight, or ceiling light. */
  setLights(state: LightState): void;
  render(): void;
  dispose(): void;
}

/**
 * three.js WebGPURenderer; it falls back to its WebGL 2 backend on machines without WebGPU.
 * ?backend=webgl2 forces the fallback so both paths can be measured.
 */
export async function createGameRenderer(
  canvas: HTMLCanvasElement,
  preference: BackendPreference,
): Promise<GameRenderer> {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL: preference === 'webgl2',
  });
  await renderer.init();
  const backendInfo = renderer.backend as { isWebGPUBackend?: boolean };
  const backend = backendInfo.isWebGPUBackend === true ? 'webgpu' : 'webgl2';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15171c);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.002, 50);
  camera.position.set(0, 1.6, 1.4);
  camera.lookAt(0, 0.8, 0);
  const sky = new THREE.HemisphereLight(0xffffff, 0x404050, 1.2);
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(2, 3, 1);
  scene.add(sun);
  // Placeholder for the nightlight; baked lighting for the three states arrives in M4.
  const lamp = new THREE.PointLight(0xffb469, 0, 4, 1.6);
  scene.add(lamp);

  return {
    renderer,
    scene,
    camera,
    backend,
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    setLights(state) {
      const l = LIGHT_LEVELS[state];
      sky.intensity = l.sky;
      sun.intensity = l.sun;
      sun.color.setHex(l.sunColor);
      lamp.intensity = l.lamp;
      lamp.position.set(NIGHTLIGHT_AT[0], NIGHTLIGHT_AT[1], NIGHTLIGHT_AT[2]);
      scene.background = new THREE.Color(l.background);
    },
    render() {
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
    },
  };
}

/** Where the placeholder nightlight glows (bedroom lamp shade). */
export const NIGHTLIGHT_AT: readonly [number, number, number] = [1.25, 0.94, -1.88];

/** Light levels of the three room states; values to be replaced by baked lighting in M4. */
export const LIGHT_LEVELS: Readonly<
  Record<
    LightState,
    { sky: number; sun: number; sunColor: number; lamp: number; background: number }
  >
> = {
  // Only the street light through the curtain.
  off: { sky: 0.35, sun: 0.35, sunColor: 0x8fa6d8, lamp: 0, background: 0x07080b },
  nightlight: { sky: 0.45, sun: 0.3, sunColor: 0x8fa6d8, lamp: 2.2, background: 0x0d0c0b },
  ceiling: { sky: 1.2, sun: 1.5, sunColor: 0xffffff, lamp: 0, background: 0x15171c },
};

/**
 * Props that move (MVP-MAP-06): the debug boxes of each prop's surfaces, grouped so the group
 * follows the prop's body pose from the pose buffer. A shattered prop is hidden and a few
 * placeholder shards appear where it broke (blocks, until the Blender effects arrive).
 */
export interface PropViews {
  update(pose: Float32Array): void;
}

export function createPropViews(
  scene: THREE.Scene,
  map: MapDefinition,
  debug: THREE.Group,
): PropViews {
  const shardMat = new THREE.MeshStandardMaterial({ color: 0xc9d6e3, roughness: 0.3 });
  const views = map.props.map((def) => {
    const group = new THREE.Group();
    group.name = `prop:${def.id}`;
    const boxes = def.surfaces
      .map((id) => map.surfaces.find((s) => s.id === id))
      .filter((s) => s !== undefined);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const s of boxes)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i] as number, s.box.min[i] as number);
        hi[i] = Math.max(hi[i] as number, s.box.max[i] as number);
      }
    const origin = new THREE.Vector3(
      ((lo[0] as number) + (hi[0] as number)) / 2,
      ((lo[1] as number) + (hi[1] as number)) / 2,
      ((lo[2] as number) + (hi[2] as number)) / 2,
    );
    group.position.copy(origin);
    for (const s of boxes) {
      const mesh = debug.getObjectByName(s.id);
      if (!mesh) continue;
      debug.remove(mesh);
      mesh.position.sub(origin);
      group.add(mesh);
    }
    scene.add(group);
    const shards = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.004, 0.015), shardMat);
      m.position.set(Math.cos(i * 2.1) * 0.06 * (1 + (i % 3)), 0.002, Math.sin(i * 2.1) * 0.05);
      m.rotation.y = i;
      shards.add(m);
    }
    shards.visible = false;
    scene.add(shards);
    return { def, group, shards };
  });
  return {
    update(pose) {
      const n = poseCounts(pose).props;
      for (let i = 0; i < n; i++) {
        const p = readPoseProp(pose, i);
        const v = views[p.index];
        if (!v) continue;
        v.group.position.set(p.position[0], p.position[1], p.position[2]);
        v.group.quaternion.set(p.rotation[0], p.rotation[1], p.rotation[2], p.rotation[3]);
        const gone = p.broken && v.def.shatters;
        v.group.visible = !gone;
        if (gone && !v.shards.visible) {
          v.shards.visible = true;
          v.shards.position.set(p.position[0], 0, p.position[2]);
        }
      }
    },
  };
}

/** Debug view of map collision boxes (gray box). Real art replaces it from M4. */
export function addMapDebugBoxes(scene: THREE.Scene, map: MapDefinition): THREE.Group {
  const group = new THREE.Group();
  group.name = `debug:${map.id}`;
  // Gray box: hard surfaces gray, soft ones (blanket, pillow, curtain) blue-gray.
  const hard = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.9 });
  const soft = new THREE.MeshStandardMaterial({ color: 0x7486a8, roughness: 1 });
  for (const s of map.surfaces) {
    const material = s.hardness === 'soft' ? soft : hard;
    const size = s.box.max.map((v, i) => v - (s.box.min[i] as number));
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
    mesh.position.set(
      (s.box.min[0] + s.box.max[0]) / 2,
      (s.box.min[1] + s.box.max[1]) / 2,
      (s.box.min[2] + s.box.max[2]) / 2,
    );
    mesh.name = s.id;
    group.add(mesh);
  }
  scene.add(group);
  return group;
}
