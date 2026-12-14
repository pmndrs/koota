import type { ReadonlyColumns, Table, World } from 'koota';
import type { Position } from '../../bodies/traits';
import { addPoints, buildTree, copyColumn, refitTree, resizeTree, treeOf } from '../../space/tree';
import { doubles } from '../../workers/buffers';
import type { Gas } from '../traits';
import { type GasView, withGasNodes } from './search';
import { GasKernels, GasNeighbors, GasNode } from './traits';

export function gasTree(world: World) {
  const entity = world.queryFirst(GasKernels)!;
  return {
    ...treeOf(world, entity, GasNode),
    kernels: entity.get(GasKernels)!,
    found: entity.get(GasNeighbors)!,
  };
}

export type GasTree = ReturnType<typeof gasTree>;

/** Empties the tree for a number of particles, which addGas then fills. */
export function resizeGasTree(gasTree: GasTree, count: number) {
  const { kernels, found, points } = gasTree;
  resizeTree(gasTree, count);
  const size = points.x.length;
  if (kernels.h.length >= size) return;
  kernels.h = doubles(size);
  kernels.radius2 = doubles(size);
  found.indices = new Int32Array(size);
  found.distances = new Float64Array(size);
}

/** Adds a table of gas particles with their kernel radii. */
export function addGas(
  gasTree: GasTree,
  position: ReadonlyColumns<typeof Position>,
  { smoothing }: ReadonlyColumns<typeof Gas>,
  table: Table
) {
  addPoints(gasTree, position, table);
  copyColumn(table, smoothing, gasTree.kernels.h);
}

/** Update positions for density searches. Call refreshReach once density sets the radii. */
export function updateGasTree(tree: GasTree, rebuild: boolean, visit: (view: GasView) => void) {
  const build = rebuild || tree.spatial.needsBuild;
  if (build) buildTree(tree, 32);
  withGasNodes(tree, (view) => {
    refitTree(tree, view.nodes);
    if (build) linkSiblings(view);
    visit(view);
  });
}

function linkSiblings({ nodes, bounds, spatial }: GasView) {
  // Visit siblings last to first. After the first child's subtree, skip past its parent too.
  // The links stay valid across refits, so every search can follow them without a stack.
  const { first, children } = nodes;
  const { skip } = bounds;
  skip[0] = -1;
  for (let node = 0; node < spatial.nodeCount; node++) {
    if (children[node] === 0) continue;
    const base = first[node];
    skip[base] = skip[node];
    for (let n = base + 1; n < base + children[node]; n++) skip[n] = n - 1;
  }
}

/** Updates the box each node's kernels cover after the radii change. */
export function refreshReach(gasTree: GasView) {
  const { kernels, bounds } = gasTree;
  const { order, sortedX: x, sortedY: y, sortedZ: z } = gasTree.spatial;
  const { start, end, first, children } = gasTree.nodes;
  const { h, radius2 } = kernels;
  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
  // Children come after their parent, so walking backward finishes them first
  for (let node = gasTree.spatial.nodeCount - 1; node >= 0; node--) {
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    if (children[node] > 0) {
      for (let child = first[node], last = child + children[node]; child < last; child++) {
        x0 = Math.min(x0, minX[child]);
        y0 = Math.min(y0, minY[child]);
        z0 = Math.min(z0, minZ[child]);
        x1 = Math.max(x1, maxX[child]);
        y1 = Math.max(y1, maxY[child]);
        z1 = Math.max(z1, maxZ[child]);
      }
    } else {
      for (let n = start[node]; n < end[node]; n++) {
        if (order[n] < 0) continue;
        const radius = h[order[n]];
        radius2[n] = radius * radius;
        x0 = Math.min(x0, x[n] - radius);
        y0 = Math.min(y0, y[n] - radius);
        z0 = Math.min(z0, z[n] - radius);
        x1 = Math.max(x1, x[n] + radius);
        y1 = Math.max(y1, y[n] + radius);
        z1 = Math.max(z1, z[n] + radius);
      }
    }
    minX[node] = x0;
    minY[node] = y0;
    minZ[node] = z0;
    maxX[node] = x1;
    maxY[node] = y1;
    maxZ[node] = z1;
  }
}
