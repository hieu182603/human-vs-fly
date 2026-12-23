import { describe, expect, it } from 'vitest';
import {
  SeededRng,
  pointBoxDistance,
  snapshotLength,
  sweepSphere,
  v3,
  vDist,
  vSub,
} from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import { DEFAULT_CAMERA_MODE, FLY_RIG, HUMAN_RIG, followCamera } from './camera.ts';
import { backendFromQuery, interpolateSnapshots } from './interpolate.ts';

function snap(tick: number, x: number, quat: [number, number, number, number]): Float32Array {
  const s = new Float32Array(snapshotLength(1));
  s.set([tick, 1, 0, 1, x, 0, 0, ...quat]);
  return s;
}

describe('interpolateSnapshots', () => {
  it('lerps positions and keeps quaternions unit length', () => {
    const out = new Float32Array(snapshotLength(1));
    const half = Math.SQRT1_2;
    interpolateSnapshots(snap(1, 0, [0, 0, 0, 1]), snap(2, 1, [0, half, 0, half]), 0.5, out);
    expect(out[0]).toBe(2);
    expect(out[4]).toBeCloseTo(0.5, 6);
    const q = Array.from(out.subarray(7, 11));
    expect(Math.hypot(...q)).toBeCloseTo(1, 6);
  });

  it('takes the shortest arc when quaternion signs differ', () => {
    const out = new Float32Array(snapshotLength(1));
    interpolateSnapshots(snap(1, 0, [0, 0, 0, 1]), snap(2, 0, [0, 0, 0, -1]), 0.5, out);
    expect(Math.abs(out[10] as number)).toBeCloseTo(1, 6);
  });
});

describe('backendFromQuery', () => {
  it('reads the backend override and defaults to auto', () => {
    expect(backendFromQuery('?backend=webgl2')).toBe('webgl2');
    expect(backendFromQuery('?backend=vulkan')).toBe('auto');
    expect(backendFromQuery('')).toBe('auto');
  });
});

describe('M1 cameras', () => {
  const boxes = toStaticBoxes(BEDROOM_GRAYBOX);

  it('uses first person for the human and third person for the fly by default', () => {
    expect(DEFAULT_CAMERA_MODE).toEqual({ human: 'first', fly: 'third' });
  });

  it('puts the first-person camera on the actor and looks along the view direction', () => {
    const pose = followCamera(boxes, v3(0, 1, 0), v3(0, 0, -1), 'first', HUMAN_RIG);
    expect(pose.eye).toEqual(v3(0, 1, 0));
    expect(pose.target.z).toBeCloseTo(-1, 9);
  });

  it('places the third-person camera behind, above and beside the actor in open space', () => {
    const pose = followCamera(boxes, v3(0, 1.3, 0.5), v3(0, 0, -1), 'third', HUMAN_RIG);
    expect(pose.eye.z).toBeCloseTo(0.5 + HUMAN_RIG.back, 6);
    expect(pose.eye.y).toBeCloseTo(1.3 + HUMAN_RIG.up, 6);
    // Over the right shoulder: the middle of the screen passes beside the 26 cm half-wide head.
    expect(pose.eye.x).toBeCloseTo(HUMAN_RIG.side, 6);
    expect(pose.target.x).toBeGreaterThan(0.4);
  });

  it('never puts the third-person camera inside or behind a wall (1,000 random spots)', () => {
    const rng = new SeededRng(11);
    const r = (lo: number, hi: number): number => lo + (hi - lo) * rng.nextFloat();
    let pulledIn = 0;
    for (let i = 0; i < 1000; i++) {
      const anchor = v3(r(-1.6, 1.6), r(0.6, 2.5), r(-1.9, 1.9));
      if (boxes.some((b) => pointBoxDistance(b, anchor) < 0.01)) continue;
      const yaw = r(-Math.PI, Math.PI);
      const look = v3(Math.sin(yaw), r(-0.5, 0.5), -Math.cos(yaw));
      for (const [rig, role] of [
        [HUMAN_RIG, 'human'],
        [FLY_RIG, 'fly'],
      ] as const) {
        const pose = followCamera(boxes, anchor, look, 'third', rig);
        // No surface lies between the actor and the camera, and the camera keeps its clearance.
        const back = sweepSphere(boxes, anchor, vSub(pose.eye, anchor), 0);
        expect(back, role).toBeNull();
        // Clearance shrinks only when the actor itself is closer than that to a surface.
        const room = Math.min(
          rig.clearance,
          ...boxes.map((b) => pointBoxDistance(b, anchor) * 0.9),
        );
        for (const b of boxes) expect(pointBoxDistance(b, pose.eye)).toBeGreaterThan(room * 0.9);
        if (vDist(pose.eye, anchor) < Math.hypot(rig.back, rig.up, rig.side) - 1e-6) pulledIn++;
      }
    }
    // Near walls the camera is pulled in; in the middle of the room it is not.
    expect(pulledIn).toBeGreaterThan(0);
  });
});
