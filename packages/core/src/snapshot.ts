import type { WorldState } from './world.ts';

/**
 * Render snapshot sent from the worker to the main thread as a transferable Float32Array.
 * Header: [tick, agentCount]. Per agent: [id, roleCode, px, py, pz, qx, qy, qz, qw].
 * Hand and fly poses are added here as they come to exist (M1/M2).
 */
export const SNAPSHOT_HEADER = 2;
export const SNAPSHOT_AGENT_STRIDE = 9;

export function snapshotLength(agentCount: number): number {
  return SNAPSHOT_HEADER + agentCount * SNAPSHOT_AGENT_STRIDE;
}

export function writeSnapshot(world: WorldState, out?: Float32Array): Float32Array {
  const buf =
    out && out.length === snapshotLength(world.agents.length)
      ? out
      : new Float32Array(snapshotLength(world.agents.length));
  buf[0] = world.tick;
  buf[1] = world.agents.length;
  let o = SNAPSHOT_HEADER;
  for (const a of world.agents) {
    buf[o++] = a.id;
    buf[o++] = a.role === 'human' ? 0 : 1;
    for (let i = 0; i < 3; i++) buf[o++] = a.position[i] as number;
    for (let i = 0; i < 4; i++) buf[o++] = a.orientation[i] as number;
  }
  return buf;
}
