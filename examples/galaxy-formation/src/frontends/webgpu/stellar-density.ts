import { R, type World } from 'koota';
import { Position } from '../../bodies/traits';
import { Star } from '../../stars/traits';

// One-kiloparsec cells across the central 64 kpc. Beyond the grid use the same maximum
// width as in the sparse outskirts. Deposit and read with matching trilinear weights.
const SIDE = 64;
let grid: Float32Array;

function density(x: number, y: number, z: number, deposit?: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const dx = x - ix;
  const dy = y - iy;
  const dz = z - iz;
  let sum = 0;
  for (let k = 0; k <= 1; k++) {
    const plane = iz + k + SIDE / 2;
    if (plane < 0 || plane >= SIDE) continue;
    const wz = k ? dz : 1 - dz;
    for (let j = 0; j <= 1; j++) {
      const row = iy + j + SIDE / 2;
      if (row < 0 || row >= SIDE) continue;
      const weight = wz * (j ? dy : 1 - dy);
      const start = (plane * SIDE + row) * SIDE;
      for (let i = 0; i <= 1; i++) {
        const column = ix + i + SIDE / 2;
        if (column < 0 || column >= SIDE) continue;
        const w = weight * (i ? dx : 1 - dx);
        if (deposit !== undefined) grid[start + column] += w * deposit;
        else sum += w * grid[start + column];
      }
    }
  }
  return sum;
}

export function measureStars(world: World) {
  const stars = world.query(Star, Position);
  if (stars.length === 0) return;
  grid ??= new Float32Array(SIDE ** 3);
  grid.fill(0);
  stars.select(R(Position, Star)).eachTable(({ x, y, z }, { age }, { count }) => {
    for (let i = 0; i < count; i++) {
      // A new population takes one Myr to narrow the spread of its neighbors.
      const t = Math.min(age[i], 1);
      density(x[i], y[i], z[i], t * t * (3 - 2 * t));
    }
  });
}

/**
 * Approximate the distance to the 16th neighbor from the local number density and use it as
 * the Gaussian full width at half maximum, following Torrey et al. 2015. Limit the extent of
 * isolated particles so a lone star population cannot paint a whole galaxy.
 */
export function stellarWidth(x: number, y: number, z: number) {
  const count = density(x, y, z);
  const radius = Math.cbrt((3 * 16) / (4 * Math.PI * count));
  return Math.min(radius, 1.5) / 2.355;
}
