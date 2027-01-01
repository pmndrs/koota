import { Index, R, Self, type World } from 'koota';
import { Position, Velocity } from '../boids/traits';
import { NeighborGrid } from './traits';

export function buildNeighborGrid(world: World, radius: number) {
  const cellSize = Math.abs(radius) || 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  const grid = world.get(NeighborGrid)!;
  const { boids } = grid;
  const flock = world.query(Position, Velocity).select(R(Position), Self, Index);
  boids.resize(flock.length);
  const { entity, x, y, z, cell } = boids.columns;
  flock.each(({ value }, bird, row) => {
    entity[row] = bird;
    x[row] = value.$0;
    y[row] = value.$1;
    z[row] = value.$2;
    if (x[row] < minX) minX = x[row];
    if (x[row] > maxX) maxX = x[row];
    if (y[row] < minY) minY = y[row];
    if (y[row] > maxY) maxY = y[row];
    if (z[row] < minZ) minZ = z[row];
  });

  // Leave a one-cell border on every side for neighboring buckets.
  const left = Math.floor(minX / cellSize) - 1;
  const bottom = Math.floor(minY / cellSize) - 1;
  const width = Math.floor(maxX / cellSize) - left + 2;
  const back = Math.floor(minZ / cellSize) - 1;
  const layer = width * (Math.floor(maxY / cellSize) - bottom + 2);
  const cells: number[][] = [];
  for (let row = 0; row < boids.count; row++) {
    const cx = Math.floor(x[row] / cellSize) - left;
    const cy = Math.floor(y[row] / cellSize) - bottom;
    const cz = Math.floor(z[row] / cellSize) - back;
    cell[row] = cz * layer + cy * width + cx;
    cells[cell[row]] ??= [];
  }

  // Only occupied cells need a list. Insert candidates in flock order to break ties consistently.
  for (let row = 0; row < boids.count; row++) {
    const at = cell[row];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          cells[at + dz * layer + dy * width + dx]?.push(row);
        }
      }
    }
  }

  grid.cells = cells;
  grid.radius = radius;
  world.markChanged(NeighborGrid);
}
