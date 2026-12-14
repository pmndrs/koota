import {
  type Columns,
  type ConfigurableTrait,
  type Entity,
  getEntityId,
  type ReadonlyColumns,
  type Table,
  type Trait,
  type World,
} from 'koota';
import type { Position } from '../bodies/traits';
import { doubles, indices } from '../workers/buffers';
import { OctreeNode, SpatialOrder, TreePoints } from './traits';

// An octree over points, the index gas and gravity both search. Each node is a cube split into
// eight, and only the parts that hold points become children, until a leaf holds a few points.
// The points are copied in the order of the leaves, so a node's points lie in a row and a leaf
// reads them together. Each node also keeps the box its points fill. Building costs n log n.
// Between builds the points keep their leaves as they move and the boxes are refit to them in one
// pass, which stays exact as the boxes loosen.

export function treeOf<T extends Trait & ConfigurableTrait>(world: World, entity: Entity, Node: T) {
  return {
    world,
    entity,
    Node,
    pool: world.query(OctreeNode, Node),
    points: entity.get(TreePoints)!,
    spatial: entity.get(SpatialOrder)!,
  };
}

type Tree = ReturnType<typeof treeOf>;

/** Size the point buffers for the next walk and forget rows past the new count. */
export function resizeTree({ points, spatial }: Tree, count: number) {
  if (points.entities.length > count) points.entities.length = count;
  if (points.count !== count) spatial.needsRows = true;
  points.count = count;
  if (points.x.length >= count) return;
  spatial.needsBuild = true;
  const size = Math.max(count, 1024, points.x.length * 2);
  points.x = doubles(size);
  points.y = doubles(size);
  points.z = doubles(size);
  spatial.order = indices(size);
  spatial.spatialRows = new Int32Array(size);
  spatial.tableOffsets = new Int32Array(size);
  spatial.cursors = new Int32Array(size);
  spatial.sortedX = doubles(size);
  spatial.sortedY = doubles(size);
  spatial.sortedZ = doubles(size);
}

/** Copy a table's live values into the same span of a per-point buffer. */
export function copyColumn(
  { count, offset }: Table,
  source: { subarray(start: number, end: number): ArrayLike<number> },
  target: Float64Array
) {
  target.set(source.subarray(0, count), offset);
}

/**
 * Positions change every step. Repair the link from a leaf to its row only when a different
 * entity occupies that row. Check the full handle since a new entity can reuse an id.
 */
export function addPoints(
  { points, spatial }: Tree,
  { x, y, z }: ReadonlyColumns<typeof Position>,
  table: Table
) {
  copyColumn(table, x, points.x);
  copyColumn(table, y, points.y);
  copyColumn(table, z, points.z);
  const { entities, count, offset } = table;
  const { places, built, order, tableOffsets } = spatial;
  spatial.cursors[offset] = offset;
  for (let row = 0; row < count; row++) {
    const i = offset + row;
    const entity = entities[row];
    if (points.entities[i] === entity && tableOffsets[i] === offset) continue;
    spatial.needsRows = true;
    tableOffsets[i] = offset;
    points.entities[i] = entity;
    if (spatial.needsBuild) continue;
    const n = places[getEntityId(entity)];
    if (built[n] === entity) order[n] = i;
    else spatial.needsBuild = true;
  }
}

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
  tree: Tree & { nodes: Columns<typeof OctreeNode>; capacity: number },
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
    spatial: { order },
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
  const first = tree.spatial.nodeCount;
  let children = 0;
  for (let part = 0; part < 8; part++) if (bounds[b + part + 1] > bounds[b + part]) children++;
  if (first + children > tree.capacity) return false;
  nodes.first[node] = first;
  nodes.children[node] = children;
  tree.spatial.nodeCount += children;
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

/**
 * Each kind of node owns one table. Append rows only, so a child index stays valid until
 * the next build. Only the first nodeCount rows participate in a search.
 */
export function buildTree(tree: Tree, leafSize: number) {
  const { world, Node, points, spatial } = tree;
  const { count, x, y, z } = points;
  const { order } = spatial;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, x[i]);
    minY = Math.min(minY, y[i]);
    minZ = Math.min(minZ, z[i]);
    maxX = Math.max(maxX, x[i]);
    maxY = Math.max(maxY, y[i]);
    maxZ = Math.max(maxZ, z[i]);
  }
  spatial.nodeCount = 0;
  if (count > 0) {
    const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2 + 1;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const pool = tree.pool.select(OctreeNode);
    // Estimate a third of a leaf's capacity per node, including internal nodes.
    const estimate = Math.max(1, (3 * count) / leafSize);
    let capacity = Math.max(pool.length, 2 ** Math.ceil(Math.log2(estimate)));
    // Spawns are deferred inside eachTable. Grow between visits and retry from table order.
    while (true) {
      for (let i = pool.length; i < capacity; i++) world.spawn(OctreeNode, Node);
      if (pool.length !== capacity) throw new Error('Build the octree outside a deferred walk');
      let fits = false;
      pool.eachTable((nodes, table) => {
        if (table.count !== capacity) throw new Error('Octree nodes must share one table');
        for (let i = 0; i < count; i++) order[i] = i;
        spatial.nodeCount = 1;
        fits = buildNode({ ...tree, nodes, capacity }, 0, 0, count, cx, cy, cz, half, leafSize, 0);
      });
      if (fits) break;
      capacity *= 2;
    }
  }

  spatial.builtCount = count;
  spatial.built.length = count;
  for (let n = 0; n < count; n++) {
    const entity = points.entities[order[n]];
    spatial.built[n] = entity;
    const id = getEntityId(entity);
    if (id >= spatial.places.length) {
      const places = new Int32Array(Math.max(1024, id * 2));
      places.set(spatial.places);
      spatial.places = places;
    }
    spatial.places[id] = n;
  }
  spatial.needsBuild = false;
  spatial.needsRows = true;
}

/** Fits the boxes to the points in their leaves. A new point needs a build. */
export function refitTree({ points, spatial }: Tree, nodes: Columns<typeof OctreeNode>) {
  const { order, sortedX, sortedY, sortedZ, built } = spatial;
  const { entities } = points;
  const { start, end, first, children, minX, minY, minZ, maxX, maxY, maxZ } = nodes;
  // Children come after their parent, so walking backward finishes them first. A node whose
  // points all left keeps an empty box, which no search enters
  for (let node = spatial.nodeCount - 1; node >= 0; node--) {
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
        const i = order[n];
        if (i < 0 || entities[i] !== built[n]) {
          order[n] = -1;
          sortedX[n] = sortedY[n] = sortedZ[n] = NaN;
          continue;
        }
        sortedX[n] = points.x[i];
        sortedY[n] = points.y[i];
        sortedZ[n] = points.z[i];
        x0 = Math.min(x0, sortedX[n]);
        y0 = Math.min(y0, sortedY[n]);
        z0 = Math.min(z0, sortedZ[n]);
        x1 = Math.max(x1, sortedX[n]);
        y1 = Math.max(y1, sortedY[n]);
        z1 = Math.max(z1, sortedZ[n]);
      }
    }
    minX[node] = x0;
    minY[node] = y0;
    minZ[node] = z0;
    maxX[node] = x1;
    maxY[node] = y1;
    maxZ[node] = z1;
  }

  // Nearby targets search many of the same nodes. Keep their order across refits until the
  // leaves or table rows change, skipping any points that left the tree.
  if (spatial.needsRows) {
    const { tableOffsets, spatialRows, cursors } = spatial;
    for (let n = 0; n < spatial.builtCount; n++) {
      const i = order[n];
      if (i < 0) continue;
      const offset = tableOffsets[i];
      spatialRows[cursors[offset]++] = i - offset;
    }
    spatial.needsRows = false;
  }
}
