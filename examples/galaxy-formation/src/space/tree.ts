import { type Entity, getEntityId, type ReadonlyColumns, type Table } from 'koota';
import type { Position } from '../bodies/traits';
import { doubles, indices } from '../workers/buffers';

// An octree over points, the index gas and gravity both search. Each node is a cube split into
// eight, and only the parts that hold points become children, until a leaf holds a few points.
// The points are copied in the order of the leaves, so a node's points lie in a row and a leaf
// reads them together. Each node also keeps the box its points fill. Building costs n log n.
// Between builds the points keep their leaves as they move and the boxes are refit to them in one
// pass, which stays exact as the boxes loosen.

export type Tree = ReturnType<typeof createTree>;

export function createTree() {
  return {
    // The points as the caller adds them, with the entity each stands for
    count: 0,
    entities: [] as Entity[],
    x: doubles(0),
    y: doubles(0),
    z: doubles(0),
    // The points in the order of the leaves. Order maps a place there back to the point added, or
    // is -1 for a point whose entity left since the build, which then lies nowhere
    order: indices(0),
    sortedX: doubles(0),
    sortedY: doubles(0),
    sortedZ: doubles(0),
    // Each table's span holds its own row numbers in leaf order
    spatialRows: new Int32Array(0),
    tableOffsets: new Int32Array(0),
    cursors: new Int32Array(0),
    needsRows: true,
    needsBuild: true,
    // The entity at each place as of the build, and the place of each entity by its id
    builtCount: 0,
    built: [] as Entity[],
    places: new Int32Array(0),
    nodes: {
      count: 0,
      // A node's points are at places start to end, and its children are the count of nodes
      // from first on, none for a leaf
      start: indices(0),
      end: indices(0),
      first: indices(0),
      children: indices(0),
      // Half the width of the node's cube
      half: doubles(0),
      // The box the node's points fill
      minX: doubles(0),
      minY: doubles(0),
      minZ: doubles(0),
      maxX: doubles(0),
      maxY: doubles(0),
      maxZ: doubles(0),
    },
  };
}

/** Size the point buffers for the next walk and forget rows past the new count. */
export function resizeTree(tree: Tree, count: number) {
  if (tree.entities.length > count) tree.entities.length = count;
  if (tree.count !== count) tree.needsRows = true;
  tree.count = count;
  if (tree.x.length >= count) return;
  tree.needsBuild = true;
  const size = Math.max(count, 1024) * 2;
  tree.x = doubles(size);
  tree.y = doubles(size);
  tree.z = doubles(size);
  tree.order = indices(size);
  tree.spatialRows = new Int32Array(size);
  tree.tableOffsets = new Int32Array(size);
  tree.cursors = new Int32Array(size);
  tree.sortedX = doubles(size);
  tree.sortedY = doubles(size);
  tree.sortedZ = doubles(size);
  const { nodes } = tree;
  for (const key of ['start', 'end', 'first', 'children'] as const) {
    nodes[key] = indices(size);
  }
  for (const key of ['half', 'minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'] as const) {
    nodes[key] = doubles(size);
  }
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
export function addPoints(tree: Tree, { x, y, z }: ReadonlyColumns<typeof Position>, table: Table) {
  copyColumn(table, x, tree.x);
  copyColumn(table, y, tree.y);
  copyColumn(table, z, tree.z);
  const { entities, count, offset } = table;
  const { places, built, order, tableOffsets } = tree;
  tree.cursors[offset] = offset;
  for (let row = 0; row < count; row++) {
    const i = offset + row;
    const entity = entities[row];
    if (tree.entities[i] === entity && tableOffsets[i] === offset) continue;
    tree.needsRows = true;
    tableOffsets[i] = offset;
    tree.entities[i] = entity;
    if (tree.needsBuild) continue;
    const n = places[getEntityId(entity)];
    if (built[n] === entity) order[n] = i;
    else tree.needsBuild = true;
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
  tree: Tree,
  node: number,
  lo: number,
  hi: number,
  cx: number,
  cy: number,
  cz: number,
  half: number,
  leafSize: number,
  depth: number
) {
  const { nodes, order, x, y, z } = tree;
  nodes.start[node] = lo;
  nodes.end[node] = hi;
  nodes.half[node] = half;
  nodes.children[node] = 0;
  // Past this depth points share a leaf, which stops coincident points from splitting forever
  if (hi - lo <= leafSize || depth >= 24) return;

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
  const first = nodes.count;
  let children = 0;
  for (let part = 0; part < 8; part++) if (bounds[b + part + 1] > bounds[b + part]) children++;
  nodes.first[node] = first;
  nodes.children[node] = children;
  nodes.count += children;
  const quarter = half / 2;
  let child = first;
  for (let part = 0; part < 8; part++) {
    const from = bounds[b + part];
    const to = bounds[b + part + 1];
    if (to === from) continue;
    buildNode(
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
  }
}

/** Builds the tree from the points added, with a few points in each leaf. */
export function buildTree(tree: Tree, leafSize: number) {
  const { count, order, x, y, z } = tree;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    order[i] = i;
    minX = Math.min(minX, x[i]);
    minY = Math.min(minY, y[i]);
    minZ = Math.min(minZ, z[i]);
    maxX = Math.max(maxX, x[i]);
    maxY = Math.max(maxY, y[i]);
    maxZ = Math.max(maxZ, z[i]);
  }
  tree.nodes.count = 0;
  if (count > 0) {
    const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2 + 1;
    tree.nodes.count = 1;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    buildNode(tree, 0, 0, count, cx, cy, cz, half, leafSize, 0);
  }

  tree.builtCount = count;
  tree.built.length = count;
  for (let n = 0; n < count; n++) {
    const entity = tree.entities[order[n]];
    tree.built[n] = entity;
    const id = getEntityId(entity);
    if (id >= tree.places.length) {
      const places = new Int32Array(Math.max(1024, id * 2));
      places.set(tree.places);
      tree.places = places;
    }
    tree.places[id] = n;
  }
  tree.needsBuild = false;
  tree.needsRows = true;
  refitTree(tree);
}

/** Fits the boxes to the points in their leaves. A new point needs a build. */
export function refitTree(tree: Tree) {
  if (tree.needsBuild) return false;
  const { order, sortedX, sortedY, sortedZ, entities, built } = tree;
  const { start, end, first, children, minX, minY, minZ, maxX, maxY, maxZ } = tree.nodes;
  // Children come after their parent, so walking backward finishes them first. A node whose
  // points all left keeps an empty box, which no search enters
  for (let node = tree.nodes.count - 1; node >= 0; node--) {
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
        sortedX[n] = tree.x[i];
        sortedY[n] = tree.y[i];
        sortedZ[n] = tree.z[i];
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
  if (tree.needsRows) {
    const { tableOffsets, spatialRows, cursors } = tree;
    for (let n = 0; n < tree.builtCount; n++) {
      const i = order[n];
      if (i < 0) continue;
      const offset = tableOffsets[i];
      spatialRows[cursors[offset]++] = i - offset;
    }
    tree.needsRows = false;
  }
  return true;
}
