import type { Entity, World } from 'koota';
import { Mass } from '../bodies/traits';
import { equationOfState } from '../cooling/systems';
import { Gas, type GasRecord } from '../gas/traits';
import { TICK } from '../time/steps';
import { Clock, type ClockRecord, Time } from '../time/traits';
import { ADIABATIC_INDEX, G, hydrogenDensity } from '../units';
import { Star } from './traits';

const step = { now: 0 };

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

function form(gas: GasRecord, clock: ClockRecord, mass: { value: number }, entity: Entity) {
  if (clock.end !== step.now) return;
  const hydrogen = hydrogenDensity(gas.density);
  if (hydrogen < threshold(gas.metals)) return;
  // Gas well above the equation of state, such as gas a supernova just heated, cannot collapse
  if (gas.energy > 10 ** 0.5 * equationOfState(hydrogen)) return;

  const delta = (clock.end - clock.start) * TICK;
  if (Math.random() < 1 - Math.exp(-formationRate(gas.pressure) * delta)) {
    const metals = gas.metals;
    entity.remove(Gas);
    entity.add(Star({ age: 0, birthMass: mass.value, metals }));
  }
}

/**
 * Cold dense gas collapses into stars at the rate the Kennicutt-Schmidt law gives for its
 * pressure. A particle turns into a star particle whole, by chance, so that on average the rate
 * holds. It keeps its mass, motion and metals.
 */
export function formStars(world: World) {
  step.now = world.get(Time)!.now;
  world.query(Gas, Clock, Mass).each(form);
}
