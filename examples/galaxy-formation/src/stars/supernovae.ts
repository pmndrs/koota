import type { Entity, TraitRecord, World } from 'koota';
import { Mass } from '../bodies/traits';
import { lastingEnergy } from '../cooling/rates';
import { gasActions } from '../gas/actions';
import { NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { gasTree } from '../gas/tree/build';
import { findAround } from '../gas/tree/search';
import { ENERGY } from '../units';
import type { Supernovae } from './traits';

// A Chabrier initial mass function puts enough mass in stars of 6 to 100 solar masses for one
// supernova per 58 solar masses of stars formed, Dalla Vecchia & Schaye 2012
const SUPERNOVAE_PER_MASS = 0.01736;
// Each releases 10^51 erg
const SUPERNOVA_ENERGY = 1e44 / ENERGY;
// Supernovae heat the gas they reach by at least this many kelvin, Dalla Vecchia & Schaye 2012
const HEATING_TEMPERATURE = 10 ** 7.5;

/**
 * Heats the gas around a cluster with the energy of its supernovae. Spread over all the gas a
 * particle this coarse holds, the energy would warm it only to where it radiates the heat away at
 * once, though real remnants sweep up gas long before they cool. So the energy heats a few
 * neighbors chosen at random instead, hot enough to expand and drive the gas around them as
 * remnants do before it can radiate, Dalla Vecchia & Schaye 2012.
 */
export function explode(world: World, cluster: TraitRecord<typeof Supernovae>[number]) {
  const gas = world.query(Gas);
  const tree = gasTree(world);
  const { points, found } = tree;
  findAround(tree, cluster.x, cluster.y, cluster.z, NEIGHBORS, 0.5);
  const neighbors: { entity: Entity; mass: number }[] = [];
  let density = 0;
  let smoothing = 0;
  let metals = 0;
  for (let n = 0; n < found.count; n++) {
    const entity = points.entities[found.indices[n]];
    // The tree was built at the start of the step, and some of its gas has since formed stars
    if (!gas.has(entity)) continue;
    neighbors.push({ entity, mass: entity.get(Mass)!.value });
    const record = entity.get(Gas)!;
    density += record.density;
    smoothing += record.smoothing;
    metals += record.metals;
  }
  if (neighbors.length === 0) return;

  // Heats whole particles while the energy lasts, and the last one with the chance the remainder
  // pays for, so the energy is right on average
  const count = neighbors.length;
  const rise = lastingEnergy(density / count, smoothing / count, metals / count, HEATING_TEMPERATURE);
  let energy = SUPERNOVAE_PER_MASS * cluster.mass * SUPERNOVA_ENERGY;
  while (neighbors.length > 0 && energy > 0) {
    const pick = Math.floor(Math.random() * neighbors.length);
    const { entity, mass } = neighbors[pick];
    const cost = mass * rise;
    if (energy < cost && Math.random() > energy / cost) break;
    gasActions(world).heat(entity, rise);
    energy -= cost;
    neighbors.splice(pick, 1);
  }
}
