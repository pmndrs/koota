// A Barnes-Hut octree over point masses. Each node is a cube. A leaf holds one mass, or several
// once the tree is too deep to split them further. Every node keeps the total mass and the center
// of mass of what is under it, so a node far enough away pulls like a single body. A step then
// costs about n log n instead of the n squared of summing every pair.

const tree = {
  count: 0,
  capacity: 0,
  centerX: new Float64Array(0),
  centerY: new Float64Array(0),
  centerZ: new Float64Array(0),
  half: new Float64Array(0),
  mass: new Float64Array(0),
  // Mass weighted position sums while building, the center of mass once finished
  comX: new Float64Array(0),
  comY: new Float64Array(0),
  comZ: new Float64Array(0),
  // The first of a node's eight children, or -1 for a leaf
  first: new Int32Array(0),
};

// Nodes still to visit while summing the pull on a body
const stack = new Int32Array(1024);

function resized<A extends Float64Array | Int32Array>(from: A, to: A) {
  to.set(from);
  return to;
}

function grow(capacity: number) {
  tree.centerX = resized(tree.centerX, new Float64Array(capacity));
  tree.centerY = resized(tree.centerY, new Float64Array(capacity));
  tree.centerZ = resized(tree.centerZ, new Float64Array(capacity));
  tree.half = resized(tree.half, new Float64Array(capacity));
  tree.mass = resized(tree.mass, new Float64Array(capacity));
  tree.comX = resized(tree.comX, new Float64Array(capacity));
  tree.comY = resized(tree.comY, new Float64Array(capacity));
  tree.comZ = resized(tree.comZ, new Float64Array(capacity));
  tree.first = resized(tree.first, new Int32Array(capacity));
  tree.capacity = capacity;
}

function clearNode(node: number, x: number, y: number, z: number, half: number) {
  tree.centerX[node] = x;
  tree.centerY[node] = y;
  tree.centerZ[node] = z;
  tree.half[node] = half;
  tree.mass[node] = 0;
  tree.comX[node] = 0;
  tree.comY[node] = 0;
  tree.comZ[node] = 0;
  tree.first[node] = -1;
}

function split(node: number) {
  if (tree.count + 8 > tree.capacity) grow(tree.capacity * 2);
  const first = tree.count;
  const half = tree.half[node] / 2;
  for (let octant = 0; octant < 8; octant++) {
    clearNode(
      first + octant,
      tree.centerX[node] + (octant & 1 ? half : -half),
      tree.centerY[node] + (octant & 2 ? half : -half),
      tree.centerZ[node] + (octant & 4 ? half : -half),
      half
    );
  }
  tree.first[node] = first;
  tree.count += 8;
}

function octantOf(node: number, x: number, y: number, z: number) {
  return (
    (x >= tree.centerX[node] ? 1 : 0) |
    (y >= tree.centerY[node] ? 2 : 0) |
    (z >= tree.centerZ[node] ? 4 : 0)
  );
}

function addMass(node: number, x: number, y: number, z: number, mass: number) {
  tree.mass[node] += mass;
  tree.comX[node] += x * mass;
  tree.comY[node] += y * mass;
  tree.comZ[node] += z * mass;
}

/** Empties the tree and sizes its root to hold the box given. */
export function resetOctree(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  bodies: number
) {
  if (tree.capacity < bodies * 4) grow(Math.max(1024, bodies * 4));
  const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2 + 1;
  clearNode(0, (minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, half);
  tree.count = 1;
}

export function insertBody(x: number, y: number, z: number, mass: number) {
  let node = 0;
  let depth = 0;
  while (true) {
    if (tree.first[node] >= 0) {
      addMass(node, x, y, z, mass);
      node = tree.first[node] + octantOf(node, x, y, z);
      depth++;
      continue;
    }

    // Past this depth bodies share a leaf, which stops coincident bodies from splitting forever
    if (tree.mass[node] === 0 || depth >= 24) {
      addMass(node, x, y, z, mass);
      return;
    }

    // An occupied leaf splits and hands its body down, then the new body goes on down too
    const held = tree.mass[node];
    const heldX = tree.comX[node] / held;
    const heldY = tree.comY[node] / held;
    const heldZ = tree.comZ[node] / held;
    split(node);
    addMass(tree.first[node] + octantOf(node, heldX, heldY, heldZ), heldX, heldY, heldZ, held);
  }
}

/** Turns the position sums into centers of mass once every body is in. */
export function finishOctree() {
  const { mass, comX, comY, comZ } = tree;
  for (let node = 0; node < tree.count; node++) {
    const m = mass[node];
    if (m === 0) continue;
    comX[node] /= m;
    comY[node] /= m;
    comZ[node] /= m;
  }
}

/**
 * Sums the pull of every mass on a point, in units where G is 1. A node is taken whole when its
 * width over its distance is under the opening angle. A body's own leaf sits at no distance from
 * it, so its own pull comes to nothing.
 */
export function pullAt(
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number,
  out: { x: number; y: number; z: number }
) {
  const { first, mass, comX, comY, comZ, half } = tree;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let ax = 0;
  let ay = 0;
  let az = 0;
  let top = 0;
  stack[top++] = 0;

  while (top > 0) {
    const node = stack[--top];
    const dx = comX[node] - x;
    const dy = comY[node] - y;
    const dz = comZ[node] - z;
    const distance2 = dx * dx + dy * dy + dz * dz;
    const child = first[node];

    if (child >= 0) {
      const width = 2 * half[node];
      if (width * width > opening2 * distance2) {
        for (let octant = 0; octant < 8; octant++) {
          if (mass[child + octant] > 0) stack[top++] = child + octant;
        }
        continue;
      }
    }

    const r2 = distance2 + softening2;
    const strength = mass[node] / (r2 * Math.sqrt(r2));
    ax += dx * strength;
    ay += dy * strength;
    az += dz * strength;
  }

  out.x = ax;
  out.y = ay;
  out.z = az;
}
