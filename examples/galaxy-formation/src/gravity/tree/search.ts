import type { Columns } from 'koota';
import type { OctreeNode } from '../../space/traits';
import type { GravityTree } from './build';
import type { GravityNode } from './traits';

export type GravityView = GravityTree & {
  nodes: Columns<typeof OctreeNode>;
  field: Columns<typeof GravityNode>;
};

export function withGravityNodes(tree: GravityTree, visit: (view: GravityView) => void) {
  if (tree.spatial.nodeCount === 0) return;
  tree.pool.eachTable((nodes, field, table) => {
    if (table.count !== tree.pool.length) throw new Error('Octree nodes must share one table');
    visit({ ...tree, nodes, field });
  });
}

// Workers only need the populated tree. Entity handles and refit bookkeeping stay local.
export function gravitySources({ spatial, nodes, field, masses }: GravityView) {
  const { sortedX, sortedY, sortedZ } = spatial;
  const { first, children, start, end } = nodes;
  return {
    sortedX,
    sortedY,
    sortedZ,
    first,
    children,
    start,
    end,
    count: spatial.nodeCount,
    nodes: field,
    sorted: masses.sorted,
  };
}

// A private traversal stack per thread.
const stack = new Int32Array(256);

/**
 * Sums the pull of every mass on a point, in units where G is 1. A node is taken whole when its
 * width over its distance is under the opening angle, the Barnes & Hut 1986 criterion, and a leaf
 * that is not sums its bodies one by one. A body sits at no distance from itself, so its own pull
 * comes to nothing.
 */
export function pullAt(
  {
    sortedX,
    sortedY,
    sortedZ,
    first,
    children,
    start,
    end,
    count,
    nodes,
    sorted,
  }: ReturnType<typeof gravitySources>,
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number,
  out: { x: number; y: number; z: number }
) {
  const { mass, comX, comY, comZ, width } = nodes;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let ax = 0;
  let ay = 0;
  let az = 0;
  let top = 0;
  if (count > 0) stack[top++] = 0;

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
  { spatial, nodes, field, masses }: GravityView,
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number
) {
  const { first, children, start, end } = nodes;
  const { mass, comX, comY, comZ, width } = field;
  const { sortedX, sortedY, sortedZ } = spatial;
  const sorted = masses.sorted;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let potential = 0;
  let top = 0;
  if (spatial.nodeCount > 0) stack[top++] = 0;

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
