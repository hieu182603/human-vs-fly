import * as THREE from 'three/webgpu';
import type { MapDefinition } from '@hvf/maps';
import type { BackendPreference } from './interpolate.ts';

export interface GameRenderer {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** 'webgpu' or 'webgl2', whichever three.js actually started. */
  readonly backend: 'webgpu' | 'webgl2';
  resize(width: number, height: number, pixelRatio: number): void;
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
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(2, 3, 1);
  scene.add(sun);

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
    render() {
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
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
