import * as THREE from 'three/webgpu';
import { SeededRng } from '@hvf/core';
import type { MapDefinition } from '@hvf/maps';
import { SolidBatch, paint, spill } from './room-geometry.ts';

/** Oak boards, with staggered end joints and grain following the length of each plank. */
function floorboards(): THREE.DataTexture {
  const resolution = 512;
  const pixels = new Uint8Array(resolution ** 2 * 4);
  const rng = new SeededRng(52);
  for (let board = 0; board < 8; board++) {
    const offset = rng.nextInt(0, resolution);
    const base = rng.nextInt(199, 230);
    const grain = Array.from({ length: 64 }, () => rng.nextInt(-16, 14));
    for (let y = 0; y < resolution; y++) {
      const v = (y + offset) % resolution;
      const a = (2 * Math.PI * v) / resolution;
      for (let x = 0; x < 64; x++) {
        const t = x + Math.sin(2 * a) + 1.8 * Math.sin(a + x * 0.07);
        const fibre = grain[Math.floor(t + 64) % 64] ?? 0;
        const value = base + fibre + 8 * Math.sin(t * 2.7) + rng.nextInt(-12, 12);
        const join = x === 0 || v === 0 ? 0.44 : x === 1 ? 1.08 : 1;
        const i = (y * resolution + board * 64 + x) * 4;
        pixels.fill(Math.min(255, value * join), i, i + 3);
        pixels[i + 3] = 255;
      }
    }
  }
  const wood = new THREE.DataTexture(pixels, resolution, resolution);
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
  wood.repeat.set(2.5, 2.5);
  wood.generateMipmaps = true;
  wood.magFilter = THREE.LinearFilter;
  wood.minFilter = THREE.LinearMipmapLinearFilter;
  wood.anisotropy = 4;
  wood.needsUpdate = true;
  return wood;
}

const moon = new THREE.Color(0x77b8ff);
const neon = new THREE.Color(0xb340ff);

function surfaces(room: THREE.Group, map: MapDefinition): void {
  const { min, max } = map.bounds;
  const width = max[0] - min[0];
  const depth = max[2] - min[2];
  const midZ = (max[2] + min[2]) / 2;
  const height = max[1];
  const floor = new THREE.PlaneGeometry(width, depth, 80, 96)
    .rotateX(-Math.PI / 2)
    .translate(0, 0, midZ);
  const feet = map.surfaces.filter(
    (s) =>
      s.id.startsWith('nightstand') ||
      s.id === 'wardrobe' ||
      s.id === 'mattress' ||
      s.id === 'chair-seat',
  );
  paint(floor, (x, _y, z, color) => {
    const edge = Math.min(x - min[0], max[0] - x, z - min[2], max[2] - z);
    let light = 0.38 + 0.62 * Math.min(1, edge * 5);
    for (const { box, id } of feet) {
      const dx = Math.max(0, box.min[0] - x, x - box.max[0]);
      const dz = Math.max(0, box.min[2] - z, z - box.max[2]);
      const distance = Math.hypot(dx, dz);
      const contact = id === 'mattress' ? 0.85 : id === 'chair-seat' ? 0.64 : 0.94;
      light *= 1 - contact * Math.exp(-distance * 10);
    }
    color.setHex(0x786457);
    spill(color, moon, 0.17 * Math.exp(-1.8 * ((x - max[0] + 0.45) ** 2 + z * z)));
    spill(color, neon, 0.19 * Math.exp(-1.5 * ((x - min[0] - 0.27) ** 2 + (z + 0.5) ** 2)));
    color.multiplyScalar(light);
  });
  const wood = floorboards();
  const ground = new THREE.Mesh(
    floor,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: wood,
      roughness: 0.5,
    }),
  );
  ground.name = 'floor';
  ground.receiveShadow = true;
  room.add(ground);

  const ceiling = new THREE.PlaneGeometry(width, depth, 34, 40)
    .rotateX(Math.PI / 2)
    .translate(0, height, midZ);
  const east = new THREE.PlaneGeometry(depth, height, 40, 30)
    .rotateY(-Math.PI / 2)
    .translate(max[0], height / 2, midZ);
  const south = new THREE.PlaneGeometry(width, height, 34, 30)
    .rotateY(Math.PI)
    .translate(0, height / 2, max[2]);
  const plaster = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  for (const [name, geometry] of Object.entries({
    ceiling,
    'wall-east': east,
    'wall-south': south,
  })) {
    paint(geometry, (x, y, z, color) => {
      const dx = x - min[0];
      const edge = Math.min(
        name === 'wall-east' ? Math.min(y, height - y) : Math.min(dx, max[0] - x),
        name === 'wall-south' ? Math.min(y, height - y) : Math.min(z - min[2], max[2] - z),
      );
      color.setHex(name === 'ceiling' ? 0x88848e : 0x767483);
      spill(color, neon, 0.48 * Math.exp(-1.1 * (dx * dx + (z + 0.32) ** 2)));
      spill(color, moon, 0.32 * Math.exp(-1.5 * ((x - max[0]) ** 2 + z * z)));
      color.multiplyScalar(0.46 + 0.54 * Math.min(1, edge * 4));
    });
    const mesh = new THREE.Mesh(geometry, plaster);
    mesh.name = name;
    mesh.receiveShadow = true;
    room.add(mesh);
  }
}

/** The door is on the south wall, beside the switch used by the player's hand. */
export function buildShell(room: THREE.Group, map: MapDefinition): void {
  surfaces(room, map);
  const { min, max } = map.bounds;
  const south = max[2];
  const depth = south - min[2];
  const midZ = (south + min[2]) / 2;
  const halfWidth = (max[0] - min[0]) / 2;
  const trim = new SolidBatch();
  for (const side of [-1, 1]) {
    trim.box(0x494652, [0.016, 0.085, depth], [side * (halfWidth - 0.008), 0.043, midZ]);
    trim.box(
      0x494652,
      [halfWidth - 0.48, 0.085, 0.016],
      [(side * (halfWidth + 0.48)) / 2, 0.043, south - 0.008],
    );
    trim.box(0x292832, [0.042, 2.2, 0.008], [side * 0.463, 1.1, south + 0.001], 0.001);
    trim.box(0x504c58, [0.024, 0.022, depth], [side * (halfWidth - 0.012), 2.689, midZ]);
  }
  trim.box(0x292832, [0.968, 0.045, 0.008], [0, 2.2, south + 0.001], 0.001);
  for (let i = 0; i < 5; i++) {
    trim.box(0x403c48, [0.875, 0.425, 0.01], [0, 0.228 + 0.431 * i, south + 0.002], 0.001);
  }
  trim.box(0x23232c, [0.047, 0.21, 0.017], [-0.37, 1, south - 0.008], 0.005);
  trim.box(0xbab5b0, [0.031, 0.03, 0.03], [-0.37, 1.025, south - 0.028], 0.005);
  trim.box(0xa6a6ad, [0.128, 0.022, 0.018], [-0.32, 1.025, south - 0.043], 0.005);
  for (const sw of map.switches) {
    const [x, y, z] = sw.position;
    if (sw.light === 'ceiling') {
      trim.box(0xdad6d4, [0.093, 0.125, 0.014], sw.position, 0.005);
      trim.box(0x34313f, [0.055, 0.082, 0.012], [x, y, z - 0.01], 0.003);
      trim.box(0xffb1c6, [0.029, 0.004, 0.003], [x, y + 0.024, z - 0.017]);
    } else {
      trim.box(0x2e2b35, [0.041, 0.043, 0.061], [x, y - 0.008, z], 0.008);
      trim.box(0xffbe96, [0.017, 0.004, 0.024], [x, y + 0.015, z], 0.002);
    }
  }
  trim.finish(room, 'door-and-trim');
}
