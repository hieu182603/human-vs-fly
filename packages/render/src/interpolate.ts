import { SNAPSHOT_AGENT_STRIDE, SNAPSHOT_HEADER } from '@hvf/core';

/**
 * The renderer draws between the two latest sim snapshots so a 60 Hz or 144 Hz screen looks
 * smooth while the sim stays at 120 Hz (TDD 3.2). Positions are lerped, rotations nlerped.
 */
export function interpolateSnapshots(
  prev: Float32Array,
  next: Float32Array,
  alpha: number,
  out: Float32Array,
): Float32Array {
  if (prev.length !== next.length || out.length !== next.length) {
    out.set(next.subarray(0, out.length));
    return out;
  }
  const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  out[0] = next[0] as number;
  out[1] = next[1] as number;
  const count = next[1] as number;
  for (let a = 0; a < count; a++) {
    const o = SNAPSHOT_HEADER + a * SNAPSHOT_AGENT_STRIDE;
    out[o] = next[o] as number;
    out[o + 1] = next[o + 1] as number;
    for (let i = 2; i < 5; i++) {
      const p = prev[o + i] as number;
      out[o + i] = p + ((next[o + i] as number) - p) * t;
    }
    // Quaternion nlerp along the shortest arc.
    let dot = 0;
    for (let i = 5; i < 9; i++) dot += (prev[o + i] as number) * (next[o + i] as number);
    const sign = dot < 0 ? -1 : 1;
    let len = 0;
    for (let i = 5; i < 9; i++) {
      const p = prev[o + i] as number;
      const v = p + ((next[o + i] as number) * sign - p) * t;
      out[o + i] = v;
      len += v * v;
    }
    const inv = len > 0 ? 1 / Math.sqrt(len) : 1;
    for (let i = 5; i < 9; i++) out[o + i] = (out[o + i] as number) * inv;
  }
  return out;
}

export type BackendPreference = 'auto' | 'webgpu' | 'webgl2';

/** Reads ?backend=webgl2|webgpu from the page URL; Phase 0 measures both before picking a default. */
export function backendFromQuery(search: string): BackendPreference {
  const v = new URLSearchParams(search).get('backend');
  return v === 'webgl2' || v === 'webgpu' ? v : 'auto';
}
