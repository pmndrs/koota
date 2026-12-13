import type { ReadonlyColumns, Table } from 'koota';
import type { Position } from '../bodies/traits';
import { addPoints, buildTree, createTree, refitTree, resizeTree } from '../space/tree';
import type { Gas } from './traits';

// The gas in an octree that finds the particles near a point. Each node also keeps the box its
// particles' kernels cover, which finds the particles whose own kernel reaches a point.

/** The gas particles by the order they were added this step, with their kernel radii. */
export function createGasTree() {
  const kernels = {
    // The kernel radii in the order of the leaves
    sorted: new Float64Array(0),
    minX: new Float64Array(0),
    minY: new Float64Array(0),
    minZ: new Float64Array(0),
    maxX: new Float64Array(0),
    maxY: new Float64Array(0),
    maxZ: new Float64Array(0),
  };

  const stack = new Int32Array(512);

  // The particles a search found, as indices among the particles added
  const found = { indices: new Int32Array(0), count: 0 };
  return { ...createTree(), h: new Float64Array(0), kernels, stack, found };
}

export type GasTree = ReturnType<typeof createGasTree>;

/** Empties the tree for a number of particles, which addGas then fills. */
export function resizeGasTree(gasTree: GasTree, count: number) {
  const { kernels, found } = gasTree;
  resizeTree(gasTree, count);
  const size = gasTree.x.length;
  if (gasTree.h.length >= size) return;
  gasTree.h = new Float64Array(size);
  found.indices = new Int32Array(size);
  for (const key of Object.keys(kernels) as (keyof typeof kernels)[]) {
    kernels[key] = new Float64Array(size);
  }
}

/** Adds a table of gas particles with their kernel radii. */
export function addGas(
  gasTree: GasTree,
  position: ReadonlyColumns<typeof Position>,
  { smoothing }: ReadonlyColumns<typeof Gas>,
  table: Table
) {
  addPoints(gasTree, position, table);
  const { count, offset } = table;
  for (let row = 0; row < count; row++) gasTree.h[offset + row] = smoothing[row];
}

/** Builds the tree again when asked or when a particle is new to it, and otherwise refits it. */
export function updateGasTree(gasTree: GasTree, rebuild: boolean) {
  if (rebuild || !refitTree(gasTree)) buildTree(gasTree, 32);
  refreshReach(gasTree);
}

/** Updates the box each node's kernels cover after the radii change. */
export function refreshReach(gasTree: GasTree) {
  const { kernels } = gasTree;
  const { order, sortedX: x, sortedY: y, sortedZ: z } = gasTree;
  const { start, end, first, children } = gasTree.nodes;
  const { sorted: h, minX, minY, minZ, maxX, maxY, maxZ } = kernels;
  for (let n = 0; n < gasTree.builtCount; n++) h[n] = order[n] < 0 ? 0 : gasTree.h[order[n]];
  // Children come after their parent, so walking backward finishes them first
  for (let node = gasTree.nodes.count - 1; node >= 0; node--) {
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
        x0 = Math.min(x0, x[n] - h[n]);
        y0 = Math.min(y0, y[n] - h[n]);
        z0 = Math.min(z0, z[n] - h[n]);
        x1 = Math.max(x1, x[n] + h[n]);
        y1 = Math.max(y1, y[n] + h[n]);
        z1 = Math.max(z1, z[n] + h[n]);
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

/**
 * Finds the particles closer to a point than a radius, or, when mutual is set, closer than the
 * larger of that radius and their own kernel radius. The mutual search finds every particle that
 * shares a pair force with a particle at the point. A node is skipped when the point is farther
 * than the radius from its particles and outside the box their kernels cover.
 */
export function findNear(
  gasTree: GasTree,
  x: number,
  y: number,
  z: number,
  radius: number,
  mutual = false
) {
  const { stack, kernels, found } = gasTree;
  const { start, end, first, children, minX, minY, minZ, maxX, maxY, maxZ } = gasTree.nodes;
  const { order, sortedX, sortedY, sortedZ } = gasTree;
  const { sorted: h } = kernels;
  const indices = found.indices;
  const radius2 = radius * radius;
  let count = 0;
  let top = 0;
  if (gasTree.nodes.count > 0) stack[top++] = 0;
  while (top > 0) {
    const node = stack[--top];
    // The distance from the point to the node's box along each axis, zero inside it
    let dx = minX[node] - x;
    if (dx < 0) dx = Math.max(x - maxX[node], 0);
    let dy = minY[node] - y;
    if (dy < 0) dy = Math.max(y - maxY[node], 0);
    let dz = minZ[node] - z;
    if (dz < 0) dz = Math.max(z - maxZ[node], 0);
    if (dx * dx + dy * dy + dz * dz >= radius2) {
      if (!mutual) continue;
      if (x <= kernels.minX[node] || x >= kernels.maxX[node]) continue;
      if (y <= kernels.minY[node] || y >= kernels.maxY[node]) continue;
      if (z <= kernels.minZ[node] || z >= kernels.maxZ[node]) continue;
    }

    if (children[node] > 0) {
      for (let child = first[node], last = child + children[node]; child < last; child++) {
        stack[top++] = child;
      }
      continue;
    }
    for (let n = start[node], last = end[node]; n < last; n++) {
      const ex = sortedX[n] - x;
      const ey = sortedY[n] - y;
      const ez = sortedZ[n] - z;
      const r2 = ex * ex + ey * ey + ez * ez;
      if (r2 < radius2 || (mutual && r2 < h[n] * h[n])) indices[count++] = order[n];
    }
  }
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
