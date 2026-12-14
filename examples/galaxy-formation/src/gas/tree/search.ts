import type { Columns } from 'koota';
import type { OctreeNode } from '../../space/traits';
import type { GasTree } from './build';
import type { GasNode } from './traits';

export type GasView = GasTree & {
  nodes: Columns<typeof OctreeNode>;
  bounds: Columns<typeof GasNode>;
};

export function withGasNodes(tree: GasTree, visit: (view: GasView) => void) {
  if (tree.spatial.nodeCount === 0) return;
  tree.pool.eachTable((nodes, bounds, table) => {
    if (table.count !== tree.pool.length) throw new Error('Octree nodes must share one table');
    visit({ ...tree, nodes, bounds });
  });
}

/** Only the search data crosses threads. Each thread keeps its own search results. */
export function gasSources({ points, spatial, nodes, kernels, bounds }: GasView) {
  const { x, y, z } = points;
  const { sortedX, sortedY, sortedZ, order } = spatial;
  return {
    x,
    y,
    z,
    sortedX,
    sortedY,
    sortedZ,
    order,
    h: kernels.h,
    radius2: kernels.radius2,
    bounds,
    nodes,
    nodeCount: spatial.nodeCount,
  };
}

export function gasSearch(tree: GasView) {
  return { ...gasSources(tree), found: tree.found };
}

export type Search = ReturnType<typeof gasSearch>;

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
  const { bounds, found } = gasTree;
  const { start, end, first, children, minX, minY, minZ, maxX, maxY, maxZ } = gasTree.nodes;
  const { order, sortedX, sortedY, sortedZ } = gasTree;
  const { indices, distances } = found;
  const radius2 = radius * radius;
  let count = 0;
  let next = gasTree.nodeCount > 0 ? 0 : -1;
  while (next >= 0) {
    const node = next;
    next = bounds.skip[node];
    // The distance from the point to the node's box along each axis, zero inside it
    const dx = Math.max(minX[node] - x, x - maxX[node], 0);
    const dy = Math.max(minY[node] - y, y - maxY[node], 0);
    const dz = Math.max(minZ[node] - z, z - maxZ[node], 0);
    if (dx * dx + dy * dy + dz * dz >= radius2) {
      if (!mutual) continue;
      if (x <= bounds.minX[node] || x >= bounds.maxX[node]) continue;
      if (y <= bounds.minY[node] || y >= bounds.maxY[node]) continue;
      if (z <= bounds.minZ[node] || z >= bounds.maxZ[node]) continue;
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
      count += Number(r2 < (mutual ? Math.max(radius2, gasTree.radius2[n]) : radius2));
    }
  }
  for (let n = 0; n < count; n++) distances[n] = Math.sqrt(distances[n]);
  found.count = count;
  return count;
}

/** Finds at least a number of particles around a point and returns the radius that holds them. */
export function findAround(
  tree: GasTree,
  x: number,
  y: number,
  z: number,
  count: number,
  radius: number
) {
  let r = radius;
  tree.found.count = 0;
  withGasNodes(tree, (view) => {
    const search = gasSearch(view);
    while (findNear(search, x, y, z, r) < Math.min(count, tree.points.count)) r *= 1.5;
  });
  return r;
}
