import * as THREE from 'three/webgpu';

/**
 * What shiny things reflect: a dark blue room with a moonlit window, a violet light panel and a
 * warm lamp, in the same directions as in the bedroom. Only the reflections use it.
 */
export function createNightEnvironment(renderer: THREE.WebGPURenderer): THREE.RenderTarget {
  const scene = new THREE.Scene();
  const wall = (
    color: number,
    strength: number,
    size: readonly [number, number, number],
    at: readonly [number, number, number],
    side: THREE.Side = THREE.FrontSide,
  ): void => {
    const material = new THREE.MeshBasicMaterial({ color, side });
    material.color.multiplyScalar(strength);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...at);
    scene.add(mesh);
  };
  wall(0x1a2550, 0.5, [8, 6, 8], [0, 0, 0], THREE.BackSide);
  wall(0x9cc4ff, 7, [0.1, 2.6, 2.4], [3.8, 0.6, 0]);
  wall(0xb45cff, 3.4, [0.1, 1.2, 3], [-3.8, 0.9, 0.4]);
  wall(0xffb060, 6, [0.7, 0.7, 0.7], [2.2, -0.3, -3.2]);
  wall(0xfff0cf, 2.4, [4, 0.1, 0.5], [0, 2.8, -3]);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.03);
  generator.dispose();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
  return target;
}
