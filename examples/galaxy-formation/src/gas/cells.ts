// A spatial hash over gas particles sorted by cell, so each finds its neighbors without walking
// every other particle. Cells are hashed into a fixed table, so far apart cells can share a
// bucket and every candidate is checked by distance. The table holds only where each bucket's run
// of particles starts in the sorted order. The particles' data stays on the entities.

export const BUCKETS = 1 << 16;

// A bucket spans start[b] to start[b + 1] in the sorted order
export const start = new Int32Array(BUCKETS + 1);

export function bucketOf(cellX: number, cellY: number, cellZ: number) {
  return (
    (Math.imul(cellX, 73856093) ^ Math.imul(cellY, 19349663) ^ Math.imul(cellZ, 83492791)) &
    (BUCKETS - 1)
  );
}

export function bucketAt(x: number, y: number, z: number, cellSize: number) {
  return bucketOf(Math.floor(x / cellSize), Math.floor(y / cellSize), Math.floor(z / cellSize));
}
