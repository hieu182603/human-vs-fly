import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  ARMOR_BREAK_SECONDS,
  FLY_SKILLS,
  SIM_HZ,
  readPoseFly,
  type FlySpecies,
  type PoseFly,
  type Vec3,
} from '@hvf/core';
import { createFlyView } from './fly-view.ts';
import { shippedModels } from './test-models.ts';

const models = await shippedModels();

function ability(species: FlySpecies, changes: Partial<PoseFly> = {}): PoseFly {
  const config = FLY_SKILLS[species];
  return {
    ...readPoseFly(new Float32Array(0), 0),
    species,
    skillOrigin: [1, 2, 3],
    skillTicks: Math.round(config.durationSeconds * SIM_HZ) - 6,
    cooldownTicks: config.cooldownSeconds * SIM_HZ - 6,
    ...changes,
  };
}

function setup() {
  const scene = new THREE.Scene();
  const fly = createFlyView(scene, models.flies);
  fly.group.position.set(1, 2, 3.25);
  const camera = new THREE.PerspectiveCamera(70, 1.5, 0.002, 50);
  const visible = (name: string) => {
    const nodes: THREE.Object3D[] = [];
    scene.traverseVisible((node) => {
      if (node.name === name) nodes.push(node);
    });
    return nodes;
  };
  return { fly, camera, visible };
}

describe('fly ability effects', () => {
  it('places the dash trail between the launch point and the fly, and hides local rays from spectators', () => {
    const { fly, camera, visible } = setup();
    fly.update(ability('housefly'), 12);
    fly.setView('third', camera, false);
    expect(visible('dash-wave')[0]?.position.toArray()).toEqual([1, 2, 3]);
    expect(visible('dash-trail')[0]?.scale.z).toBeCloseTo(0.25);
    expect(visible('fly-copy').map((o) => o.position.z)).toEqual([3.1875, 3.125, 3.0625]);
    expect(visible('skill-rays')).toHaveLength(1);
    fly.setView(null, camera, false);
    expect(visible('skill-rays')).toHaveLength(0);
    fly.setView('third', camera, true);
    expect(visible('dash-trail')).toHaveLength(0);
    expect(visible('fly-copy')).toHaveLength(0);
  });

  it('shows the armor shell only while armed and leaves shards at the impact site', () => {
    const { fly, visible } = setup();
    fly.update(ability('bluebottle'), 18);
    const lattice = visible('chitin-armor')[0]?.children.find(
      (o) => o instanceof THREE.LineSegments,
    );
    expect(lattice?.geometry.getAttribute('position').count).toBe(240);
    expect(visible('skill-burst')).toHaveLength(0);
    fly.update(
      ability('bluebottle', { skillTicks: 0, armorBreakTicks: SIM_HZ * ARMOR_BREAK_SECONDS }),
      30,
    );
    expect(visible('chitin-armor')).toHaveLength(0);
    expect(visible('skill-burst')[0]?.position.toArray()).toEqual([1, 2, 3]);
    fly.update(ability('bluebottle', { skillTicks: 0, armorBreakTicks: 0 }), 66);
    expect(visible('skill-burst')).toHaveLength(0);
  });

  it('conceals the halo during camouflage, keeps the player camera clear and restores the fly on expiry', () => {
    const { fly, camera, visible } = setup();
    fly.update(ability('sandfly'), 30);
    fly.setHalo(true);
    expect(visible('fly-halo')).toHaveLength(0);
    expect(visible('skill-burst')).toHaveLength(1);
    fly.setView('first', camera, false);
    expect(visible('fly')).toHaveLength(0);
    expect(visible('skill-rays')).toHaveLength(1);
    fly.update(ability('sandfly', { skillTicks: 0, cooldownTicks: 9 * SIM_HZ }), 400);
    fly.setView(null, camera, false);
    expect(visible('fly-halo')).toHaveLength(1);
    expect(visible('skill-burst')).toHaveLength(0);
  });

  it('fades the finding marker out up close, so it never covers the model', () => {
    const { fly, camera, visible } = setup();
    fly.update(ability('housefly', { skillTicks: 0, cooldownTicks: 0 }), 30);
    const opacity = (distance: number): number => {
      camera.position.copy(fly.group.position).add(new THREE.Vector3(0, 0, distance));
      fly.setView(null, camera, false);
      const [marker] = visible('fly-halo');
      return ((marker as THREE.Mesh).material as THREE.Material).opacity;
    };
    expect(opacity(0.3)).toBe(0);
    expect(opacity(2)).toBeGreaterThan(0.1);
  });

  it('renders all decoys at the simulated positions even with reduced motion and releases them on replay seek', () => {
    const { fly, camera, visible } = setup();
    const clones: Vec3[] = [
      [1, 2, 3.5],
      [1.5, 2, 3],
      [1, 1.5, 3],
    ];
    fly.update(ability('fruitfly', { clones }), 77);
    fly.setView('third', camera, true);
    const copies = visible('fly-copy');
    expect(copies.map((c) => c.position.toArray())).toEqual(clones);
    expect(visible('fly-halo')).toHaveLength(4);
    expect(visible('skill-burst')).toHaveLength(0);
    fly.setHalo(false);
    expect(visible('fly-halo')).toHaveLength(0);
    fly.update(ability('fruitfly', { skillTicks: 0, cooldownTicks: 0 }), 7);
    expect(visible('fly-copy')).toHaveLength(0);
    fly.update(ability('fruitfly', { clones }), 77);
    expect(visible('fly-copy')[0]).toBe(copies[0]);
  });

  it('draws a trail behind a fast fly, and gives the decoys the same one', () => {
    const { fly, camera, visible } = setup();
    const dashes = (o: THREE.Object3D | undefined): number => {
      const mesh = o as THREE.InstancedMesh;
      const m = new THREE.Matrix4();
      let shown = 0;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        if (new THREE.Vector3().setFromMatrixScale(m).x > 0) shown++;
      }
      return shown;
    };
    const quiet = { skillTicks: 0, cooldownTicks: 0 };
    const glide = (from: number, metresPerSecond: number, changes: Partial<PoseFly>): void => {
      for (let i = 0; i < 40; i++) {
        const z = (i / 40) * metresPerSecond;
        fly.group.position.set(1, 2, z);
        const clones: Vec3[] = [
          [0, 2, z],
          [0.5, 2, z],
          [1.5, 2, z],
        ];
        fly.update(ability('fruitfly', { ...changes, clones }), from + i * 3);
      }
    };
    glide(0, 2, quiet);
    fly.setView('third', camera, false);
    expect(visible('flight-trail')).toHaveLength(4);
    expect(dashes(visible('flight-trail')[0])).toBeGreaterThan(8);
    expect(dashes(visible('flight-trail')[1])).toBe(0);
    glide(1000, 2, {});
    const real = dashes(visible('flight-trail')[0]);
    expect(visible('flight-trail').map(dashes)).toEqual([real, real, real, real]);
    glide(2000, 0.1, quiet);
    expect(dashes(visible('flight-trail')[0])).toBe(0);
    fly.setView('first', camera, false);
    expect(visible('flight-trail')).toHaveLength(3);
    fly.setView('third', camera, true);
    expect(visible('flight-trail')).toHaveLength(0);
  });

  it('leaves no trail that would betray a camouflaged sandfly', () => {
    const { fly, camera, visible } = setup();
    for (let i = 0; i < 40; i++) {
      fly.group.position.set(1, 2, i * 0.05);
      fly.update(ability('sandfly'), i * 3);
    }
    fly.setView('third', camera, false);
    const mesh = visible('flight-trail')[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      expect(new THREE.Vector3().setFromMatrixScale(m).x).toBe(0);
    }
  });
});
