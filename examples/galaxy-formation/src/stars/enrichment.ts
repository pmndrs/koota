import { access, record, type Entity, type ReadonlyColumns, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel, NEIGHBORS } from '../gas/kernel';
import { Gas, GasTree } from '../gas/traits';
import { findAround } from '../gas/tree';

/**
 * The share of a cluster's birth mass its stars have shed by an age in megayears, through winds,
 * supernovae and planetary nebulae, for a Chabrier initial mass function. A fifth is gone within
 * 30 million years and half within 10 billion, Leitner & Kravtsov 2011.
 */
export function shed(age: number) {
  return 0.046 * Math.log(age / 0.276 + 1);
}

/**
 * Type Ia supernovae a cluster has had per solar mass of birth mass by an age in megayears. White
 * dwarfs pulled over the Chandrasekhar mass by a companion explode after an exponential spread of
 * delays, Schaye et al. 2015, near the observed 2 per 1000 solar masses, Maoz & Mannucci 2012.
 */
export function typeIa(age: number) {
  return 2e-3 * (1 - Math.exp(-age / 2000));
}

const gases = access(Gas);
const masses = access(Mass);
const velocities = access(Velocity);
// One record of each for reading the gas a star reaches, filled again for each particle
const gas = record(Gas);
const mass = record(Mass);
const velocity = record(Velocity);
// The gas the last star reached and the share of its ejecta each takes
const reached = { entities: [] as Entity[], weights: new Float64Array(0), count: 0 };

/** Returns the mass received by gas particles still present after star formation. */
export function distributeEjecta(
  world: World,
  position: ReadonlyColumns<typeof Position>,
  starVelocity: ReadonlyColumns<typeof Velocity>,
  row: number,
  ejected: number,
  metals: number
) {
  const x = position.x[row];
  const y = position.y[row];
  const z = position.z[row];
  const gasTree = world.get(GasTree)!;
  const { found } = gasTree;
  const radius = findAround(gasTree, x, y, z, NEIGHBORS, 0.5);
  if (reached.weights.length < found.count) reached.weights = new Float64Array(found.count);
  reached.count = 0;
  let total = 0;
  for (let n = 0; n < found.count; n++) {
    const i = found.indices[n];
    const entity = gasTree.entities[i];
    // Some gas particles have formed stars since the tree was built.
    if (!gases.has(world, entity)) continue;
    const r = Math.hypot(gasTree.x[i] - x, gasTree.y[i] - y, gasTree.z[i] - z);
    // Gas at the edge of the search gets a little, so the shares never all vanish
    const weight = kernel(r, radius * 1.01);
    reached.entities[reached.count] = entity;
    reached.weights[reached.count++] = weight;
    total += weight;
  }
  if (total === 0) return 0;

  // The gas is in other tables than the star, each particle wherever its row is now, so it
  // is read and written through its entity
  for (let n = 0; n < reached.count; n++) {
    const entity = reached.entities[n];
    const share = reached.weights[n] / total;
    const gained = ejected * share;
    const own = masses.readInto(world, entity, mass).value;
    const sum = own + gained;
    // The ejecta carry the star's motion, so momentum is conserved
    velocities.readInto(world, entity, velocity);
    velocity.x = (velocity.x * own + starVelocity.x[row] * gained) / sum;
    velocity.y = (velocity.y * own + starVelocity.y[row] * gained) / sum;
    velocity.z = (velocity.z * own + starVelocity.z[row] * gained) / sum;
    velocities.write(world, entity, velocity);
    gases.readInto(world, entity, gas);
    gas.metals = (gas.metals * own + metals * share) / sum;
    gases.write(world, entity, gas);
    mass.value = sum;
    masses.write(world, entity, mass);
  }
  return ejected;
}
