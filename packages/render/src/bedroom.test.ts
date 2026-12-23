import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { poseLength, posePropOffset } from '@hvf/core';
import { BEDROOM_GRAYBOX as map } from '@hvf/maps';
import { addBedroom, createBlanketView, createPropViews } from './index.ts';

function fixture() {
  const scene = new THREE.Scene();
  const bedroom = addBedroom(scene, map);
  const get = (name: string) => {
    const part = scene.getObjectByName(name);
    if (!part) throw new Error(`Missing ${name}`);
    return part;
  };
  return { scene, ...bedroom, get };
}

describe('bedroom artwork', () => {
  it('covers the physical map and leaves room in the mobile budget for the actors', () => {
    const { room, get } = fixture();
    for (const { id } of map.surfaces) expect(get(id).parent).toBe(room);
    let meshes = 0;
    let triangles = 0;
    room.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        meshes++;
        const geometry = object.geometry as THREE.BufferGeometry;
        triangles += (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
        geometry.computeBoundingSphere();
        expect(geometry.boundingSphere?.radius).toBeGreaterThan(0);
      }
    });
    expect(meshes).toBeLessThan(65);
    expect(triangles).toBeLessThan(200000);
    expect(get('triangular-leds')).toBeInstanceOf(THREE.Mesh);
    expect(get('wolf-print')).toBeInstanceOf(THREE.Mesh);
  });

  it('extends the floor and all four walls to the map boundaries', () => {
    const { get } = fixture();
    const { min, max } = map.bounds;
    const bounds = (name: string) => new THREE.Box3().setFromObject(get(name), true);
    for (const id of ['floor', 'ceiling', 'wall-north', 'wall-south']) {
      const box = bounds(id);
      expect(box.min.x, id).toBeCloseTo(min[0], 4);
      expect(box.max.x, id).toBeCloseTo(max[0], 4);
    }
    for (const id of ['floor', 'ceiling', 'wall-west', 'wall-east']) {
      const box = bounds(id);
      expect(box.min.z, id).toBeCloseTo(min[2], 4);
      expect(box.max.z, id).toBeCloseTo(max[2], 4);
    }
    expect(bounds('wall-west').max.x).toBeCloseTo(min[0], 4);
    expect(bounds('wall-east').min.x).toBeCloseTo(max[0], 4);
    expect(bounds('wall-north').max.z).toBeCloseTo(min[2], 2);
    expect(bounds('wall-south').min.z).toBeCloseTo(max[2], 4);
    expect(bounds('triangular-leds').min.x).toBeCloseTo(min[0] + 0.002, 4);
  });

  it('keeps the workstation at the collision surfaces and the curtain out of the hiding gap', () => {
    const { get } = fixture();
    for (const { id, box } of map.surfaces) {
      if (!['desk', 'monitor', 'chair-seat', 'chair-back', 'curtain'].includes(id)) continue;
      const model = new THREE.Box3().setFromObject(get(id), true);
      if (id === 'chair-seat') {
        // The group also contains the wheels and armrests. Sample the centre of the seat.
        const ray = new THREE.Raycaster(
          new THREE.Vector3((box.min[0] + box.max[0]) / 2, 0.65, (box.min[2] + box.max[2]) / 2),
          new THREE.Vector3(0, -1, 0),
        );
        expect(ray.intersectObject(get(id))[0]?.point.y).toBeCloseTo(box.max[1], 3);
      } else {
        const physical = new THREE.Box3(
          new THREE.Vector3(...box.min),
          new THREE.Vector3(...box.max),
        );
        expect(
          model.getCenter(new THREE.Vector3()).distanceTo(physical.getCenter(new THREE.Vector3())),
          id,
        ).toBeLessThan(0.025);
      }
      if (id === 'curtain') expect(model.max.x).toBeLessThanOrEqual(box.max[0] + 1e-6);
      if (id === 'desk' || id === 'monitor') expect(model.max.x).toBeCloseTo(box.max[0], 2);
      if (id === 'chair-back') expect(model.max.x).toBeLessThanOrEqual(box.max[0] + 0.005);
    }
  });

  it('restores the fold after the forfeit shot and keeps the landing point on the cloth', () => {
    const { room, get } = fixture();
    const cover = createBlanketView(room);
    const fold = get('blanket-fold');
    const duvet = get('blanket');
    const initial = new THREE.Box3().setFromObject(duvet, true);
    cover(true);
    expect(fold.visible).toBe(false);
    const covered = new THREE.Box3().setFromObject(duvet, true);
    expect(covered.min.z).toBeLessThan(map.humanFace[2]);
    expect(covered.max.y).toBeGreaterThan(map.humanFace[1]);
    cover(false);
    expect(fold.visible).toBe(true);
    expect(new THREE.Box3().setFromObject(duvet, true)).toEqual(initial);
    const spot = map.hideSpots.find((s) => s.surface === fold.name);
    if (!spot) throw new Error('Missing fold hide spot');
    const target = new THREE.Vector3(...spot.position);
    const ray = new THREE.Raycaster(
      target.clone().add(new THREE.Vector3(0, 0, 0.1)),
      new THREE.Vector3(0, 0, -1),
    );
    room.updateMatrixWorld();
    expect(ray.intersectObject(fold)[0]?.distance).toBeCloseTo(0.1, 3);
  });

  it('moves the lamp assembly with the prop, switches diffusers and restores a shattered lamp', () => {
    const { scene, room, get, setLights } = fixture();
    const props = createPropViews(scene, map, room);
    const lamp = get('prop:lamp');
    const shade = get('lamp-shade');
    const emitter = (part: THREE.Object3D) => {
      const mesh = part.children.find(
        (child) =>
          child instanceof THREE.Mesh &&
          child.material instanceof THREE.MeshStandardMaterial &&
          child.material.emissive.getHex() !== 0,
      );
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial))
        throw new Error('Missing diffuser');
      return mesh.material;
    };
    const night = emitter(shade);
    const ceiling = emitter(get('ceiling-lamp'));
    for (const state of ['nightlight', 'ceiling', 'off'] as const) {
      setLights(state);
      expect(night.emissiveIntensity > 0).toBe(state === 'nightlight');
      expect(ceiling.emissiveIntensity > 0).toBe(state === 'ceiling');
    }
    expect(shade.parent).toBe(lamp);
    const pose = new Float32Array(poseLength(0, 0, 0, 1));
    pose[9] = 1;
    const offset = posePropOffset(pose, 0);
    pose.set([map.props.findIndex((p) => p.kind === 'lamp'), 1, 0.5, 0.25, 1, 0, 0, 0, 1], offset);
    props.update(pose);
    expect(lamp.visible).toBe(false);
    pose[offset + 1] = 0;
    props.update(pose);
    expect(lamp.visible).toBe(true);
    expect(lamp.position.toArray()).toEqual([0.5, 0.25, 1]);
    expect(shade.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(0.4, 4);
  });
});
