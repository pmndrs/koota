import type { Columns } from 'koota';
import type { TreeView } from '../../tree/view';
import { NEIGHBORS } from '../kernel';
import type { GasNode, GasPoint } from './traits';

export type GasView = TreeView<Columns<typeof GasPoint>, Columns<typeof GasNode>>;

/** Only the search data crosses threads. Each thread keeps its own search results. */
export function gasSources({ order, points, state, nodes, pointData, nodeData }: GasView) {
  return {
    sourceIndex: order.sourceIndex,
    ...points,
    ...pointData,
    bounds: nodeData,
    nodes,
    nodeCount: state.nodeCount,
    pointCount: state.count,
  };
}

const found = { indices: new Int32Array(0), distances: new Float64Array(0), count: 0 };

export function gasSearch(sources: ReturnType<typeof gasSources>) {
  if (found.indices.length < sources.x.length) {
    found.indices = new Int32Array(sources.x.length);
    found.distances = new Float64Array(sources.x.length);
  }
  return { ...sources, found };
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
  const { x: xs, y: ys, z: zs } = gasTree;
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
      const ex = xs[n] - x;
      const ey = ys[n] - y;
      const ez = zs[n] - z;
      const r2 = ex * ex + ey * ey + ez * ez;
      indices[count] = n;
      distances[count] = r2;
      count += Number(r2 < (mutual ? Math.max(radius2, gasTree.radius2[n]) : radius2));
    }
  }
  for (let n = 0; n < count; n++) distances[n] = Math.sqrt(distances[n]);
  found.count = count;
  return count;
}

/** Count only gas that still exists. A star or a swallowed particle can still occupy a leaf. */
export function findEnough(
  search: Search,
  x: number,
  y: number,
  z: number,
  live: (slot: number) => boolean
) {
  const { found, pointCount } = search;
  const { indices, distances } = found;
  for (let radius = 0.5; Number.isFinite(radius); radius *= 1.5) {
    const hits = findNear(search, x, y, z, radius);
    if (hits < NEIGHBORS && hits < pointCount) continue;
    let count = 0;
    for (let n = 0; n < hits; n++) {
      if (!live(indices[n])) continue;
      indices[count] = indices[n];
      distances[count++] = distances[n];
    }
    found.count = count;
    if (count >= NEIGHBORS || hits === pointCount) return radius;
  }
  throw new RangeError('Gas neighbor search requires finite positions');
}
