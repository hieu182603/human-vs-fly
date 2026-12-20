import type { V3 } from '@hvf/core';
import type { NavGraph } from '@hvf/perception';

type V3Like = V3;

/** Index of the node closest to the point on the floor plane (x, z), or -1 for an empty graph. */
export function nearestNode(g: NavGraph, p: V3Like): number {
  let best = -1;
  let bestD = Infinity;
  g.positions.forEach((n, i) => {
    const dx = n.x - p.x;
    const dz = n.z - p.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * Shortest walk between two nodes along the declared edges (Dijkstra by length; ties go to the
 * lower node index, so the result is the same on every machine). Null when they are not connected.
 */
export function findPath(g: NavGraph, from: number, to: number): number[] | null {
  const n = g.positions.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return null;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  dist[from] = 0;
  for (let step = 0; step < n; step++) {
    let u = -1;
    for (let i = 0; i < n; i++)
      if (!done[i] && (u < 0 || (dist[i] as number) < (dist[u] as number))) u = i;
    if (u < 0 || dist[u] === Infinity) break;
    done[u] = true;
    for (const v of g.neighbours[u] ?? []) {
      const a = g.positions[u] as V3Like;
      const b = g.positions[v] as V3Like;
      const w = Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z));
      if ((dist[u] as number) + w < (dist[v] as number)) {
        dist[v] = (dist[u] as number) + w;
        prev[v] = u;
      }
    }
  }
  if (dist[to] === Infinity) return null;
  const path: number[] = [];
  for (let at = to; at >= 0; at = prev[at] as number) path.push(at);
  return path.reverse();
}
