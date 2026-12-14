import { access, createActions, record, type Entity, type TraitRecord } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { coolingActions } from '../cooling/actions';
import { gasActions } from '../gas/actions';
import { kernel } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { ENERGY } from '../units';
import { ejecta } from './enrichment';
import type { Star, Supernovae } from './traits';

// A Chabrier initial mass function puts enough mass in stars of 6 to 100 solar masses for one
// supernova per 58 solar masses of stars formed, Dalla Vecchia & Schaye 2012
const SUPERNOVAE_PER_MASS = 0.01736;
// Each releases 10^51 erg
const SUPERNOVA_ENERGY = 1e44 / ENERGY;
// Supernovae heat the gas they reach by at least this many kelvin, Dalla Vecchia & Schaye 2012
const HEATING_TEMPERATURE = 10 ** 7.5;

export const starActions = createActions((world) => {
  const gas = gasActions(world);
  const gases = access(Gas);
  const masses = access(Mass);
  const velocities = access(Velocity);
  // Reuse the records and weights for each cluster in this world.
  const particle = record(Gas);
  const mass = record(Mass);
  const velocity = record(Velocity);
  const entities: Entity[] = [];
  const weights: number[] = [];

  return {
    /**
     * Concentrate the energy in a few random particles so the remnants expand before they cool,
     * Dalla Vecchia & Schaye 2012.
     */
    explode(cluster: TraitRecord<typeof Supernovae>[number]) {
      const neighbors: Entity[] = [];
      gas.forEachNeighbor(cluster, (entity) => neighbors.push(entity));
      const rise = coolingActions(world).energyToExpand(neighbors, HEATING_TEMPERATURE);
      // Heat the last particle with the probability the remaining energy pays for.
      let energy = SUPERNOVAE_PER_MASS * cluster.mass * SUPERNOVA_ENERGY;
      while (neighbors.length > 0 && energy > 0) {
        const pick = Math.floor(Math.random() * neighbors.length);
        const neighbor = neighbors[pick];
        const cost = masses.readInto(world, neighbor, mass).value * rise;
        if (energy < cost && Math.random() > energy / cost) break;
        gas.heat(neighbor, rise);
        energy -= cost;
        neighbors.splice(pick, 1);
      }
    },

    /** Return only the mass that nearby gas actually received. */
    enrich(
      star: Readonly<TraitRecord<typeof Star>>,
      position: Readonly<TraitRecord<typeof Position>>,
      starVelocity: Readonly<TraitRecord<typeof Velocity>>,
      duration: number
    ) {
      const { ejected, metals } = ejecta(star, duration);
      if (ejected <= 0) return 0;
      let count = 0;
      let total = 0;
      gas.forEachNeighbor(position, (entity, dx, dy, dz, radius) => {
        const r = Math.hypot(dx, dy, dz);
        // Gas at the edge of the search gets a little, so the shares never all vanish
        const weight = kernel(r, radius * 1.01);
        entities[count] = entity;
        weights[count++] = weight;
        total += weight;
      });
      if (total === 0) return 0;

      // Gas can move between tables after the tree is built. Follow its entity.
      for (let n = 0; n < count; n++) {
        const entity = entities[n];
        const share = weights[n] / total;
        const gained = ejected * share;
        const own = masses.readInto(world, entity, mass).value;
        const sum = own + gained;
        // The ejecta carry the star's motion, so momentum is conserved
        velocities.readInto(world, entity, velocity);
        velocity.x = (velocity.x * own + starVelocity.x * gained) / sum;
        velocity.y = (velocity.y * own + starVelocity.y * gained) / sum;
        velocity.z = (velocity.z * own + starVelocity.z * gained) / sum;
        velocities.write(world, entity, velocity);
        gases.readInto(world, entity, particle);
        particle.metals = (particle.metals * own + metals * share) / sum;
        gases.write(world, entity, particle);
        mass.value = sum;
        masses.write(world, entity, mass);
      }
      return ejected;
    },
  };
});
