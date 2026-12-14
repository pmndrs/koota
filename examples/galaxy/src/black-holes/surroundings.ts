import { access, record, type Entity, type TraitRecord, type World } from 'koota';
import { Mass, type Position, Velocity } from '../bodies/traits';
import { gasActions } from '../gas/actions';
import { kernel, NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';

type Neighbor = { entity: Entity; dx: number; dy: number; dz: number; r: number };

export function nearestGas(world: World, position: TraitRecord<typeof Position>) {
  const neighbors: Neighbor[] = [];
  gasActions(world).forEachNeighbor(position, (entity, dx, dy, dz) => {
    neighbors.push({ entity, dx, dy, dz, r: Math.hypot(dx, dy, dz) });
  });
  neighbors.sort((a, b) => a.r - b.r);
  neighbors.length = Math.min(neighbors.length, NEIGHBORS);
  return neighbors;
}

const gases = access(Gas);
const masses = access(Mass);
const velocities = access(Velocity);
const gas = record(Gas);
const mass = record(Mass);
const velocity = record(Velocity);

/** Smooth the gas flow relative to the black hole using the gas particles' own kernel. */
export function survey(world: World, neighbors: Neighbor[], own: TraitRecord<typeof Velocity>) {
  // The kernel reaches just past the farthest neighbor.
  const h = neighbors.length > 0 ? neighbors[neighbors.length - 1].r * 1.0001 : 0;
  let density = 0;
  let sound = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  for (const { entity, dx, dy, dz, r } of neighbors) {
    const m = masses.readInto(world, entity, mass).value * kernel(r, h);
    velocities.readInto(world, entity, velocity);
    const x = velocity.x - own.x;
    const y = velocity.y - own.y;
    const z = velocity.z - own.z;
    density += m;
    sound += m * gases.readInto(world, entity, gas).soundSpeed;
    vx += m * x;
    vy += m * y;
    vz += m * z;
    lx += m * (dy * z - dz * y);
    ly += m * (dz * x - dx * z);
    lz += m * (dx * y - dy * x);
  }

  return {
    density,
    soundSpeed: density > 0 ? sound / density : 0,
    speed: density > 0 ? Math.hypot(vx, vy, vz) / density : 0,
    // Angular momentum per unit mass divided by the kernel radius, Rosas-Guevara et al. 2015.
    rotation: density > 0 ? Math.hypot(lx, ly, lz) / density / h : 0,
  };
}
