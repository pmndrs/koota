import { Global, R, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { equationOfState } from '../cooling/rates';
import { gasActions } from '../gas/actions';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { ADIABATIC_INDEX, G, hydrogenDensity } from '../units';
import { starActions } from './actions';
import { ejecta } from './enrichment';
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
  const particles = world.query(R(Gas, Clock, Mass, Global(Time)));
  // Adding Star moves a particle's row, so the adds wait until the tables are walked.
  world.defer(() => {
    for (const [gas, { start, end }, mass, { now }, { count, entities }] of particles.tables()) {
      for (let i = 0; i < count; i++) {
        if (end[i] !== now) continue;
        const hydrogen = hydrogenDensity(gas.density[i]);
        if (hydrogen < threshold(gas.metals[i])) continue;
        // Gas well above the equation of state, such as gas a supernova just heated, cannot collapse.
        if (gas.energy[i] > 10 ** 0.5 * equationOfState(hydrogen)) continue;

        const delta = (end[i] - start[i]) * TICK;
        if (Math.random() < 1 - Math.exp(-formationRate(gas.pressure[i]) * delta)) {
          entities[i].add(Star({ birthMass: mass.value[i], metals: gas.metals[i] }));
        }
      }
    }
  });
  // Star is now on the particles that collapsed. They shed Gas together.
  world.query(Star, Gas).remove(Gas);
}

// The last massive stars die about 30 million years after the cluster forms
const DELAY = 30;

/** Star clusters age, and their massive stars blow up once they burn out. */
export function explodeSupernovae(world: World) {
  const supernovae = world.get(Supernovae)!;
  supernovae.length = 0;
  world.query(Star, R(Position, Global(Time))).each((star, { x, y, z }, { delta }) => {
    const before = star.age;
    star.age += delta;
    if (before < DELAY && star.age >= DELAY) supernovae.push({ x, y, z, mass: star.birthMass });
  });

  const stars = starActions(world);
  for (const cluster of supernovae) stars.explode(cluster);
}

/**
 * Stars return mass and metals to the gas around them as they age, shared by the kernel the gas
 * is smoothed with. Stars whose step ended return what they shed over it. Returned gas fuels later
 * star formation, and its metals let the gas cool faster and form stars at lower density.
 */
export function enrichGas(world: World) {
  gasActions(world).absorb((give) => {
    world
      .query(R(Star, Clock, Position, Velocity, Global(Time)), Mass)
      .each((star, { start, end }, position, velocity, { now }, mass) => {
        if (end !== now) return;
        const { ejected, metals } = ejecta(star, (end - start) * TICK);
        // A star keeps what no gas was near enough to receive
        if (ejected > 0 && give(position, velocity, ejected, metals)) mass.value -= ejected;
      });
  });
}
