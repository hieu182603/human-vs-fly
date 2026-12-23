import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MapDefinition } from '@hvf/maps';
import { paint, piece, SolidBatch } from './room-geometry.ts';

/** The gathered panels sit in front of the sheers, inside the same 8 cm collision slab. */
export function buildCurtain(room: THREE.Group, map: MapDefinition): void {
  const { group, size } = piece(room, map, 'curtain');
  const { x: depth, y: height, z: width } = size;

  function panel(side: -1 | 0 | 1): THREE.PlaneGeometry {
    const sheer = side === 0;
    const fabric = new THREE.PlaneGeometry(1, 1, sheer ? 144 : 56, 36);
    const points = fabric.getAttribute('position');
    const uv = fabric.getAttribute('uv');
    for (let i = 0; i < points.count; i++) {
      const u = uv.getX(i);
      const drop = 1 - uv.getY(i);
      const gather = Math.sin(drop * Math.PI * 0.85);
      const span = width * (0.27 - 0.09 * gather);
      const z = sheer ? width * (u - 0.5) : (side * (width - span)) / 2 + span * (u - 0.5);
      const phase = u * Math.PI * (sheer ? 28 : 9) + side;
      const fold = Math.cos(phase + gather * Math.sin(phase * 0.32 + 3 * drop));
      const x = depth * (sheer ? 0.29 + 0.21 * fold : -0.25 + 0.25 * fold);
      const hem = 0.006 * (1 + fold) * drop ** 6;
      points.setXYZ(i, x, height * (0.5 - drop) + hem, z);
    }
    fabric.computeVertexNormals();
    const glow = new THREE.Color(0xa0cbd6);
    paint(fabric, (x, y, z, color) => {
      const t = y / height;
      const edge = Math.abs(z) / width;
      const binding = Math.abs(t) > 0.47 ? 0.68 : 1;
      if (sheer) {
        // Diffuse window light and the soft silhouette of a mullion in the linen.
        const moon = Math.exp(-13 * edge ** 2 - 5 * (t - 0.08) ** 2);
        const sash = 1 - 0.38 * Math.exp(-((z / 0.035) ** 2));
        color
          .setHex(0x233757)
          .lerp(glow, moon)
          .multiplyScalar(sash * (1.07 - x / depth) * binding);
      } else {
        const rim = Math.max(0, 1 - 4 * edge);
        color
          .setHex(0x45475d)
          .lerp(glow, rim)
          .multiplyScalar((0.23 - (1.9 * x) / depth) * binding);
      }
    });
    return fabric;
  }

  const sheer = new THREE.Mesh(
    panel(0),
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  const drapes = new THREE.Mesh(
    mergeGeometries([panel(-1), panel(1)]),
    new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1 }),
  );
  drapes.receiveShadow = true;
  group.add(sheer, drapes);

  const rail = new SolidBatch();
  rail.box(0x292a39, [depth, 0.048, width], [0, height / 2 - 0.024, 0], 0.005);
  rail.box(0x9da9bc, [0.005, 0.006, width - 0.02], [0.002 - depth / 2, height / 2 - 0.035, 0]);
  rail.finish(group, 'curtain-rail', 0.4);
}
