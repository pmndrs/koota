import { access, record, type Entity, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel, NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { findAround, found, gasTree } from '../gas/tree';

type Vector = { x: number; y: number; z: number };
export type Neighbor = {
  entity: Entity;
  dx: number;
  dy: number;
  dz: number;
  r: number;
  w: number;
  mass: number;
  energy: number;
  density: number;
  soundSpeed: number;
  smoothing: number;
  metals: number;
  vx: number;
  vy: number;
  vz: number;
};

/**
 * The gas a black hole sees, smoothed with the same kernel as the gas sees itself. Velocities are
 * relative to the black hole, and rotation is the kernel weighted speed the gas circles it at.
 */
export const surroundings = {
  smoothing: 0,
  density: 0,
  soundSpeed: 0,
  // The bulk speed of the gas past the black hole
  speed: 0,
  rotation: 0,
  neighbors: [] as Neighbor[],
};

const gases = access(Gas);
const masses = access(Mass);
const velocities = access(Velocity);
// One record of each, filled again for each neighbor
const gas = record(Gas);
const mass = record(Mass);
const velocity = record(Velocity);

/** Gathers the NEIGHBORS nearest gas particles around a black hole and smooths over them. */
export function survey(world: World, position: Vector, own: Vector) {
  const isGas = world.query(Position, Velocity, Mass, Gas);
  const neighbors: Neighbor[] = [];
  findAround(position.x, position.y, position.z, NEIGHBORS, 0.5);

  for (let n = 0; n < found.count; n++) {
    const j = found.indices[n];
    const entity = gasTree.entities[j];
    // The tree was built at the start of the step, and some of its gas has since formed stars
    if (!isGas.has(entity)) continue;
    const dx = gasTree.x[j] - position.x;
    const dy = gasTree.y[j] - position.y;
    const dz = gasTree.z[j] - position.z;
    velocities.readInto(world, entity, velocity);
    gases.readInto(world, entity, gas);
    neighbors.push({
      entity,
      dx,
      dy,
      dz,
      r: Math.hypot(dx, dy, dz),
      w: 0,
      mass: masses.readInto(world, entity, mass).value,
      energy: gas.energy,
      density: gas.density,
      soundSpeed: gas.soundSpeed,
      smoothing: gas.smoothing,
      metals: gas.metals,
      vx: velocity.x - own.x,
      vy: velocity.y - own.y,
      vz: velocity.z - own.z,
    });
  }

  // The kernel reaches just past the NEIGHBORS nearest particles
  neighbors.sort((a, b) => a.r - b.r);
  neighbors.length = Math.min(neighbors.length, NEIGHBORS);
  const h = neighbors.length > 0 ? neighbors[neighbors.length - 1].r * 1.0001 : 0;

  let density = 0;
  let sound = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  for (const neighbor of neighbors) {
    const { dx, dy, dz } = neighbor;
    neighbor.w = kernel(neighbor.r, h);
    const m = neighbor.mass * neighbor.w;
    density += m;
    sound += m * neighbor.soundSpeed;
    vx += m * neighbor.vx;
    vy += m * neighbor.vy;
    vz += m * neighbor.vz;
    lx += m * (dy * neighbor.vz - dz * neighbor.vy);
    ly += m * (dz * neighbor.vx - dx * neighbor.vz);
    lz += m * (dx * neighbor.vy - dy * neighbor.vx);
  }

  surroundings.smoothing = h;
  surroundings.neighbors = neighbors;
  surroundings.density = density;
  surroundings.soundSpeed = density > 0 ? sound / density : 0;
  surroundings.speed = density > 0 ? Math.hypot(vx, vy, vz) / density : 0;
  // The gas's angular momentum per unit mass around the black hole, over the kernel radius, as in
  // Rosas-Guevara et al. 2015
  surroundings.rotation = density > 0 ? Math.hypot(lx, ly, lz) / density / h : 0;
  return surroundings;
}
