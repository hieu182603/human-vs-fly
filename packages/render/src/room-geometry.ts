import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MapDefinition, Vec3 } from '@hvf/maps';

export function spill(color: THREE.Color, light: THREE.Color, intensity: number): void {
  color.r += light.r * intensity;
  color.g += light.g * intensity;
  color.b += light.b * intensity;
}

/** Anchor a named assembly at its physical centre. Moving props keep this local origin. */
export function piece(room: THREE.Group, map: MapDefinition, id: string) {
  const surface = map.surfaces.find((s) => s.id === id);
  if (!surface) throw new Error(`Missing bedroom surface ${id}`);
  const size = new THREE.Vector3(...surface.box.max).sub(new THREE.Vector3(...surface.box.min));
  const group = new THREE.Group();
  group.name = id;
  group.position.set(...surface.box.min).addScaledVector(size, 0.5);
  room.add(group);
  return { group, size };
}

/** Bake a colour (or an illumination gradient) into the vertices once at room creation. */
export function paint(
  geometry: THREE.BufferGeometry,
  sample: (x: number, y: number, z: number, color: THREE.Color) => void,
): void {
  const points = geometry.getAttribute('position');
  const colors = new THREE.BufferAttribute(new Float32Array(points.count * 3), 3);
  const color = new THREE.Color();
  for (let i = 0; i < points.count; i++) {
    sample(points.getX(i), points.getY(i), points.getZ(i), color);
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  geometry.setAttribute('color', colors);
}

/** One draw per fixed assembly. Geometry stays in the assembly's local coordinates. */
export class SolidBatch {
  private readonly parts: THREE.BufferGeometry[] = [];

  box(color: number, size: Vec3, center: Vec3, radius = 0): THREE.BufferGeometry {
    const geometry = radius
      ? new RoundedBoxGeometry(...size, 1, radius)
      : new THREE.BoxGeometry(...size);
    return this.add(geometry.translate(...center), color);
  }

  add(geometry: THREE.BufferGeometry, color?: number): THREE.BufferGeometry {
    if (color !== undefined) {
      const tint = new THREE.Color(color);
      paint(geometry, (_x, _y, _z, c) => c.copy(tint));
    }
    this.parts.push(geometry);
    return geometry;
  }

  finish(parent: THREE.Object3D, name: string, roughness = 0.65): THREE.Mesh {
    const geometry = mergeGeometries(
      this.parts.map((part) => {
        part.deleteAttribute('uv');
        return part.index ? part.toNonIndexed() : part;
      }),
    );
    this.parts.length = 0;
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness }),
    );
    mesh.name = name;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
}
