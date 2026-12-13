import { R, type Entity, type World } from 'koota';
import { Mass, Position } from '../bodies/traits';
import { lastingEnergy } from '../cooling/systems';
import { NEIGHBORS } from '../gas/kernel';
import { shortenGasStep, stepForKick } from '../gas/systems';
import { Gas } from '../gas/traits';
import { findAround, found, gasTree } from '../gas/tree';
import { Time } from '../time/traits';
import { ADIABATIC_INDEX, ENERGY } from '../units';
import { Star, Supernovae } from './traits';

// A Chabrier initial mass function puts enough mass in stars of 6 to 100 solar masses for one
// supernova per 58 solar masses of stars formed, Dalla Vecchia & Schaye 2012
const SUPERNOVAE_PER_MASS = 0.01736;
// Each releases 10^51 erg
const SUPERNOVA_ENERGY = 1e44 / ENERGY;
// The last of those stars die about 30 million years after the cluster forms
const DELAY = 30;
// Supernovae heat the gas they reach by at least this many kelvin, Dalla Vecchia & Schaye 2012
const HEATING_TEMPERATURE = 10 ** 7.5;

type Cluster = { x: number; y: number; z: number; mass: number };

function heat(world: World, entity: Entity, rise: number) {
  const gas = entity.get(Gas)!;
  const energy = gas.energy + rise;
  entity.set(Gas, { energy });
  // The particle's sound speed leaps, so its step must be short enough to follow it
  const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
  shortenGasStep(world, entity, stepForKick(gas.smoothing, sound));
}

/**
 * Heats the gas around a cluster with the energy of its supernovae. Spread over all the gas a
 * particle this coarse holds, the energy would warm it only to where it radiates the heat away at
 * once, though real remnants sweep up gas long before they cool. So the energy heats a few
 * neighbors chosen at random instead, hot enough to expand and drive the gas around them as
 * remnants do before it can radiate, Dalla Vecchia & Schaye 2012.
 */
function explode(world: World, cluster: Cluster) {
  const gas = world.query(Gas);
  findAround(cluster.x, cluster.y, cluster.z, NEIGHBORS, 0.5);
  const neighbors: { entity: Entity; mass: number }[] = [];
  let density = 0;
  let smoothing = 0;
  let metals = 0;
  for (let n = 0; n < found.count; n++) {
    const entity = gasTree.entities[found.indices[n]];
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
    heat(world, entity, rise);
    energy -= cost;
    neighbors.splice(pick, 1);
  }
}

/** Star clusters age, and their massive stars blow up once they burn out. */
export function explodeSupernovae(world: World) {
  const { delta } = world.get(Time)!;
  const supernovae = world.get(Supernovae)!;
  supernovae.length = 0;
  const clusters: Cluster[] = [];
  world.query(Star, R(Position)).eachTable(({ age, birthMass }, { x, y, z }, { count }) => {
    for (let row = 0; row < count; row++) {
      const before = age[row];
      age[row] += delta;
      if (before < DELAY && age[row] >= DELAY) {
        clusters.push({ x: x[row], y: y[row], z: z[row], mass: birthMass[row] });
      }
    }
  });

  for (const cluster of clusters) {
    explode(world, cluster);
    supernovae.push(cluster);
  }
}
