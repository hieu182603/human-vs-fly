import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { poseLength, snapshotLength } from '@hvf/core';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import {
  addMapDebugBoxes,
  applyRenderEffects,
  createActorViews,
  createPropViews,
  createBlanketView,
  LIGHT_LEVELS,
  LIGHT_STATE_ORDER,
  LightFlickerGuard,
  LightRig,
  lightLevelTotal,
  surfaceLook,
} from './index.ts';
import { shippedModels } from './test-models.ts';

const models = await shippedModels();

describe('MVP-PERF-02 renderer effects', () => {
  it('independently switches the street shadow and output tone mapping on a live rig', () => {
    const scene = new THREE.Scene();
    const rig = new LightRig(scene);
    const output: Pick<THREE.WebGPURenderer, 'toneMapping' | 'shadowMap'> = {
      shadowMap: { enabled: false, transmitted: false, type: THREE.PCFShadowMap },
      toneMapping: THREE.NoToneMapping,
    };
    expect(rig.street.shadow.mapSize.toArray()).toEqual([1024, 1024]);
    for (const shadows of [true, false, true]) {
      for (const postProcessing of [true, false]) {
        applyRenderEffects(output, rig, { shadows, postProcessing });
        rig.apply('ceiling');
        expect(output.shadowMap.enabled).toBe(shadows);
        expect(rig.street.castShadow).toBe(shadows);
        expect(rig.ceiling.castShadow || rig.lamp.castShadow).toBe(false);
        expect(output.toneMapping).toBe(
          postProcessing ? THREE.NeutralToneMapping : THREE.NoToneMapping,
        );
      }
    }
  });

  it('keeps the whole room inside the moon shadow map, so no light leaks around the window', () => {
    const scene = new THREE.Scene();
    const rig = new LightRig(scene);
    scene.updateMatrixWorld(true);
    const { camera } = rig.street.shadow;
    rig.street.shadow.updateMatrices(rig.street);
    const { min, max } = BEDROOM_GRAYBOX.bounds;
    for (const x of [min[0], max[0]])
      for (const y of [min[1], max[1]])
        for (const z of [min[2], max[2]]) {
          const corner = new THREE.Vector3(x, y, z).project(camera);
          expect(Math.max(Math.abs(corner.x), Math.abs(corner.y)), `${x},${y},${z}`).toBeLessThan(
            1,
          );
        }
  });

  it('dims the moon without shadows, because nothing keeps it to the window', () => {
    const rig = new LightRig(new THREE.Scene());
    rig.apply('off');
    const shaped = rig.street.intensity;
    rig.setShadows(false);
    expect(rig.street.intensity).toBeLessThan(shaped / 2);
    rig.setShadows(true);
    expect(rig.street.intensity).toBe(shaped);
  });

  it('casts shadows from the human, hands and moving props onto the room', () => {
    const scene = new THREE.Scene();
    const actors = createActorViews(scene, models);
    const agents = new Float32Array(snapshotLength(1));
    agents.set([0, 1, 0, 0]);
    const pose = new Float32Array(poseLength(1, 0, 0));
    pose[0] = 1;
    actors.update(agents, pose);
    const casters: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (obj.castShadow) casters.push(obj);
    });
    expect(casters.map((c) => c.name)).toEqual(
      expect.arrayContaining(['head-face', 'head-hair', 'body-skin', 'body-base']),
    );
    const room = addMapDebugBoxes(scene, BEDROOM_GRAYBOX);
    createPropViews(scene, BEDROOM_GRAYBOX, room);
    expect(scene.getObjectByName('lamp-base')?.castShadow).toBe(true);
    expect(room.getObjectByName('floor')?.receiveShadow).toBe(true);
    expect(room.getObjectByName('ceiling')?.castShadow).toBe(false);
  });
});

describe('MVP-MAP-02 three light states', () => {
  it('shows a flushed face in a Rage shot and restores it on exit', () => {
    const scene = new THREE.Scene();
    const actors = createActorViews(scene, models);
    actors.update(new Float32Array([1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]), new Float32Array(0));
    const head = scene.getObjectByName('human-head');
    const color = (name: string): THREE.Color => {
      const mesh = scene.getObjectByName(name);
      if (!(mesh instanceof THREE.Mesh)) throw new Error(`missing ${name}`);
      return (mesh.material as THREE.MeshStandardMaterial).color.clone();
    };
    const face = color('head-skin');
    const hands = color('body-skin');
    actors.setHeadVisible(false);
    expect(head?.visible).toBe(false);
    actors.setHeadVisible(true);
    actors.setFlush(1);
    expect(head?.visible).toBe(true);
    expect(color('head-skin').g).toBeLessThan(face.g);
    expect(color('body-skin')).toEqual(hands);
    actors.setFlush(0);
    expect(color('head-skin')).toEqual(face);
  });

  it('extends the bedding over the sleeper and restores the original mesh on replay', () => {
    const room = addMapDebugBoxes(new THREE.Scene(), BEDROOM_GRAYBOX);
    const cover = createBlanketView(room);
    const blanket = room.getObjectByName('blanket');
    if (!blanket) throw new Error('missing blanket');
    const initial = blanket.position.clone();
    cover(true);
    const bounds = new THREE.Box3().setFromObject(blanket);
    expect(bounds.min.z).toBeLessThan(-1.8);
    expect(bounds.max.y).toBeGreaterThan(0.78);
    cover(false);
    expect(blanket.position).toEqual(initial);
    expect(blanket.scale.toArray()).toEqual([1, 1, 1]);
  });
  it('gets brighter from dark to nightlight to ceiling light', () => {
    const totals = LIGHT_STATE_ORDER.map((s) => lightLevelTotal(LIGHT_LEVELS[s]));
    expect(totals[0]).toBeLessThan(totals[1] as number);
    expect(totals[1]).toBeLessThan(totals[2] as number);
  });

  it('lights the right lamp in each state and no other', () => {
    expect(LIGHT_LEVELS.off.lamp).toBe(0);
    expect(LIGHT_LEVELS.off.ceiling).toBe(0);
    expect(LIGHT_LEVELS.nightlight.lamp).toBeGreaterThan(0);
    expect(LIGHT_LEVELS.nightlight.ceiling).toBe(0);
    expect(LIGHT_LEVELS.ceiling.ceiling).toBeGreaterThan(0);
    expect(LIGHT_LEVELS.ceiling.lamp).toBe(0);
  });

  it('switches by changing numbers only: no light added or removed, so no shader rebuild', () => {
    const scene = new THREE.Scene();
    const rig = new LightRig(scene);
    const lights = (): THREE.Object3D[] => scene.children.filter((c) => (c as THREE.Light).isLight);
    const before = lights();
    expect(before).toHaveLength(5);
    const background = scene.background;
    const t0 = performance.now();
    for (let i = 0; i < 300; i++)
      rig.apply(LIGHT_STATE_ORDER[i % 3] as 'off' | 'nightlight' | 'ceiling');
    const perSwitchMs = (performance.now() - t0) / 300;
    expect(lights()).toEqual(before);
    expect(scene.background).toBe(background);
    // A switch is a handful of assignments, far below a 16 ms frame.
    expect(perSwitchMs).toBeLessThan(1);
    rig.apply('ceiling');
    expect(rig.ceiling.intensity).toBe(LIGHT_LEVELS.ceiling.ceiling);
    expect(rig.lamp.intensity).toBe(0);
    expect(rig.state).toBe('ceiling');
  });
});

describe('LightFlickerGuard (no more than 3 changes a second)', () => {
  it('shows the first change at once and holds back a quick second one', () => {
    const g = new LightFlickerGuard('off');
    expect(g.update('ceiling', 10)).toBe('ceiling');
    expect(g.update('off', 10.1)).toBe('ceiling');
    expect(g.update('off', 10.2)).toBe('ceiling');
    expect(g.update('off', 10 + 1 / 3)).toBe('off');
  });

  it('never shows more than 3 changes in any second, even when flicked every frame', () => {
    const g = new LightFlickerGuard('off');
    const changes: number[] = [];
    let last = 'off';
    const states = ['off', 'nightlight', 'ceiling'] as const;
    for (let i = 0; i < 60 * 20; i++) {
      const t = i / 60;
      const shown = g.update(states[(i >> 1) % 3] as 'off' | 'nightlight' | 'ceiling', t);
      if (shown !== last) {
        changes.push(t);
        last = shown;
      }
    }
    for (let i = 0; i < changes.length; i++) {
      const inWindow = changes.filter(
        (c) => c >= (changes[i] as number) && c < (changes[i] as number) + 1,
      );
      expect(inWindow.length).toBeLessThanOrEqual(3);
    }
    expect(changes.length).toBeGreaterThan(30);
  });

  it('always ends on the state the sim asked for', () => {
    const g = new LightFlickerGuard('off');
    g.update('nightlight', 0);
    g.update('ceiling', 0.05);
    expect(g.update('ceiling', 1)).toBe('ceiling');
  });
});

describe('MVP-MAP-03 hard and soft surfaces look different', () => {
  it('gives every surface a look, and soft surfaces are fully rough cloth', () => {
    for (const s of BEDROOM_GRAYBOX.surfaces) {
      const look = surfaceLook(s);
      expect(look.color).toBeGreaterThanOrEqual(0);
      if (s.hardness === 'soft') expect(look.roughness).toBe(1);
      else expect(look.roughness).toBeLessThan(1);
    }
  });

  it('colours the soft surfaces differently from the hard ones around them', () => {
    const look = (id: string) =>
      surfaceLook(BEDROOM_GRAYBOX.surfaces.find((s) => s.id === id) as never);
    expect(look('blanket').color).not.toBe(look('nightstand-right').color);
    expect(look('pillow').color).not.toBe(look('headboard').color);
  });
});
