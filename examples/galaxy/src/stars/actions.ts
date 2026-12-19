import { createActions, type Entity, R, type TraitRecord } from 'koota';
import { Mass } from '../bodies/traits';
import { coolingActions } from '../cooling/actions';
import { gasActions } from '../gas/actions';
import { ENERGY } from '../units';
import type { Supernovae } from './traits';

// A Chabrier initial mass function puts enough mass in stars of 6 to 100 solar masses for one
// supernova per 58 solar masses of stars formed.
// Initial mass function, Chabrier (2003). https://doi.org/10.1086/376392
// Rate and thermal feedback, Dalla Vecchia & Schaye (2012). https://arxiv.org/abs/1203.5667
const SUPERNOVAE_PER_MASS = 0.01736;
// Each releases 10^51 erg
const SUPERNOVA_ENERGY = 1e44 / ENERGY;
// Supernovae heat the gas they reach by at least this many kelvin, Dalla Vecchia & Schaye 2012
const HEATING_TEMPERATURE = 10 ** 7.5;

export const starActions = createActions((world) => {
  const gas = gasActions(world);
  const masses = world.query(R(Mass));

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
        const cost = masses.get(neighbor).value * rise;
        if (energy < cost && Math.random() > energy / cost) break;
        gas.heat(neighbor, rise);
        energy -= cost;
        neighbors.splice(pick, 1);
      }
    },
  };
});
