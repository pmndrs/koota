import type { GasTree, gasSources } from './tree';

export type Search = ReturnType<typeof gasSources> & { found: GasTree['found'] };

/**
 * Finds the particles closer to a point than a radius, or, when mutual is set, closer than the
 * larger of that radius and their own kernel radius. The mutual search finds every particle that
 * shares a pair force with a particle at the point. A node is skipped when the point is farther
 * than the radius from its particles and outside the box their kernels cover.
 */
export function findNear(
  gasTree: Search,
  x: number,
  y: number,
  z: number,
  radius: number,
  mutual = false
) {
  const { kernels, found } = gasTree;
  const { start, end, first, children, minX, minY, minZ, maxX, maxY, maxZ } = gasTree.nodes;
  const { order, sortedX, sortedY, sortedZ } = gasTree;
  const { indices, distances } = found;
  const radius2 = radius * radius;
  let count = 0;
  let next = gasTree.nodes.count > 0 ? 0 : -1;
  while (next >= 0) {
    const node = next;
    next = gasTree.skip[node];
    // The distance from the point to the node's box along each axis, zero inside it
    const dx = Math.max(minX[node] - x, x - maxX[node], 0);
    const dy = Math.max(minY[node] - y, y - maxY[node], 0);
    const dz = Math.max(minZ[node] - z, z - maxZ[node], 0);
    if (dx * dx + dy * dy + dz * dz >= radius2) {
      if (!mutual) continue;
      if (x <= kernels.minX[node] || x >= kernels.maxX[node]) continue;
      if (y <= kernels.minY[node] || y >= kernels.maxY[node]) continue;
      if (z <= kernels.minZ[node] || z >= kernels.maxZ[node]) continue;
    }

    if (children[node] > 0) {
      next = first[node] + children[node] - 1;
      continue;
    }
    // Advance only for hits. The next candidate overwrites a miss.
    for (let n = start[node], last = end[node]; n < last; n++) {
      const ex = sortedX[n] - x;
      const ey = sortedY[n] - y;
      const ez = sortedZ[n] - z;
      const r2 = ex * ex + ey * ey + ez * ez;
      indices[count] = order[n];
      distances[count] = r2;
      count += Number(r2 < (mutual ? Math.max(radius2, kernels.radius2[n]) : radius2));
    }
  }
  for (let n = 0; n < count; n++) distances[n] = Math.sqrt(distances[n]);
  found.count = count;
  return count;
}

/** Finds at least a number of particles around a point and returns the radius that holds them. */
export function findAround(
  gasTree: GasTree,
  x: number,
  y: number,
  z: number,
  count: number,
  radius: number
) {
  let r = radius;
  while (findNear(gasTree, x, y, z, r) < Math.min(count, gasTree.count)) r *= 1.5;
  return r;
}
