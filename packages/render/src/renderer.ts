import * as THREE from 'three/webgpu';
import { readPoseProp, poseCounts, type LightState } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';
import type { BackendPreference } from './interpolate.ts';
import { LightRig } from './lighting.ts';
import { surfaceLook } from './surfaces.ts';

export interface RenderEffects {
  readonly shadows: boolean;
  readonly postProcessing: boolean;
}

/** Both renderer backends use the same directional shadow and final colour transform. */
export function applyRenderEffects(
  renderer: Pick<THREE.WebGPURenderer, 'toneMapping' | 'shadowMap'>,
  rig: LightRig,
  effects: RenderEffects,
): void {
  renderer.shadowMap.enabled = effects.shadows;
  rig.street.castShadow = effects.shadows;
  renderer.toneMapping = effects.postProcessing ? THREE.NeutralToneMapping : THREE.NoToneMapping;
}

export interface GameRenderer {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** 'webgpu' or 'webgl2', whichever three.js actually started. */
  readonly backend: 'webgpu' | 'webgl2';
  resize(width: number, height: number, pixelRatio: number): void;
  /** Room light (MVP-MAP-02): dark with street light, nightlight, or ceiling light. */
  setLights(state: LightState): void;
  setEffects(effects: RenderEffects): void;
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
  const rig = new LightRig(scene);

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
      rig.apply(state);
    },
    setEffects(effects) {
      applyRenderEffects(renderer, rig, effects);
    },
    render() {
      renderer.render(scene, camera);
    },
    dispose() {
      rig.street.shadow.dispose();
      renderer.dispose();
    },
  };
}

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
      mesh.castShadow = true;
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

/** Pull the existing gray-box bedding up in the forfeit shot. No collision changes during play. */
export function createBlanketView(room: THREE.Group): (covered: boolean) => void {
  const blanket = room.getObjectByName('blanket');
  const fold = room.getObjectByName('blanket-fold');
  if (!blanket) return () => {};
  const rest = blanket.position.clone();
  return (covered) => {
    if (fold) fold.visible = !covered;
    blanket.position.copy(rest);
    blanket.scale.set(1, 1, 1);
    if (covered) {
      blanket.position.y += 0.26;
      blanket.position.z -= 0.34;
      blanket.scale.set(1, 3, 1.55);
    }
  };
}

/** Debug view of map collision boxes (gray box). Real art replaces it from M4. */
export function addMapDebugBoxes(scene: THREE.Scene, map: MapDefinition): THREE.Group {
  const group = new THREE.Group();
  group.name = `debug:${map.id}`;
  // Gray box: hard surfaces smooth, soft ones (blanket, pillow, curtain) rough cloth (MVP-MAP-03).
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  for (const s of map.surfaces) {
    const look = surfaceLook(s);
    const key = `${look.color}:${look.roughness}`;
    let material = materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color: look.color, roughness: look.roughness });
      materials.set(key, material);
    }
    const size = s.box.max.map((v, i) => v - (s.box.min[i] as number));
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
    mesh.position.set(
      (s.box.min[0] + s.box.max[0]) / 2,
      (s.box.min[1] + s.box.max[1]) / 2,
      (s.box.min[2] + s.box.max[2]) / 2,
    );
    // The walls and ceiling must let the directional light enter the room.
    mesh.receiveShadow = true;
    mesh.name = s.id;
    group.add(mesh);
  }
  scene.add(group);
  return group;
}
