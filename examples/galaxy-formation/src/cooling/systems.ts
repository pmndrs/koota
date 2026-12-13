import { R, type World } from 'koota';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import {
  ADIABATIC_INDEX,
  energyOf,
  hydrogenDensity,
  IONIZED_WEIGHT,
  KILOPARSEC,
  MEGAYEAR,
  NEUTRAL_WEIGHT,
  SOLAR_MASS,
  VELOCITY,
} from '../units';
import { metalCooling } from './metals';
import { equilibrium, lookUp } from './primordial';

/**
 * The internal energy per unit mass of the effective equation of state at a hydrogen density in
 * atoms per cm³. Gas denser than 0.1 atoms per cm³ holds a cold, turbulent mix of phases too small
 * to resolve, so its pressure follows P ∝ ρ^(4/3), that of neutral gas at 8000 K at 0.1 atoms per
 * cm³. With this slope the smallest mass that can collapse stays the same at any density, so the
 * gas never fragments below what the particles resolve, Schaye & Dalla Vecchia 2008.
 */
export function equationOfState(hydrogenDensity: number) {
  return energyOf(8000, NEUTRAL_WEIGHT) * Math.cbrt(hydrogenDensity / 0.1);
}

/** The least internal energy per unit mass gas keeps, the equation of state above its threshold. */
function floorEnergy(hydrogenDensity: number) {
  return hydrogenDensity > 0.1 ? equationOfState(hydrogenDensity) : 0;
}

/** The temperature in kelvin of gas of a mass density and internal energy per unit mass. */
export function temperatureOf(density: number, energy: number) {
  lookUp(hydrogenDensity(density), energy);
  return equilibrium.temperature;
}

// The gas being cooled: how long its step lasted, and its energy, density and metals at its start
const step = { delta: 0, start: 0, density: 0, metals: 0 };
// Converts erg/g/s to simulation energy per unit mass per megayear
const RATE = MEGAYEAR / (VELOCITY * 100) ** 2;
// Converts simulation density to g/cm³
const DENSITY = (SOLAR_MASS * 1000) / (KILOPARSEC * 100) ** 3;

/**
 * How fast gas loses internal energy per unit mass, per megayear, at a mass density, internal
 * energy and metal mass fraction. Negative where the ultraviolet background heats it faster.
 */
function coolingRate(density: number, energy: number, metals: number) {
  const hydrogen = hydrogenDensity(density);
  lookUp(hydrogen, energy);
  const rate = equilibrium.rate + metalCooling(equilibrium.temperature, metals);
  return ((hydrogen * hydrogen * rate) / (density * DENSITY)) * RATE;
}

/**
 * The least internal energy per unit mass, of at least that of ionized gas at a minimum
 * temperature, at which heated gas carries its heat across its kernel as a sound wave before
 * radiating it, so the heating drives the gas around it instead of shining away. Denser gas
 * radiates faster and needs hotter heating, Dalla Vecchia & Schaye 2012.
 */
export function lastingEnergy(density: number, smoothing: number, metals: number, minimum: number) {
  let energy = energyOf(minimum, IONIZED_WEIGHT);
  for (let i = 0; i < 40; i++) {
    const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
    if (energy / coolingRate(density, energy, metals) >= smoothing / sound) break;
    energy *= 10 ** 0.1;
  }
  return energy;
}

/**
 * How far gas would be from an energy it ends the step with, had it radiated at that energy's
 * rate the whole step. Zero at the answer.
 */
function miss(energy: number) {
  return energy - step.start + step.delta * coolingRate(step.density, energy, step.metals);
}

/**
 * The internal energy per unit mass gas ends a step of delta megayears with, from the energy,
 * density and metal mass fraction it started with.
 */
function cool(delta: number, start: number, density: number, metals: number) {
  step.delta = delta;
  step.start = start;
  step.density = density;
  step.metals = metals;

  // Brackets the answer within a factor of 1.1, below the start when the gas cools and above it
  // when it heats
  let low = start;
  let high = start;
  let lowMiss = miss(low);
  let highMiss = lowMiss;
  for (let i = 0; i < 100 && lowMiss > 0; i++) {
    high = low;
    highMiss = lowMiss;
    low /= 1.1;
    lowMiss = miss(low);
  }
  for (let i = 0; i < 100 && highMiss < 0; i++) {
    low = high;
    lowMiss = highMiss;
    high *= 1.1;
    highMiss = miss(high);
  }

  // Narrows the bracket to where a line through its ends crosses zero, halving the miss kept at
  // an end that stays put twice running so both ends close in, the Illinois method
  let energy = lowMiss > 0 ? low : high;
  let side = 0;
  for (let i = 0; i < 100 && lowMiss <= 0 && highMiss > lowMiss; i++) {
    energy = (low * highMiss - high * lowMiss) / (highMiss - lowMiss);
    const middle = miss(energy);
    if (Math.abs(middle) <= 1e-6 * energy) break;
    if (middle > 0) {
      high = energy;
      highMiss = middle;
      if (side > 0) lowMiss /= 2;
      side = 1;
    } else {
      low = energy;
      lowMiss = middle;
      if (side < 0) highMiss /= 2;
      side = -1;
    }
  }
  return Math.max(energy, floorEnergy(hydrogenDensity(density)));
}

/**
 * Gas whose step ended radiates and absorbs heat over that step, toward the temperature where
 * the two balance. Cooling time in dense gas can be far shorter than a step, so the energy is
 * solved for implicitly, the energy the gas ends the step with sets the rate it changed at, the
 * way GADGET does, Katz et al. 1996.
 */
export function coolGas(world: World) {
  const { now } = world.get(Time)!;
  world.query(Gas, R(Clock)).eachTable(({ energy, density, metals }, { start, end }, { count }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now) continue;
      energy[row] = cool((end[row] - start[row]) * TICK, energy[row], density[row], metals[row]);
    }
  });
}
