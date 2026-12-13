import { R, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { equationOfState } from '../cooling/rates';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { ADIABATIC_INDEX, G, hydrogenDensity } from '../units';
import { distributeEjecta, shed, typeIa } from './enrichment';
import { explode } from './supernovae';
import { Star, Supernovae } from './traits';

/**
 * The hydrogen density in atoms per cm³ above which gas of a metal mass fraction turns cold and
 * molecular. Metals shield molecules and cool the gas, so richer gas forms stars at lower density,
 * Schaye 2004, Schaye et al. 2015.
 */
function threshold(metals: number) {
  return Math.min(0.1 * (Math.max(metals, 1e-10) / 0.002) ** -0.64, 10);
}

/**
 * The share of its mass gas turns into stars per megayear. Galaxies form stars per area in
 * proportion to the 1.4th power of their gas per area, the Kennicutt 1998 law, with Kennicutt's
 * rate scaled to a Chabrier initial mass function. A disk in vertical balance has gas per area set
 * by its midplane pressure, Σ = √(γP/G), so the law becomes one of local pressure, Schaye & Dalla
 * Vecchia 2008.
 */
function formationRate(pressure: number) {
  // Gas per area in solar masses per square kiloparsec
  const surface = Math.sqrt((ADIABATIC_INDEX * pressure) / G);
  // 1.515 × 10^-4 solar masses per year per square kiloparsec at one solar mass per square parsec
  return (151.5 / surface) * (surface / 1e6) ** 1.4;
}

/**
 * Cold dense gas collapses into stars at the rate the Kennicutt-Schmidt law gives for its
 * pressure. A particle turns into a star particle whole, by chance, so that on average the rate
 * holds. It keeps its mass, motion and metals.
 */
export function formStars(world: World) {
  const { now } = world.get(Time)!;
  world.query(R(Gas, Clock, Mass)).eachTable((gas, { start, end }, mass, { count, entities }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now) continue;
      const hydrogen = hydrogenDensity(gas.density[row]);
      if (hydrogen < threshold(gas.metals[row])) continue;
      // Gas well above the equation of state, such as gas a supernova just heated, cannot
      // collapse
      if (gas.energy[row] > 10 ** 0.5 * equationOfState(hydrogen)) continue;

      const delta = (end[row] - start[row]) * TICK;
      if (Math.random() < 1 - Math.exp(-formationRate(gas.pressure[row]) * delta)) {
        entities[row].add(Star({ birthMass: mass.value[row], metals: gas.metals[row] }));
      }
    }
  });
  // The walk has added Star to the particles that collapsed. They shed Gas together.
  world.query(Star, Gas).remove(Gas);
}

// The last massive stars die about 30 million years after the cluster forms
const DELAY = 30;

/** Star clusters age, and their massive stars blow up once they burn out. */
export function explodeSupernovae(world: World) {
  const { delta } = world.get(Time)!;
  const supernovae = world.get(Supernovae)!;
  supernovae.length = 0;
  world.query(Star, R(Position)).eachTable(({ age, birthMass }, { x, y, z }, { count }) => {
    for (let row = 0; row < count; row++) {
      const before = age[row];
      age[row] += delta;
      if (before < DELAY && age[row] >= DELAY) {
        supernovae.push({ x: x[row], y: y[row], z: z[row], mass: birthMass[row] });
      }
    }
  });

  for (const cluster of supernovae) explode(world, cluster);
}

/**
 * Stars return mass and metals to the gas around them as they age, shared by the kernel the gas
 * is smoothed with. Stars whose step ended return what they shed over it. Returned gas fuels later
 * star formation, and its metals let the gas cool faster and form stars at lower density.
 */
export function enrichGas(world: World) {
  const { now } = world.get(Time)!;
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

        const lost = distributeEjecta(world, position, starVelocity, row, ejected, metals);
        starMass.value[row] -= lost;
      }
    });
}
