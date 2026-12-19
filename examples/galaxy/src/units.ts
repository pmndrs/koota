// The simulation measures length in kiloparsecs, mass in solar masses and time in megayears.
// Physical constants are given in SI and converted here once, so every equation elsewhere reads
// in simulation units.

export const KILOPARSEC = 3.085677581491367e19; // m
export const MEGAYEAR = 3.15576e13; // s
export const SOLAR_MASS = 1.98841e30; // kg
// Solar metal mass fraction, Asplund et al. (2009). https://arxiv.org/abs/0909.0948
export const SOLAR_METALLICITY = 0.0134;
// One unit of velocity, a kiloparsec per megayear, is about 978 km/s
export const VELOCITY = KILOPARSEC / MEGAYEAR; // m/s
export const KM_PER_S = 1000 / VELOCITY;
// One unit of energy, a solar mass moving at a kiloparsec per megayear
export const ENERGY = SOLAR_MASS * VELOCITY ** 2; // J

export const G = (6.6743e-11 * SOLAR_MASS * MEGAYEAR ** 2) / KILOPARSEC ** 3;
export const LIGHT_SPEED = 299_792_458 / VELOCITY;
export const PROTON_MASS = 1.67262192e-27; // kg
export const BOLTZMANN = 1.380649e-23; // J/K
export const THOMSON_CROSS_SECTION = 6.6524587e-29; // m²

// The mass fraction of hydrogen in gas left from the Big Bang, the rest being helium, from the
// helium fraction of 0.2454 that Planck 2018 infers. https://arxiv.org/abs/1807.06209
export const HYDROGEN_FRACTION = 0.7546;
// Helium atoms per hydrogen atom
export const HELIUM = (1 - HYDROGEN_FRACTION) / (4 * HYDROGEN_FRACTION);
// The mean particle mass in proton masses of neutral gas, about 1.23, and of fully ionized gas,
// about 0.59, where each atom has given up its electrons as extra particles
export const NEUTRAL_WEIGHT = (1 + 4 * HELIUM) / (1 + HELIUM);
export const IONIZED_WEIGHT = (1 + 4 * HELIUM) / (2 + 3 * HELIUM);
// Gas is monatomic and ideal
export const ADIABATIC_INDEX = 5 / 3;

/** The internal energy per unit mass of gas of a mean particle mass at a temperature in kelvin. */
export function energyOf(temperature: number, weight: number) {
  return (BOLTZMANN * temperature) / ((ADIABATIC_INDEX - 1) * weight * PROTON_MASS * VELOCITY ** 2);
}

/** Ideal gas pressure and sound speed from the internal energy per unit mass. */
export function pressureOf(density: number, energy: number) {
  return (ADIABATIC_INDEX - 1) * density * energy;
}

export function soundSpeedOf(energy: number) {
  return Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
}

/** Hydrogen atoms per cubic centimeter in gas of a given mass density. */
export function hydrogenDensity(density: number) {
  return (HYDROGEN_FRACTION * density * SOLAR_MASS) / KILOPARSEC ** 3 / PROTON_MASS / 1e6;
}
