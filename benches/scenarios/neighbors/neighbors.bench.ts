/**
 * Repeated reads by entity should stay fast when nearby particles have scattered ids.
 * Compare the three ways to read the same neighbors.
 *
 * Dimensions: light and hot data, uniform and steady traits, no links, headless.
 * Axes tested: none on its own. It shows the cost of a read by entity at scale, and its rows
 * compare the ways to read.
 *
 * A gas system as a particle simulation writes it. Particles are grouped by the cell they sit in,
 * then each reads the position of every particle in the 27 cells around it and the velocity of
 * the ones within reach, and writes its own density, heat and acceleration. A second system reads
 * the density of some particles to decide where stars form. Every read goes through the entity,
 * as it does in an app that finds its neighbors through a spatial index.
 *
 * The reads are scattered by id but close in time, since particles next to each other in the
 * cell order share most of their neighbors. Each row reads with a different API.
 *
 * Positions and velocities stay fixed while measured and each frame overwrites what it writes.
 * The world is churned first, as in the N-body scenario, so particle ids are spread out.
 *
 * The traits live in their own module, as in an app. V8 treats a trait declared in the module
 * that reads it as a constant and can inline the read through it, which imported traits never
 * get, so declaring them here would measure a best case.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Index, Read, record, Self, system, type Entity, type World } from 'koota';
import { mulberry32 } from 'math/random';
import { churn } from '../../churn';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Acceleration, Buckets, Gas, ParticleOrder, Position, Velocity } from './traits';

// The hash table has four buckets per particle, a power of two since the count is one.
const BUCKETS = COUNT * 4;

function bucketOf(cellX: number, cellY: number, cellZ: number) {
  return (
    (Math.imul(cellX, 73856093) ^ Math.imul(cellY, 19349663) ^ Math.imul(cellZ, 83492791)) &
    (BUCKETS - 1)
  );
}

// Positions change each frame, but the particle count stays fixed so the columns stay put.
function createGrid(world: World) {
  world.add(Buckets, ParticleOrder);
  const cells = world.get(Buckets)!;
  const particles = world.get(ParticleOrder)!;
  cells.resize(BUCKETS + 1);
  particles.resize(COUNT);
  const { start, next } = cells.columns;
  const { order, walked, bucket } = particles.columns;
  // Two nearby cells that hash to the same bucket must be read only once.
  const visited = new Int32Array(27);

  function place(position: { x: number; y: number; z: number }, entity: Entity, row: number) {
    const cell = bucketOf(Math.floor(position.x), Math.floor(position.y), Math.floor(position.z));
    bucket[row] = cell;
    walked[row] = entity;
    start[cell]++;
  }

  return { start, next, order, walked, bucket, visited, place };
}

type Grid = ReturnType<typeof createGrid>;

/** A counting sort groups particles by cell. Bucket b spans start[b] to start[b + 1]. */
const groupByCell = system((world, grid: Grid) => {
  const { start, next, order, walked, bucket } = grid;
  start.fill(0);
  world.query(Position, Self, Index).each(grid.place);

  // Each bucket's count becomes where its run starts.
  for (let b = 0, at = 0; b <= BUCKETS; b++) {
    const size = start[b];
    start[b] = at;
    at += size;
  }
  next.set(start);
  for (let i = 0; i < COUNT; i++) order[next[bucket[i]]++] = walked[i];
});

// What a particle writes, reused so a write allocates nothing
const gasOut = { density: 0, heat: 0 };
const accelerationOut = { x: 0, y: 0, z: 0 };

/**
 * Turns the weighted sums over the neighbors into the particle's gas state and acceleration. The
 * smoothing length is one. Cooling pulls the velocity toward the mean flow and pressure pushes
 * close particles apart.
 */
function settle(
  weight: number,
  flowX: number,
  flowY: number,
  flowZ: number,
  speed2: number,
  pushX: number,
  pushY: number,
  pushZ: number,
  velocity: { x: number; y: number; z: number }
) {
  flowX /= weight;
  flowY /= weight;
  flowZ /= weight;
  const spread2 = speed2 / weight - (flowX * flowX + flowY * flowY + flowZ * flowZ);
  gasOut.density = weight;
  gasOut.heat = Math.sqrt(Math.max(spread2, 0));
  const cooling = 0.5 * weight;
  accelerationOut.x = (flowX - velocity.x) * cooling + pushX * 0.2;
  accelerationOut.y = (flowY - velocity.y) * cooling + pushY * 0.2;
  accelerationOut.z = (flowZ - velocity.z) * cooling + pushZ * 0.2;
}

// Records each row reads into
const own = record(Position);
const ownVelocity = record(Velocity);
const other = record(Position);
const otherVelocity = record(Velocity);
const gas = record(Gas);

const frameEntityGet = system((world, particles: Entity[], grid: Grid) => {
  groupByCell(world, grid);
  const { start, order, visited } = grid;

  for (let p = 0; p < COUNT; p++) {
    const particle = order[p];
    particle.get(Position, own);
    const { x, y, z } = own;
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    const cellZ = Math.floor(z);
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
            const neighbor = order[n];
            neighbor.get(Position, other);
            const dx = other.x - x;
            const dy = other.y - y;
            const dz = other.z - z;
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 >= 1) continue;

            neighbor.get(Velocity, otherVelocity);
            const { x: vx, y: vy, z: vz } = otherVelocity;
            const closeness = 1 - r2;
            const w = closeness * closeness;
            weight += w;
            flowX += w * vx;
            flowY += w * vy;
            flowZ += w * vz;
            speed2 += w * (vx * vx + vy * vy + vz * vz);
            // The particle itself sits at no distance and pushes on nothing
            if (r2 > 0) {
              const r = Math.sqrt(r2);
              const push = (1 - r) / r;
              pushX -= dx * push;
              pushY -= dy * push;
              pushZ -= dz * push;
            }
          }
        }
      }
    }

    particle.get(Velocity, ownVelocity);
    settle(weight, flowX, flowY, flowZ, speed2, pushX, pushY, pushZ, ownVelocity);
    particle.set(Gas, gasOut);
    particle.set(Acceleration, accelerationOut);
  }

  // Stars form where gas is dense
  let stars = 0;
  for (let p = 0; p < COUNT; p += 8) {
    particles[p].get(Gas, gas);
    if (gas.density > 3) stars++;
  }
  return stars;
});

const frameWorldGet = system((world, particles: Entity[], grid: Grid) => {
  groupByCell(world, grid);
  const { start, order, visited } = grid;

  for (let p = 0; p < COUNT; p++) {
    const particle = order[p];
    world.get(particle, Position, own);
    const { x, y, z } = own;
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    const cellZ = Math.floor(z);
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
            const neighbor = order[n];
            world.get(neighbor, Position, other);
            const dx = other.x - x;
            const dy = other.y - y;
            const dz = other.z - z;
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 >= 1) continue;

            world.get(neighbor, Velocity, otherVelocity);
            const { x: vx, y: vy, z: vz } = otherVelocity;
            const closeness = 1 - r2;
            const w = closeness * closeness;
            weight += w;
            flowX += w * vx;
            flowY += w * vy;
            flowZ += w * vz;
            speed2 += w * (vx * vx + vy * vy + vz * vz);
            if (r2 > 0) {
              const r = Math.sqrt(r2);
              const push = (1 - r) / r;
              pushX -= dx * push;
              pushY -= dy * push;
              pushZ -= dz * push;
            }
          }
        }
      }
    }

    world.get(particle, Velocity, ownVelocity);
    settle(weight, flowX, flowY, flowZ, speed2, pushX, pushY, pushZ, ownVelocity);
    world.set(particle, Gas, gasOut);
    world.set(particle, Acceleration, accelerationOut);
  }

  let stars = 0;
  for (let p = 0; p < COUNT; p += 8) {
    world.get(particles[p], Gas, gas);
    if (gas.density > 3) stars++;
  }
  return stars;
});

/**
 * A cursor stays on its entity until the next get on the same selection, so the particle's own
 * position is copied out before its neighbors are found.
 */
const frameViewGet = system((world, particles: Entity[], grid: Grid) => {
  groupByCell(world, grid);
  const { start, order, visited } = grid;
  const bodies = world.query(Position, Velocity, Acceleration, Gas);
  const positions = bodies.select(Read(Position));
  const velocities = bodies.select(Read(Velocity));
  const gases = bodies.select(Read(Gas));
  const states = bodies.select(Gas, Acceleration);

  for (let p = 0; p < COUNT; p++) {
    const particle = order[p];
    const { x, y, z } = positions.get(particle);
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    const cellZ = Math.floor(z);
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
            const neighbor = order[n];
            const other = positions.get(neighbor);
            const dx = other.x - x;
            const dy = other.y - y;
            const dz = other.z - z;
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 >= 1) continue;

            const { x: vx, y: vy, z: vz } = velocities.get(neighbor);
            const closeness = 1 - r2;
            const w = closeness * closeness;
            weight += w;
            flowX += w * vx;
            flowY += w * vy;
            flowZ += w * vz;
            speed2 += w * (vx * vx + vy * vy + vz * vz);
            if (r2 > 0) {
              const r = Math.sqrt(r2);
              const push = (1 - r) / r;
              pushX -= dx * push;
              pushY -= dy * push;
              pushZ -= dz * push;
            }
          }
        }
      }
    }

    settle(weight, flowX, flowY, flowZ, speed2, pushX, pushY, pushZ, velocities.get(particle));
    const [state, acceleration] = states.get(particle);
    state.density = gasOut.density;
    state.heat = gasOut.heat;
    acceleration.x = accelerationOut.x;
    acceleration.y = accelerationOut.y;
    acceleration.z = accelerationOut.z;
  }

  let stars = 0;
  for (let p = 0; p < COUNT; p += 8) {
    if (gases.get(particles[p]).density > 3) stars++;
  }
  return stars;
});

const runs = [
  { name: 'entity.get', frame: frameEntityGet },
  { name: 'world.get', frame: frameWorldGet },
  { name: 'view.get', frame: frameViewGet },
];

group(`Neighbor reads ${COUNT} after churn @random-access @get @hot @steady`, () => {
  for (const { name, frame } of runs) {
    bench(name, { baseline: name === 'entity.get' }, function* () {
      warmWalks();
      const world = createWorld();
      const random = mulberry32.create(42);
      churn(world, COUNT, random);

      // Two particles per cell of the smoothing length on average, so a particle checks about 54
      // candidates (about 40 at 512, where more particles sit at the edge) and about 8 are
      // within reach. About half are dense enough to form stars.
      const side = Math.cbrt(COUNT / 2);
      const sample = () => mulberry32.sample(random);
      const particles: Entity[] = [];
      for (let i = 0; i < COUNT; i++) {
        particles.push(
          world.spawn(
            Position({ x: sample() * side, y: sample() * side, z: sample() * side }),
            Velocity({ x: sample() * 2 - 1, y: sample() * 2 - 1, z: sample() * 2 - 1 }),
            Acceleration,
            Gas
          )
        );
      }

      const grid = createGrid(world);

      // Each particle is weighted by the order it was spawned in, so the sum does not depend on
      // which ids a world hands out after the churn.
      let stars = 0;
      const checksum = () => {
        const sums = [stars, 0, 0, 0, 0, 0];
        for (let i = 0; i < COUNT; i++) {
          const { density, heat } = particles[i].get(Gas)!;
          const { x, y, z } = particles[i].get(Acceleration)!;
          sums[1] += density * (i + 1);
          sums[2] += heat * (i + 1);
          sums[3] += x * (i + 1);
          sums[4] += y * (i + 1);
          sums[5] += z * (i + 1);
        }
        return sums;
      };

      stars = frame(world, particles, grid);
      const expected = checksum();
      // Warm up the repeated frame work before measurement.
      for (let i = 0; i < 20; i++) frame(world, particles, grid);
      for (const particle of particles) {
        particle.set(Gas, { density: 0, heat: 0 });
        particle.set(Acceleration, { x: 0, y: 0, z: 0 });
      }
      stars = 0;

      yield {
        step: () => {
          stars = frame(world, particles, grid);
        },
        snapshot: () => {
          const actual = checksum();
          assert.equal(actual, expected);
          return actual;
        },
      };
      world.destroy();
    });
  }
});
