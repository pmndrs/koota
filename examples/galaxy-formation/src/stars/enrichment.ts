import { access, R, record, type Entity, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel, NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { findAround, found, gasTree } from '../gas/tree';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { Star } from './traits';

/**
 * The share of a cluster's birth mass its stars have shed by an age in megayears, through winds,
 * supernovae and planetary nebulae, for a Chabrier initial mass function. A fifth is gone within
 * 30 million years and half within 10 billion, Leitner & Kravtsov 2011.
 */
function shed(age: number) {
  return 0.046 * Math.log(age / 0.276 + 1);
}

/**
 * Type Ia supernovae a cluster has had per solar mass of birth mass by an age in megayears. White
 * dwarfs pulled over the Chandrasekhar mass by a companion explode after an exponential spread of
 * delays, Schaye et al. 2015, near the observed 2 per 1000 solar masses, Maoz & Mannucci 2012.
 */
function typeIa(age: number) {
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

/**
 * Stars return mass and metals to the gas around them as they age, shared by the kernel the gas
 * is smoothed with. Stars whose step ended return what they shed over it. Returned gas fuels later
 * star formation, and its metals let the gas cool faster and form stars at lower density.
 */
export function enrichGas(world: World) {
  const { now } = world.get(Time)!;
  const isGas = world.query(Gas);
  world
    .query(R(Star, Clock, Position, Velocity), Mass)
    .eachTable((star, { start, end }, position, starVelocity, starMass, { count }) => {
      for (let row = 0; row < count; row++) {
        if (end[row] !== now) continue;
        const age = star.age[row];
        const born = star.birthMass[row];
        const before = Math.max(age - (end[row] - start[row]) * TICK, 0);
        const returned = born * (shed(age) - shed(before));
        const explosions = born * (typeIa(age) - typeIa(before));
        // The returned gas carries the metals the stars were born with, and the new ones they
        // made, 0.06 of the mass left in stars for every mass returned, 0.445, Vincenzo et al.
        // 2016. Each Type Ia supernova blows its 1.4 solar mass white dwarf apart as iron and
        // other metals
        const ejected = returned + 1.4 * explosions;
        const metals =
          returned * (star.metals[row] + (0.06 * (1 - 0.445)) / 0.445) + 1.4 * explosions;
        if (ejected <= 0) continue;

        const x = position.x[row];
        const y = position.y[row];
        const z = position.z[row];
        const radius = findAround(x, y, z, NEIGHBORS, 0.5);
        if (reached.weights.length < found.count) reached.weights = new Float64Array(found.count);
        reached.count = 0;
        let total = 0;
        for (let n = 0; n < found.count; n++) {
          const i = found.indices[n];
          const entity = gasTree.entities[i];
          // The tree was built at the start of the step, and some of its gas has since formed
          // stars
          if (!isGas.has(entity)) continue;
          const r = Math.hypot(gasTree.x[i] - x, gasTree.y[i] - y, gasTree.z[i] - z);
          // Gas at the edge of the search gets a little, so the shares never all vanish
          const weight = kernel(r, radius * 1.01);
          reached.entities[reached.count] = entity;
          reached.weights[reached.count++] = weight;
          total += weight;
        }
        if (total === 0) continue;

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
        starMass.value[row] -= ejected;
      }
    });
}
