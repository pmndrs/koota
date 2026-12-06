import type { World } from 'koota';
import { Position, Velocity, type VectorColumns } from '../bodies/traits';
import { Time } from '../shared';
import { COOLING, PRESSURE, SMOOTHING } from './config';
import { addToGrid, beginGrid, bucketOf, endGrid, grid } from './grid';
import { Gas } from './traits';

const step = { delta: 0 };
// The buckets one particle has read, so two cells that share a bucket are read once
const visited = new Int32Array(27);

function collect(position: VectorColumns, velocity: VectorColumns, row: number) {
  addToGrid(
    position.x[row],
    position.y[row],
    position.z[row],
    velocity.x[row],
    velocity.y[row],
    velocity.z[row]
  );
}

/**
 * Reads the gas around one particle. Nearby gas is weighted by how close it is, which gives the
 * density, the mean flow and the random motion about it. Cooling then pulls the particle's
 * velocity toward the mean flow. That takes away random motion but keeps the flow and its spin,
 * so cooled gas settles into a turning disk. Pressure pushes close particles apart.
 */
function interact(
  position: VectorColumns,
  velocity: VectorColumns,
  gas: { density: number[]; heat: number[] },
  row: number
) {
  const x = position.x[row];
  const y = position.y[row];
  const z = position.z[row];
  const h2 = SMOOTHING * SMOOTHING;
  const cellX = Math.floor(x / SMOOTHING);
  const cellY = Math.floor(y / SMOOTHING);
  const cellZ = Math.floor(z / SMOOTHING);

  let weight = 0;
  let flowX = 0;
  let flowY = 0;
  let flowZ = 0;
  let speed2 = 0;
  let pushX = 0;
  let pushY = 0;
  let pushZ = 0;
  let read = 0;

  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      for (let k = -1; k <= 1; k++) {
        const bucket = bucketOf(cellX + i, cellY + j, cellZ + k);
        let seen = false;
        for (let v = 0; v < read; v++) if (visited[v] === bucket) seen = true;
        if (seen) continue;
        visited[read++] = bucket;

        for (let n = grid.start[bucket], end = grid.start[bucket + 1]; n < end; n++) {
          const dx = grid.x[n] - x;
          const dy = grid.y[n] - y;
          const dz = grid.z[n] - z;
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2) continue;

          const closeness = 1 - r2 / h2;
          const w = closeness * closeness;
          const vx = grid.vx[n];
          const vy = grid.vy[n];
          const vz = grid.vz[n];
          weight += w;
          flowX += w * vx;
          flowY += w * vy;
          flowZ += w * vz;
          speed2 += w * (vx * vx + vy * vy + vz * vz);

          // The particle itself sits at no distance and pushes on nothing
          if (r2 > 0) {
            const r = Math.sqrt(r2);
            const push = (1 - r / SMOOTHING) / r;
            pushX -= dx * push;
            pushY -= dy * push;
            pushZ -= dz * push;
          }
        }
      }
    }
  }

  flowX /= weight;
  flowY /= weight;
  flowZ /= weight;
  const spread2 = speed2 / weight - (flowX * flowX + flowY * flowY + flowZ * flowZ);
  gas.density[row] = weight;
  gas.heat[row] = Math.sqrt(Math.max(spread2, 0));

  // Denser gas radiates faster
  const cooling = Math.min(1, step.delta * COOLING * weight);
  const pressure = PRESSURE * step.delta;
  velocity.x[row] += (flowX - velocity.x[row]) * cooling + pushX * pressure;
  velocity.y[row] += (flowY - velocity.y[row]) * cooling + pushY * pressure;
  velocity.z[row] += (flowZ - velocity.z[row]) * cooling + pushZ * pressure;
}

export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Gas);
  if (gas.length === 0) return;

  beginGrid(SMOOTHING, gas.length);
  gas.select(Position, Velocity).eachRow(collect);
  endGrid();

  step.delta = world.get(Time)!.delta;
  gas.eachRow(interact);
}
