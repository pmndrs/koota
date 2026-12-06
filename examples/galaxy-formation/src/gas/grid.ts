// Gas particles copied into the cells of a spatial hash, so each finds its neighbors without
// walking every other particle. Cells are hashed into a fixed table, so far apart cells can share
// a bucket and every candidate is checked by distance.

const BUCKETS = 1 << 16;

export const grid = {
  count: 0,
  cellSize: 1,
  // Copies of the particles, sorted by bucket once the grid is built
  x: new Float64Array(0),
  y: new Float64Array(0),
  z: new Float64Array(0),
  vx: new Float64Array(0),
  vy: new Float64Array(0),
  vz: new Float64Array(0),
  // Where each bucket's particles start in the sorted copies, with the count at the end
  start: new Int32Array(BUCKETS + 1),
  // The particles as they were added, with their buckets
  addedX: new Float64Array(0),
  addedY: new Float64Array(0),
  addedZ: new Float64Array(0),
  addedVx: new Float64Array(0),
  addedVy: new Float64Array(0),
  addedVz: new Float64Array(0),
  bucket: new Int32Array(0),
};

export function bucketOf(cellX: number, cellY: number, cellZ: number) {
  return (
    (Math.imul(cellX, 73856093) ^ Math.imul(cellY, 19349663) ^ Math.imul(cellZ, 83492791)) &
    (BUCKETS - 1)
  );
}

export function beginGrid(cellSize: number, capacity: number) {
  grid.count = 0;
  grid.cellSize = cellSize;
  if (grid.x.length >= capacity) return;
  const size = Math.max(capacity, grid.x.length * 2);
  grid.x = new Float64Array(size);
  grid.y = new Float64Array(size);
  grid.z = new Float64Array(size);
  grid.vx = new Float64Array(size);
  grid.vy = new Float64Array(size);
  grid.vz = new Float64Array(size);
  grid.addedX = new Float64Array(size);
  grid.addedY = new Float64Array(size);
  grid.addedZ = new Float64Array(size);
  grid.addedVx = new Float64Array(size);
  grid.addedVy = new Float64Array(size);
  grid.addedVz = new Float64Array(size);
  grid.bucket = new Int32Array(size);
}

export function addToGrid(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
  const i = grid.count++;
  const size = grid.cellSize;
  grid.addedX[i] = x;
  grid.addedY[i] = y;
  grid.addedZ[i] = z;
  grid.addedVx[i] = vx;
  grid.addedVy[i] = vy;
  grid.addedVz[i] = vz;
  grid.bucket[i] = bucketOf(Math.floor(x / size), Math.floor(y / size), Math.floor(z / size));
}

/** Sorts the added particles by bucket with a counting sort. A bucket spans start[b] to start[b + 1]. */
export function endGrid() {
  const { start, bucket, count } = grid;
  start.fill(0);
  for (let i = 0; i < count; i++) start[bucket[i]]++;
  // Each bucket's count becomes where it ends
  for (let b = 1; b < BUCKETS; b++) start[b] += start[b - 1];
  start[BUCKETS] = count;

  // Fill each bucket from its end, which moves its start back to where it begins
  for (let i = count - 1; i >= 0; i--) {
    const at = --start[bucket[i]];
    grid.x[at] = grid.addedX[i];
    grid.y[at] = grid.addedY[i];
    grid.z[at] = grid.addedZ[i];
    grid.vx[at] = grid.addedVx[i];
    grid.vy[at] = grid.addedVy[i];
    grid.vz[at] = grid.addedVz[i];
  }
}
