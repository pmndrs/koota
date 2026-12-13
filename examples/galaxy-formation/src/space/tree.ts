import { type Entity, getEntityId } from 'koota';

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
    x: new Float64Array(0),
    y: new Float64Array(0),
    z: new Float64Array(0),
    // The points in the order of the leaves. Order maps a place there back to the point added, or
    // is -1 for a point whose entity left since the build, which then lies nowhere
    order: new Int32Array(0),
    sortedX: new Float64Array(0),
    sortedY: new Float64Array(0),
    sortedZ: new Float64Array(0),
    // The entity at each place as of the build, and the place of each entity by its id
    builtCount: 0,
    built: [] as Entity[],
    places: new Int32Array(0),
    nodes: {
      count: 0,
      // A node's points are at places start to end, and its children are the count of nodes
      // from first on, none for a leaf
      start: new Int32Array(0),
      end: new Int32Array(0),
      first: new Int32Array(0),
      children: new Int32Array(0),
      // Half the width of the node's cube
      half: new Float64Array(0),
      // The box the node's points fill
      minX: new Float64Array(0),
      minY: new Float64Array(0),
      minZ: new Float64Array(0),
      maxX: new Float64Array(0),
      maxY: new Float64Array(0),
      maxZ: new Float64Array(0),
    },
  };
}

/** Sizes the tree for a number of points and empties it for the caller to add them. */
export function resizeTree(tree: Tree, count: number) {
  tree.count = 0;
  if (tree.x.length >= count) return;
  const size = Math.max(count, 1024) * 2;
  tree.x = new Float64Array(size);
  tree.y = new Float64Array(size);
  tree.z = new Float64Array(size);
  tree.order = new Int32Array(size);
  tree.sortedX = new Float64Array(size);
  tree.sortedY = new Float64Array(size);
  tree.sortedZ = new Float64Array(size);
  const { nodes } = tree;
  for (const key of ['start', 'end', 'first', 'children'] as const) {
    nodes[key] = new Int32Array(size);
  }
  for (const key of ['half', 'minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'] as const) {
    nodes[key] = new Float64Array(size);
  }
}

/**
 * Adds the first count rows of a table's columns as points for the next build or refit, and
 * returns the index of the first among the points added. The rest follow it in row order.
 */
export function addPoints(
  tree: Tree,
  entities: readonly Entity[],
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  z: ArrayLike<number>,
  count: number
) {
  const at = tree.count;
  for (let row = 0; row < count; row++) {
    tree.entities[at + row] = entities[row];
    tree.x[at + row] = x[row];
    tree.y[at + row] = y[row];
    tree.z[at + row] = z[row];
  }
  tree.count += count;
  return at;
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
  refitTree(tree);
}

/**
 * Moves each point to where it was added this time, keeping its place, and fits the boxes to
 * them. Returns false when a point is new to the tree, which then needs a build.
 */
export function refitTree(tree: Tree) {
  const { count, entities, order, places, built, builtCount, sortedX, sortedY, sortedZ } = tree;
  order.fill(-1, 0, builtCount);
  for (let i = 0; i < count; i++) {
    const entity = entities[i];
    const id = getEntityId(entity);
    if (id >= places.length) return false;
    const n = places[id];
    if (n >= builtCount || built[n] !== entity) return false;
    order[n] = i;
    sortedX[n] = tree.x[i];
    sortedY[n] = tree.y[i];
    sortedZ[n] = tree.z[i];
  }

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
        if (order[n] < 0) {
          sortedX[n] = sortedY[n] = sortedZ[n] = NaN;
          continue;
        }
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
  return true;
}
