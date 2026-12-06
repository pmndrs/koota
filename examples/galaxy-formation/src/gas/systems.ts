import type { Entity, World } from 'koota';
import { Position, Velocity } from '../bodies/traits';
import { Time } from '../shared';
import { BUCKETS, bucketAt, bucketOf, start } from './cells';
import { COOLING, PRESSURE, SMOOTHING } from './config';
import { Gas } from './traits';

type Vector = { x: number; y: number; z: number };

const byCell = (position: Readonly<Vector>) =>
  bucketAt(position.x, position.y, position.z, SMOOTHING);

const step = { delta: 0, entities: [] as readonly Entity[] };
// A neighbor's position and velocity, read into records kept for it
const other = Position.record();
const otherVelocity = Velocity.record();
// The buckets one particle has read, so two cells that share a bucket are read once
const visited = new Int32Array(27);

function count(position: Vector) {
  start[bucketAt(position.x, position.y, position.z, SMOOTHING)]++;
}

/**
 * Reads the gas around one particle. Nearby gas is weighted by how close it is, which gives the
 * density, the mean flow and the random motion about it. Cooling then pulls the particle's
 * velocity toward the mean flow. That takes away random motion but keeps the flow and its spin,
 * so cooled gas settles into a turning disk. Pressure pushes close particles apart.
 */
function interact(position: Vector, velocity: Vector, gas: { density: number; heat: number }) {
  const { x, y, z } = position;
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

        for (let n = start[bucket], end = start[bucket + 1]; n < end; n++) {
          const neighbor = step.entities[n];
          neighbor.get(Position, other);
          const dx = other.x - x;
          const dy = other.y - y;
          const dz = other.z - z;
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2) continue;

          neighbor.get(Velocity, otherVelocity);
          const { x: vx, y: vy, z: vz } = otherVelocity;
          const closeness = 1 - r2 / h2;
          const w = closeness * closeness;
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
  gas.density = weight;
  gas.heat = Math.sqrt(Math.max(spread2, 0));

  // Denser gas radiates faster
  const cooling = Math.min(1, step.delta * COOLING * weight);
  const pressure = PRESSURE * step.delta;
  velocity.x += (flowX - velocity.x) * cooling + pushX * pressure;
  velocity.y += (flowY - velocity.y) * cooling + pushY * pressure;
  velocity.z += (flowZ - velocity.z) * cooling + pushZ * pressure;
}

/**
 * Gas is sorted by cell so each cell's particles sit together in the order, then each particle
 * reads its neighbors where they live. A particle sees the neighbors before it already updated
 * this step, which the fixed order keeps the same from run to run.
 */
export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Gas);
  if (gas.length === 0) return;

  // Positions move in row walks, which report no change, so the order is refreshed by hand
  const sorted = gas.sortBy(Position, byCell);
  sorted.invalidate();
  step.entities = sorted.entities;
  step.delta = world.get(Time)!.delta;

  start.fill(0);
  sorted.select(Position).each(count);
  // Each bucket's count becomes where it starts
  for (let b = 0, at = 0; b <= BUCKETS; b++) {
    const size = start[b];
    start[b] = at;
    at += size;
  }

  sorted.each(interact);
}
