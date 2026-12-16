import type { Columns, TraitRecord } from 'koota';
import type { Positions, TreePool } from './pool';
import { OctreeNode, PointOrder, type Tree, TreePoint } from './traits';

// An octree over points, the index gas and gravity both search. Each node is a cube split into
// eight, and only the parts that hold points become children, until a leaf holds a few points.
// The points are copied in the order of the leaves, so a node's points lie in a row and a leaf
// reads them together. Each node also keeps the box its points fill. Building costs n log n.
// Between builds the points keep their leaves as they move and the boxes are refit to them in one
// pass, which stays exact as the boxes loosen.

type Branches = {
  state: TraitRecord<typeof Tree>;
  points: Columns<typeof TreePoint>;
  order: Int32Array;
  nodes: Columns<typeof OctreeNode>;
  capacity: number;
};

// Moves the points from lo to hi whose key is below a split before the others, and returns where
// the others start
function partition(order: Int32Array, key: Float64Array, lo: number, hi: number, split: number) {
  let i = lo;
  let j = hi - 1;
  while (true) {
    while (i <= j && key[order[i]] < split) i++;
    while (i <= j && key[order[j]] >= split) j--;
    if (i >= j) return i;
    const swap = order[i];
    order[i++] = order[j];
    order[j--] = swap;
  }
}

// The bounds of the eight parts of a node's points while it is split, nine for each depth
const bounds = new Int32Array(9 * 25);

function buildNode(
  tree: Branches,
  node: number,
  lo: number,
  hi: number,
  cx: number,
  cy: number,
  cz: number,
  half: number,
  leafSize: number,
  depth: number
): boolean {
  const {
    nodes,
    order,
    points: { x, y, z },
  } = tree;
  nodes.start[node] = lo;
  nodes.end[node] = hi;
  nodes.half[node] = half;
  nodes.children[node] = 0;
  // Past this depth points share a leaf, which stops coincident points from splitting forever
  if (hi - lo <= leafSize || depth >= 24) return true;

  // Splits across x, then each half across y, then each quarter across z
  const b = depth * 9;
  bounds[b] = lo;
  bounds[b + 8] = hi;
  bounds[b + 4] = partition(order, x, lo, hi, cx);
  bounds[b + 2] = partition(order, y, lo, bounds[b + 4], cy);
  bounds[b + 6] = partition(order, y, bounds[b + 4], hi, cy);
  for (let part = 1; part < 8; part += 2) {
    bounds[b + part] = partition(order, z, bounds[b + part - 1], bounds[b + part + 1], cz);
  }

  // The children take a run of nodes together, then each builds its own children after them
  const first = tree.state.nodeCount;
  let children = 0;
  for (let part = 0; part < 8; part++) if (bounds[b + part + 1] > bounds[b + part]) children++;
  if (first + children > tree.capacity) return false;
  nodes.first[node] = first;
  nodes.children[node] = children;
  tree.state.nodeCount += children;
  const quarter = half / 2;
  let child = first;
  for (let part = 0; part < 8; part++) {
    const from = bounds[b + part];
    const to = bounds[b + part + 1];
    if (to === from) continue;
    const fits = buildNode(
      tree,
      child++,
      from,
      to,
      cx + (part & 4 ? quarter : -quarter),
      cy + (part & 2 ? quarter : -quarter),
      cz + (part & 1 ? quarter : -quarter),
      quarter,
      leafSize,
      depth + 1
    );
    if (!fits) return false;
  }
  return true;
}

/** Split the input positions in table order. Only the permutation moves during the build. */
export function buildTree(tree: TreePool, state: TraitRecord<typeof Tree>, sources: Positions) {
  const { count } = state;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [{ x, y, z }, table] of tree.points.select(TreePoint).tables()) {
    if (table.count !== tree.points.length) throw new Error('Tree points must share one table');
    for (const [position, { count }, offset] of sources.tables()) {
      x.set(position.x.subarray(0, count), offset);
      y.set(position.y.subarray(0, count), offset);
      z.set(position.z.subarray(0, count), offset);
    }
    for (let i = 0; i < count; i++) {
      minX = Math.min(minX, x[i]);
      minY = Math.min(minY, y[i]);
      minZ = Math.min(minZ, z[i]);
      maxX = Math.max(maxX, x[i]);
      maxY = Math.max(maxY, y[i]);
      maxZ = Math.max(maxZ, z[i]);
    }
  }
  const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2 + 1;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const { leafSize } = tree;
  // Estimate a third of a leaf's capacity per node, including internal nodes.
  const estimate = Math.max(1, (3 * count) / leafSize);
  let capacity = Math.max(tree.nodes.length, 2 ** Math.ceil(Math.log2(estimate)));
  // A spawn replaces the columns a build holds. Retry from table order after growing the node pool.
  while (true) {
    tree.reserveNodes(capacity);
    let fits = false;
    const pointTables = tree.points.select(TreePoint, PointOrder).tables();
    for (const [points, { sourceIndex: index }] of pointTables) {
      for (const [nodes, table] of tree.nodes.select(OctreeNode).tables()) {
        if (table.count !== capacity) throw new Error('Octree nodes must share one table');
        for (let i = 0; i < count; i++) index[i] = i;
        state.nodeCount = 1;
        fits = buildNode(
          { state, points, order: index, nodes, capacity },
          0,
          0,
          count,
          cx,
          cy,
          cz,
          half,
          leafSize,
          0
        );
      }
    }
    if (fits) break;
    capacity *= 2;
  }
}

type Bounds = Pick<Columns<typeof OctreeNode>, 'minX' | 'minY' | 'minZ' | 'maxX' | 'maxY' | 'maxZ'>;

/** Fit each box to its points or to the spheres they cover when radii are supplied. */
export function fitBounds(
  state: TraitRecord<typeof Tree>,
  points: Columns<typeof TreePoint>,
  order: Columns<typeof PointOrder>,
  nodes: Columns<typeof OctreeNode>,
  bounds: Bounds = nodes,
  radii?: Float64Array
) {
  const { start, end, first, children } = nodes;
  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
  // Children come after their parent, so walking backward finishes them first. A node whose
  // points all left keeps an empty box, which no search enters
  for (let node = state.nodeCount - 1; node >= 0; node--) {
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
        if (order.sourceIndex[n] < 0) continue;
        const radius = radii ? radii[n] : 0;
        x0 = Math.min(x0, points.x[n] - radius);
        y0 = Math.min(y0, points.y[n] - radius);
        z0 = Math.min(z0, points.z[n] - radius);
        x1 = Math.max(x1, points.x[n] + radius);
        y1 = Math.max(y1, points.y[n] + radius);
        z1 = Math.max(z1, points.z[n] + radius);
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
