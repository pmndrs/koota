import { type Entity, Global, R, type ReadonlyCursor, Self, system } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { equationOfState } from '../cooling/rates';
import { gasActions } from '../gas/actions';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Active, Clock, Time } from '../time/traits';
import { ADIABATIC_INDEX, G, hydrogenDensity, pressureOf } from '../units';
import { starActions } from './actions';
import { ejecta } from './enrichment';
import { Star, Supernovae } from './traits';

/**
 * The hydrogen density in atoms per cm³ above which gas of a metal mass fraction turns cold and
 * molecular. Metals shield molecules and cool the gas, so richer gas forms stars at lower density,
 * Cold phase threshold, Schaye (2004). https://doi.org/10.1086/421232
 * Metallicity scaling in EAGLE, Schaye et al. (2015). https://arxiv.org/abs/1407.7040
 */
function threshold(metals: number) {
  return Math.min(0.1 * (Math.max(metals, 1e-10) / 0.002) ** -0.64, 10);
}

/**
 * The share of its mass gas turns into stars per megayear. Galaxies form stars per area in
 * proportion to the 1.4th power of their gas per area. Scale the rate to a Chabrier
 * initial mass function. A disk in vertical balance has gas per area set
 * by its midplane pressure, Σ = √(γP/G), so the law becomes one of local pressure.
 * Surface densities, Kennicutt (1998). https://doi.org/10.1086/305588
 * Pressure law, Schaye & Dalla Vecchia (2008). https://arxiv.org/abs/0709.0292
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
export const formStars = system((world) => {
  world.query(Active, R(Gas, Clock, Mass), Self).each(collapse);
  // The walk has added Star to the particles that collapsed. They shed Gas together.
  world.query(Star, Gas).remove(Gas);
});

function collapse(
  gas: ReadonlyCursor<typeof Gas>,
  { start, end }: ReadonlyCursor<typeof Clock>,
  mass: ReadonlyCursor<typeof Mass>,
  entity: Entity
) {
  const hydrogen = hydrogenDensity(gas.density);
  if (hydrogen < threshold(gas.metals)) return;
  // Gas well above the equation of state, such as gas a supernova just heated, cannot collapse.
  if (gas.energy > 10 ** 0.5 * equationOfState(hydrogen)) return;

  const delta = (end - start) * TICK;
  const pressure = pressureOf(gas.density, gas.energy);
  if (pressure > 0 && Math.random() < 1 - Math.exp(-formationRate(pressure) * delta)) {
    entity.add(Star({ birthMass: mass.value, birthRadius: gas.smoothing, metals: gas.metals }));
  }
}

// The last massive stars die about 30 million years after the cluster forms
const DELAY = 30;

/** Age the clusters that lived through the step and record the ones due to explode. */
export const ageStars = system((world) => {
  const supernovae = world.get(Supernovae)!;
  supernovae.length = 0;
  world.query(Star, R(Position, Global(Time))).each((star, { x, y, z }, { delta }) => {
    const before = star.age;
    star.age += delta;
    if (before < DELAY && star.age >= DELAY) supernovae.push({ x, y, z, mass: star.birthMass });
  });
});

/** Heat the gas that remains after star formation. */
export const explodeSupernovae = system((world) => {
  const stars = starActions(world);
  for (const cluster of world.get(Supernovae)!) stars.explode(cluster);
});

/**
 * Stars return mass and metals to the gas around them as they age, shared by the kernel the gas
 * is smoothed with. Stars whose step ended return what they shed over it. Returned gas fuels later
 * star formation, and its metals let the gas cool faster and form stars at lower density.
 */
export const enrichGas = system((world) => {
  gasActions(world).absorb((give) => {
    world
      .query(Active, R(Star, Clock, Position, Velocity), Mass)
      .each((star, { start, end }, position, velocity, mass) => {
        const { ejected, metals } = ejecta(star, (end - start) * TICK);
        // A star keeps what no gas was near enough to receive
        if (ejected > 0 && give(position, velocity, ejected, metals)) mass.value -= ejected;
      });
  });
});
