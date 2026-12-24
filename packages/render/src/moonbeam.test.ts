import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { MOON_DIRECTION, WINDOW_PANES } from './lighting.ts';
import { createMoonbeam, inMoonbeam } from './moonbeam.ts';

describe('moonbeam', () => {
  it('follows the moon from each pane into the room', () => {
    for (const [z0, z1, y0, y1] of WINDOW_PANES) {
      const pane = new THREE.Vector3(1.8, (y0 + y1) / 2, (z0 + z1) / 2);
      expect(inMoonbeam(pane)).toBe(true);
      expect(inMoonbeam(pane.clone().addScaledVector(MOON_DIRECTION, -0.6))).toBe(true);
    }
    expect(inMoonbeam(new THREE.Vector3(0, 2.5, 0))).toBe(false);
    expect(inMoonbeam(new THREE.Vector3(1.8, 1.42, 0))).toBe(false);
  });

  it('adds its two objects once and takes them away again', () => {
    const scene = new THREE.Scene();
    const beam = createMoonbeam(scene);
    expect(scene.children.map((c) => c.name)).toEqual(['moonbeam', 'dust']);
    beam.update(3, 1, new THREE.PerspectiveCamera());
    beam.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('keeps the dust out of the lens', () => {
    const scene = new THREE.Scene();
    const beam = createMoonbeam(scene);
    const dust = scene.getObjectByName('dust') as THREE.InstancedMesh;
    const camera = new THREE.PerspectiveCamera();
    beam.update(0, 1, camera);
    const m = new THREE.Matrix4();
    dust.getMatrixAt(0, m);
    camera.position.setFromMatrixPosition(m);
    beam.update(0, 1, camera);
    dust.getMatrixAt(0, m);
    expect(new THREE.Vector3().setFromMatrixScale(m).x).toBeLessThan(1e-5);
  });
});
