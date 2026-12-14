import type { ReadonlyColumns, Table } from 'koota';
import type { Position } from '../bodies/traits';
import { addPoints, buildTree, copyColumn, createTree, refitTree, resizeTree } from '../space/tree';
import { doubles, indices } from '../workers/buffers';
import { NEIGHBOR_STRIDE } from './kernel';
import type { Gas } from './traits';

// The gas in an octree that finds the particles near a point. Each node also keeps the box its
// particles' kernels cover, which finds the particles whose own kernel reaches a point.

/** The gas particles by the order they were added this step, with their kernel radii. */
export function createGasTree() {
  const kernels = {
    // Squared kernel radii in leaf order
    radius2: doubles(0),
    minX: doubles(0),
    minY: doubles(0),
    minZ: doubles(0),
    maxX: doubles(0),
    maxY: doubles(0),
    maxZ: doubles(0),
  };

  // The next node to search after each subtree
  const skip = indices(0);

  // The last search's point indices and distances, valid up to count
  const found = { indices: new Int32Array(0), distances: new Float64Array(0), count: 0 };
  return {
    ...createTree(),
    h: doubles(0),
    kernels,
    skip,
    found,
    particles: createParticles(0),
    step: new Float64Array(0),
    limit: new Float64Array(0),
  };
}

// A pair can span tables. These arrays follow the points added to the tree, including
// the last known state of sleeping particles.
function createParticles(size: number) {
  return {
    active: indices(size),
    mass: doubles(size),
    vx: doubles(size),
    vy: doubles(size),
    vz: doubles(size),
    energy: doubles(size),
    density: doubles(size),
    pressure: doubles(size),
    term: doubles(size),
    sound: doubles(size),
    balsara: doubles(size),
    ax: doubles(size),
    ay: doubles(size),
    az: doubles(size),
    heating: doubles(size),
    courant: doubles(size),
    neighbors: indices(size * NEIGHBOR_STRIDE),
  };
}

export type GasTree = ReturnType<typeof createGasTree>;

/** Empties the tree for a number of particles, which addGas then fills. */
export function resizeGasTree(gasTree: GasTree, count: number) {
  const { kernels, found } = gasTree;
  resizeTree(gasTree, count);
  const size = gasTree.x.length;
  if (gasTree.h.length >= size) return;
  gasTree.particles = createParticles(size);
  gasTree.step = new Float64Array(size);
  gasTree.limit = new Float64Array(size);
  gasTree.h = doubles(size);
  gasTree.skip = indices(size);
  found.indices = new Int32Array(size);
  found.distances = new Float64Array(size);
  for (const key of Object.keys(kernels) as (keyof typeof kernels)[]) {
    kernels[key] = doubles(size);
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
  copyColumn(table, smoothing, gasTree.h);
}

/** Update positions for density searches. Call refreshReach once density sets the radii. */
export function updateGasTree(gasTree: GasTree, rebuild: boolean) {
  if (!rebuild && refitTree(gasTree)) return;
  buildTree(gasTree, 32);

  // Visit siblings last to first. After the first child's subtree, skip past its parent too.
  // The links stay valid across refits, so every search can follow them without a stack.
  const { first, children, count } = gasTree.nodes;
  const { skip } = gasTree;
  if (count === 0) return;
  skip[0] = -1;
  for (let node = 0; node < count; node++) {
    if (children[node] === 0) continue;
    const base = first[node];
    skip[base] = skip[node];
    for (let n = base + 1; n < base + children[node]; n++) skip[n] = n - 1;
  }
}

/** Updates the box each node's kernels cover after the radii change. */
export function refreshReach(gasTree: GasTree) {
  const { kernels } = gasTree;
  const { order, sortedX: x, sortedY: y, sortedZ: z } = gasTree;
  const { start, end, first, children } = gasTree.nodes;
  const { radius2, minX, minY, minZ, maxX, maxY, maxZ } = kernels;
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
        const radius = gasTree.h[order[n]];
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

/** Only the search data crosses threads. Each thread keeps its own search results. */
export function gasSources(tree: GasTree) {
  const { x, y, z, sortedX, sortedY, sortedZ, order, h, kernels, skip, nodes } = tree;
  return { x, y, z, sortedX, sortedY, sortedZ, order, h, kernels, skip, nodes };
}
