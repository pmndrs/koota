import type { ReadonlyColumns, Table } from 'koota';
import type { Mass, Position } from '../bodies/traits';
import { addPoints, buildTree, createTree, refitTree, resizeTree } from '../space/tree';

// Barnes-Hut gravity over an octree of the bodies. Every node keeps the total mass and center of
// mass of the bodies under it, so a node far enough away pulls like a single body, and a step
// costs about n log n instead of the n squared of summing every pair.

export function createGravityTree() {
  const masses = {
    // By the order bodies were added, then by their place in the leaves
    added: new Float64Array(0),
    sorted: new Float64Array(0),
  };
  const nodes = {
    mass: new Float64Array(0),
    comX: new Float64Array(0),
    comY: new Float64Array(0),
    comZ: new Float64Array(0),
    // The node's cube width, or the widest side of its box once its bodies move past the cube, for
    // the opening test
    width: new Float64Array(0),
  };

  // Nodes still to visit while summing the pull on a body
  const stack = new Int32Array(256);
  return { tree: createTree(), masses, nodes, stack };
}

type GravityTree = ReturnType<typeof createGravityTree>;

/** Empties the tree for a number of bodies, which addBodies then fills. */
export function resizeBodies({ tree, masses, nodes }: GravityTree, count: number) {
  resizeTree(tree, count);
  if (masses.added.length >= tree.x.length) return;
  const size = tree.x.length;
  masses.added = new Float64Array(size);
  masses.sorted = new Float64Array(size);
  for (const key of ['mass', 'comX', 'comY', 'comZ', 'width'] as const) {
    nodes[key] = new Float64Array(size);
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
  const { count, offset } = table;
  for (let row = 0; row < count; row++) masses.added[offset + row] = mass.value[row];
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

/**
 * Sums the pull of every mass on a point, in units where G is 1. A node is taken whole when its
 * width over its distance is under the opening angle, the Barnes & Hut 1986 criterion, and a leaf
 * that is not sums its bodies one by one. A body sits at no distance from itself, so its own pull
 * comes to nothing.
 */
export function pullAt(
  { tree, nodes, masses, stack }: GravityTree,
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number,
  out: { x: number; y: number; z: number }
) {
  const { first, children, start, end } = tree.nodes;
  const { mass, comX, comY, comZ, width } = nodes;
  const { sortedX, sortedY, sortedZ } = tree;
  const sorted = masses.sorted;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let ax = 0;
  let ay = 0;
  let az = 0;
  let top = 0;
  if (tree.nodes.count > 0) stack[top++] = 0;

  while (top > 0) {
    const node = stack[--top];
    let dx = comX[node] - x;
    let dy = comY[node] - y;
    let dz = comZ[node] - z;
    let r2 = dx * dx + dy * dy + dz * dz;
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
        dx = sortedX[n] - x;
        dy = sortedY[n] - y;
        dz = sortedZ[n] - z;
        r2 = dx * dx + dy * dy + dz * dz + softening2;
        const strength = m / (r2 * Math.sqrt(r2));
        ax += dx * strength;
        ay += dy * strength;
        az += dz * strength;
      }
      continue;
    }

    r2 += softening2;
    const strength = mass[node] / (r2 * Math.sqrt(r2));
    ax += dx * strength;
    ay += dy * strength;
    az += dz * strength;
  }

  out.x = ax;
  out.y = ay;
  out.z = az;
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
