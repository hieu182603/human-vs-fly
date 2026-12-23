import * as THREE from 'three/webgpu';
import type { LightState } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';
import { buildBedding } from './bedding.ts';
import { buildCurtain } from './curtain.ts';
import { buildAccentWall, buildLightPanels } from './accent-wall.ts';
import { buildShell } from './room-shell.ts';
import { piece, SolidBatch } from './room-geometry.ts';
import { buildWorkstation } from './workstation.ts';

const graphite = 0x30313b;
const alloy = 0xaaa4a6;
const black = 0x15151c;

function furniture(room: THREE.Group, map: MapDefinition): void {
  const { group, size } = piece(room, map, 'wardrobe');
  const cabinet = new SolidBatch();
  cabinet.box(black, [size.x - 0.02, size.y, size.z], [-0.01, 0, 0], 0.005);
  for (const side of [-1, 1]) {
    cabinet.box(
      0x4c4853,
      [0.02, size.y - 0.072, size.z / 2 - 0.008],
      [size.x / 2 - 0.01, 0.026, (side * size.z) / 4],
      0.003,
    );
    cabinet.box(alloy, [0.015, 0.57, 0.012], [size.x / 2 + 0.006, 0.02, side * 0.035], 0.003);
    for (let i = 0; i < 9; i++) {
      cabinet.box(
        0x32313c,
        [0.009, 2.02, 0.016],
        [size.x / 2, 0.026, side * (0.31 + i * 0.032)],
        0.003,
      );
    }
  }
  cabinet.finish(group, 'wardrobe-doors');

  for (const id of ['nightstand-left', 'nightstand-right']) {
    const { group: stand, size: s } = piece(room, map, id);
    const drawers = new SolidBatch();
    drawers.box(black, [s.x - 0.038, s.y - 0.02, s.z - 0.032], [0, -0.01, -0.016]);
    drawers.box(0x655960, [s.x, 0.024, s.z], [0, s.y / 2 - 0.012, 0], 0.005);
    for (const y of [-0.1, 0.13]) {
      drawers.box(0x49414a, [s.x - 0.015, 0.222, 0.022], [0, y, s.z / 2 - 0.011], 0.005);
      drawers.box(alloy, [0.153, 0.009, 0.014], [0, y + 0.055, s.z / 2], 0.002);
    }
    drawers.finish(stand, 'drawers', 0.49);
  }

  const bed = piece(room, map, 'headboard');
  const frame = new SolidBatch();
  frame.box(black, [bed.size.x, bed.size.y, 0.03], [0, 0, -0.015]);
  const pitch = bed.size.x / 10;
  for (let i = 0; i < 10; i++) {
    frame.box(0x46444e, [pitch - 0.004, 0.63, 0.034], [(i - 4.5) * pitch, 0.203, 0.013], 0.014);
  }
  frame.finish(bed.group, 'channel-headboard', 0.88);

  const feet = new SolidBatch();
  for (const x of [-0.69, 0.69]) {
    for (const z of [-1.8, -0.06]) {
      feet.add(new THREE.CylinderGeometry(0.025, 0.015, 0.2, 12).translate(x, 0.1, z), graphite);
      feet.add(new THREE.CylinderGeometry(0.017, 0.017, 0.032, 12).translate(x, 0.016, z), alloy);
    }
  }
  feet.finish(room, 'bed-legs', 0.44);
}

function bedsideProps(room: THREE.Group, map: MapDefinition): void {
  const phone = piece(room, map, 'phone');
  const mobile = new SolidBatch();
  mobile.box(0x989aa7, phone.size.toArray(), [0, 0, 0], 0.004);
  mobile.box(0x151525, [0.076, 0.002, 0.156], [0, 0.004, 0], 0.001);
  mobile.box(0xa397bf, [0.024, 0.001, 0.002], [0, 0.005, 0.069]);
  mobile.finish(phone.group, 'handset', 0.24);

  const { group, size } = piece(room, map, 'soda-glass');
  const tumbler = new THREE.Mesh(
    new THREE.CylinderGeometry(size.x / 2, 0.026, size.y, 28),
    new THREE.MeshStandardMaterial({
      color: 0xc4e3ff,
      roughness: 0.13,
      transparent: true,
      opacity: 0.26,
    }),
  );
  const drink = new SolidBatch();
  drink.add(new THREE.CylinderGeometry(0.028, 0.025, 0.09, 28).translate(0, -0.01, 0), 0x8f3920);
  drink.add(
    new THREE.TorusGeometry(0.029, 0.0015, 6, 32).rotateX(Math.PI / 2).translate(0, 0.059, 0),
    0xc5ddec,
  );
  for (let i = 0; i < 4; i++) {
    drink.box(0xd4af87, [0.017, 0.012, 0.017], [0, 0.038, 0.015], 0.003).rotateY(i * 1.58);
  }
  drink.finish(group, 'cola', 0.22);
  group.add(tumbler);
}

function fixtures(room: THREE.Group, map: MapDefinition): (state: LightState) => void {
  const base = piece(room, map, 'lamp-base');
  const lamp = new SolidBatch();
  lamp.add(new THREE.CylinderGeometry(0.05, 0.05, 0.022, 32).translate(0, -0.139, 0), graphite);
  lamp.add(new THREE.CylinderGeometry(0.012, 0.016, 0.28, 16).translate(0, 0.01, 0), alloy);
  lamp.finish(base.group, 'lamp-stand', 0.32);
  const shade = piece(room, map, 'lamp-shade');
  const linen = new THREE.MeshStandardMaterial({
    color: 0xeee5d4,
    roughness: 0.9,
    emissive: 0xffac58,
  });
  shade.group.add(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, shade.size.y, 40), linen));
  const ceiling = piece(room, map, 'ceiling-lamp');
  const housing = new SolidBatch();
  housing.add(new THREE.CylinderGeometry(0.145, 0.145, 0.08, 40).translate(0, 0.035, 0), black);
  housing.add(new THREE.CylinderGeometry(0.2, 0.2, 0.054, 48).translate(0, -0.027, 0), graphite);
  housing.finish(ceiling.group, 'ceiling-housing');
  const lens = new THREE.MeshStandardMaterial({ color: 0xe9e5de, emissive: 0xffefce });
  const diffuser = new THREE.Mesh(new THREE.CylinderGeometry(0.186, 0.186, 0.023, 48), lens);
  diffuser.position.y = -0.063;
  ceiling.group.add(diffuser);
  return (state) => {
    linen.emissiveIntensity = state === 'nightlight' ? 1.7 : 0;
    lens.emissiveIntensity = state === 'ceiling' ? 2 : 0;
  };
}

/** All decoration is static. Props and the duvet retain their map ids for snapshot playback. */
export function addBedroom(scene: THREE.Scene, map: MapDefinition) {
  const room = new THREE.Group();
  room.name = 'bedroom';
  buildShell(room, map);
  buildAccentWall(room, map);
  buildLightPanels(room, map);
  furniture(room, map);
  buildWorkstation(room, map);
  buildBedding(room, map);
  buildCurtain(room, map);
  bedsideProps(room, map);
  const setLights = fixtures(room, map);
  setLights('off');
  scene.add(room);
  return { room, setLights };
}
