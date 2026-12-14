import type { ReadonlyColumns, Table } from 'koota';
import type { Mass, Position } from '../bodies/traits';
import { addPoints, buildTree, copyColumn, createTree, refitTree, resizeTree } from '../space/tree';
import { doubles, indices } from '../workers/buffers';

// Barnes-Hut gravity over an octree of the bodies. Every node keeps the total mass and center of
// mass of the bodies under it, so a node far enough away pulls like a single body, and a step
// costs about n log n instead of the n squared of summing every pair.

export function createGravityTree() {
  const masses = {
    // By the order bodies were added, then by their place in the leaves
    added: new Float64Array(0),
    sorted: doubles(0),
  };
  const nodes = {
    mass: doubles(0),
    comX: doubles(0),
    comY: doubles(0),
    comZ: doubles(0),
    // The node's cube width, or the widest side of its box once its bodies move past the cube, for
    // the opening test
    width: doubles(0),
  };

  return { tree: createTree(), masses, nodes, activeRows: indices(0), stack: new Int32Array(256) };
}

type GravityTree = ReturnType<typeof createGravityTree>;

/** Empties the tree for a number of bodies, which addBodies then fills. */
export function resizeBodies(gravity: GravityTree, count: number) {
  const { tree, masses, nodes } = gravity;
  resizeTree(tree, count);
  if (masses.added.length >= tree.x.length) return;
  const size = tree.x.length;
  gravity.activeRows = indices(size);
  masses.added = new Float64Array(size);
  masses.sorted = doubles(size);
  for (const key of ['mass', 'comX', 'comY', 'comZ', 'width'] as const) {
    nodes[key] = doubles(size);
  }
}

/** Adds a table of bodies with their masses. */
export function addBodies(
  { tree, masses }: GravityTree,
  position: ReadonlyColumns<typeof Position>,
  mass: ReadonlyColumns<typeof Mass>,
  table: Table
) {
  addPoints(tree, position, table);
  copyColumn(table, mass.value, masses.added);
}

/**
 * Sums the mass under each node from the bodies added. The tree is built again when asked or
 * when a body is new to it, and otherwise refit to where the bodies moved.
 */
export function updateBodyTree({ tree, masses, nodes }: GravityTree, rebuild: boolean) {
  if (rebuild || !refitTree(tree)) buildTree(tree, 8);
  const { order, sortedX, sortedY, sortedZ } = tree;
  const { start, end, first, children, half, minX, minY, minZ, maxX, maxY, maxZ } = tree.nodes;
  const { mass, comX, comY, comZ, width } = nodes;
  const sorted = masses.sorted;
  for (let n = 0; n < tree.builtCount; n++) {
    sorted[n] = order[n] < 0 ? 0 : masses.added[order[n]];
  }
  // Children come after their parent, so walking backward finishes them first
  for (let node = tree.nodes.count - 1; node >= 0; node--) {
    let m = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    if (children[node] > 0) {
      for (let child = first[node], last = child + children[node]; child < last; child++) {
        m += mass[child];
        x += comX[child] * mass[child];
        y += comY[child] * mass[child];
        z += comZ[child] * mass[child];
      }
    } else {
      for (let n = start[node]; n < end[node]; n++) {
        if (sorted[n] === 0) continue;
        m += sorted[n];
        x += sortedX[n] * sorted[n];
        y += sortedY[n] * sorted[n];
        z += sortedZ[n] * sorted[n];
      }
    }
    mass[node] = m;
    comX[node] = m > 0 ? x / m : 0;
    comY[node] = m > 0 ? y / m : 0;
    comZ[node] = m > 0 ? z / m : 0;
    width[node] = Math.max(
      2 * half[node],
      maxX[node] - minX[node],
      maxY[node] - minY[node],
      maxZ[node] - minZ[node]
    );
  }
}

// Workers only need the populated tree. Entity handles and refit bookkeeping stay local.
export function gravitySources({ tree, nodes, masses }: GravityTree) {
  const { sortedX, sortedY, sortedZ } = tree;
  const { first, children, start, end, count } = tree.nodes;
  return {
    sortedX,
    sortedY,
    sortedZ,
    first,
    children,
    start,
    end,
    count,
    nodes,
    sorted: masses.sorted,
  };
}

/** Sums the potential of every mass at a point, in units where G is 1, opened like pullAt. */
export function potentialAt(
  { tree, nodes, masses, stack }: GravityTree,
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number
) {
  const { first, children, start, end } = tree.nodes;
  const { mass, comX, comY, comZ, width } = nodes;
  const { sortedX, sortedY, sortedZ } = tree;
  const sorted = masses.sorted;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let potential = 0;
  let top = 0;
  if (tree.nodes.count > 0) stack[top++] = 0;

  while (top > 0) {
    const node = stack[--top];
    const dx = comX[node] - x;
    const dy = comY[node] - y;
    const dz = comZ[node] - z;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (width[node] * width[node] > opening2 * r2) {
      if (children[node] > 0) {
        for (let child = first[node], last = child + children[node]; child < last; child++) {
          if (mass[child] > 0) stack[top++] = child;
        }
        continue;
      }
      for (let n = start[node]; n < end[node]; n++) {
        const m = sorted[n];
        if (m === 0) continue;
        const ex = sortedX[n] - x;
        const ey = sortedY[n] - y;
        const ez = sortedZ[n] - z;
        potential -= m / Math.sqrt(ex * ex + ey * ey + ez * ez + softening2);
      }
      continue;
    }
    potential -= mass[node] / Math.sqrt(r2 + softening2);
  }
  return potential;
}
