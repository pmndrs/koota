import { energyOf, HELIUM, IONIZED_WEIGHT, NEUTRAL_WEIGHT } from '../units';

// The ultraviolet light of all the quasars and galaxies in the universe today, Haardt & Madau
// 2012. Each is the rate per atom at which it ionizes neutral hydrogen, neutral helium and singly
// ionized helium, in 1/s, and the heat each ionization leaves behind, in erg/s per atom
// https://doi.org/10.1088/0004-637X/746/2/125
const background = {
  hydrogen: 2.28e-14,
  helium: 1.24e-14,
  ionizedHelium: 5.55e-16,
  heatHydrogen: 1.424e-25,
  heatHelium: 1.794e-25,
  heatIonizedHelium: 1.826e-26,
};

/**
 * The share of the background that reaches gas of a hydrogen density in atoms per cm³. Gas a few
 * times denser than 5 × 10^-4 atoms per cm³ at 10^4 K holds enough neutral hydrogen across its own
 * Jeans length to absorb the light before it gets in, Rahmati et al. 2013. Their fit is for
 * redshifts 1 to 5 and is used here with today's background. The same share is applied to helium.
 * https://doi.org/10.1093/mnras/stt066
 */
function shielding(hydrogen: number, temperature: number) {
  const ratio = hydrogen / (5.1e-4 * (temperature / 1e4) ** 0.17);
  return 0.98 * (1 + ratio ** 1.64) ** -2.28 + 0.02 * (1 + ratio) ** -0.84;
}

// Abundances per hydrogen atom from the last solve
const state = { h0: 0, h1: 0, he0: 0, he1: 0, he2: 0, electrons: 1 };

/**
 * Hydrogen and helium in ionization equilibrium at a hydrogen density and temperature. Electrons
 * knocking electrons off atoms and ultraviolet light stripping them balance ions catching them
 * back. The light's rate per ion meeting an electron falls as electrons grow more common, so the
 * electron density is iterated to agree with the abundances it gives. Katz, Weinberg & Hernquist
 * 1996, equations 33 to 38. https://doi.org/10.1086/192305
 */
function solve(hydrogen: number, t: number) {
  const root = Math.sqrt(t);
  const t3 = t / 1e3;
  const t6 = t / 1e6;
  const highDensity = 1 / (1 + Math.sqrt(t / 1e5));
  const recombination = t3 ** -0.2 / (1 + t6 ** 0.7);
  const dielectronic = t ** -1.5 * Math.exp(-470_000 / t) * (1 + 0.3 * Math.exp(-94_000 / t));

  // Recombination and collisional ionization coefficients in cm³/s
  const recombineH = (8.4e-11 / root) * recombination;
  const recombineHe = 1.5e-10 * t ** -0.6353 + 1.9e-3 * dielectronic;
  const recombineHe2 = (3.36e-10 / root) * recombination;
  const ionizeH = 5.85e-11 * root * Math.exp(-157_809.1 / t) * highDensity;
  const ionizeHe = 2.38e-11 * root * Math.exp(-285_335.4 / t) * highDensity;
  const ionizeHe1 = 5.68e-12 * root * Math.exp(-631_515 / t) * highDensity;

  const share = shielding(hydrogen, t);
  let electrons = 1;
  for (let i = 0; i < 200; i++) {
    // Photoionizations per ion over electrons per cm³, comparable to the collisional coefficients
    const free = Math.max(electrons * hydrogen, 1e-30);
    const lightH = (share * background.hydrogen) / free;
    const lightHe = (share * background.helium) / free;
    const lightHe1 = (share * background.ionizedHelium) / free;

    state.h0 = recombineH / (recombineH + ionizeH + lightH);
    state.h1 = 1 - state.h0;
    state.he1 =
      HELIUM / (1 + recombineHe / (ionizeHe + lightHe) + (ionizeHe1 + lightHe1) / recombineHe2);
    state.he0 = (state.he1 * recombineHe) / (ionizeHe + lightHe);
    state.he2 = (state.he1 * (ionizeHe1 + lightHe1)) / recombineHe2;
    const next = state.h1 + state.he1 + 2 * state.he2;
    if (Math.abs(next - electrons) < 1e-6 * electrons) break;
    electrons = (electrons + next) / 2;
  }
  state.electrons = state.h1 + state.he1 + 2 * state.he2;
}

/**
 * The net rate gas radiates at, in erg cm³/s per hydrogen atom pair, once solve has set its
 * abundances. Electrons exciting neutral hydrogen dominate near 20,000 K and singly ionized helium
 * near 100,000 K. Once both are stripped only recombination and bremsstrahlung remain, so hotter
 * gas cools slowly. Electrons also lose heat scattering microwave background photons. The
 * ultraviolet background heats the gas by what is left of each photon's energy after it frees an
 * electron, so thin gas settles near 10^4 K where the two balance. Rate coefficients are from
 * Katz, Weinberg & Hernquist 1996, after Cen 1992. https://doi.org/10.1086/191630
 */
function netCooling(hydrogen: number, t: number) {
  const { h0, h1, he0, he1, he2, electrons } = state;
  const root = Math.sqrt(t);
  const highDensity = 1 / (1 + Math.sqrt(t / 1e5));
  const recombination = (t / 1e3) ** -0.2 / (1 + (t / 1e6) ** 0.7);
  const dielectronic = t ** -1.5 * Math.exp(-470_000 / t) * (1 + 0.3 * Math.exp(-94_000 / t));

  const excitation =
    7.5e-19 * Math.exp(-118_348 / t) * highDensity * h0 +
    5.54e-17 * t ** -0.397 * Math.exp(-473_638 / t) * highDensity * he1;
  const ionization =
    1.27e-21 * root * Math.exp(-157_809.1 / t) * highDensity * h0 +
    9.38e-22 * root * Math.exp(-285_335.4 / t) * highDensity * he0 +
    4.95e-22 * root * Math.exp(-631_515 / t) * highDensity * he1;
  const recombining =
    8.7e-27 * root * recombination * h1 +
    1.55e-26 * t ** 0.3647 * he1 +
    3.48e-26 * root * recombination * he2 +
    1.24e-13 * dielectronic * he1;
  const gaunt = 1.1 + 0.34 * Math.exp(-((5.5 - Math.log10(t)) ** 2) / 3);
  const bremsstrahlung = 1.42e-27 * gaunt * root * (h1 + he1 + 4 * he2);
  const compton = (5.41e-36 * t) / hydrogen;

  const heating =
    (shielding(hydrogen, t) *
      (h0 * background.heatHydrogen +
        he0 * background.heatHelium +
        he1 * background.heatIonizedHelium)) /
    hydrogen;
  return electrons * (excitation + ionization + recombining + bremsstrahlung + compton) - heating;
}

// The equilibrium tabulated by hydrogen density and internal energy per unit mass, each in steps of
// a fixed fraction of a decade. Each cell holds the log of the gas's temperature and its net
// cooling rate. A reader that looks gas up for itself, as a shader does, reads it the way lookUp
// does
export const table = {
  density: { from: -7, step: 0.1, count: 111 },
  energy: { from: 0, step: 0.01, count: 0 },
  temperature: new Float64Array(0),
  rate: new Float64Array(0),
};

function build() {
  const temperatures = { from: 3, step: 0.01, count: 651 };
  table.energy.from = Math.log10(energyOf(10 ** temperatures.from, NEUTRAL_WEIGHT));
  const top = Math.log10(
    energyOf(10 ** (temperatures.from + temperatures.step * (temperatures.count - 1)), IONIZED_WEIGHT)
  );
  table.energy.count = Math.floor((top - table.energy.from) / table.energy.step) + 1;
  const size = table.density.count * table.energy.count;
  table.temperature = new Float64Array(size);
  table.rate = new Float64Array(size);

  const logEnergy = new Float64Array(temperatures.count);
  const logTemperature = new Float64Array(temperatures.count);
  const rate = new Float64Array(temperatures.count);
  for (let row = 0; row < table.density.count; row++) {
    const hydrogen = 10 ** (table.density.from + row * table.density.step);
    for (let i = 0; i < temperatures.count; i++) {
      const log = temperatures.from + i * temperatures.step;
      const t = 10 ** log;
      solve(hydrogen, t);
      // The mean particle mass falls as atoms give up electrons
      const weight = (1 + 4 * HELIUM) / (1 + HELIUM + state.electrons);
      logEnergy[i] = Math.log10(energyOf(t, weight));
      logTemperature[i] = log;
      rate[i] = netCooling(hydrogen, t);
    }
    let i = 0;
    for (let column = 0; column < table.energy.count; column++) {
      const target = table.energy.from + column * table.energy.step;
      while (i < temperatures.count - 2 && logEnergy[i + 1] < target) i++;
      const t = Math.min(Math.max((target - logEnergy[i]) / (logEnergy[i + 1] - logEnergy[i]), 0), 1);
      const cell = row * table.energy.count + column;
      table.temperature[cell] = logTemperature[i] + (logTemperature[i + 1] - logTemperature[i]) * t;
      table.rate[cell] = rate[i] + (rate[i + 1] - rate[i]) * t;
    }
  }
}
build();

export const equilibrium = {
  logTemperature: 0,
  rate: 0,
  get temperature() {
    return 10 ** this.logTemperature;
  },
};

/**
 * Looks up gas at a hydrogen density in atoms per cm³ and an internal energy per unit mass,
 * setting equilibrium.temperature in kelvin and equilibrium.rate, its net cooling rate in erg
 * cm³/s per hydrogen atom pair, negative where the background heats it.
 */
export function lookUp(hydrogen: number, energy: number) {
  const { density, energy: axis } = table;
  const x = Math.min(
    Math.max((Math.log10(hydrogen) - density.from) / density.step, 0),
    density.count - 1.000001
  );
  const y = Math.min(
    Math.max((Math.log10(energy) - axis.from) / axis.step, 0),
    axis.count - 1.000001
  );
  const row = Math.floor(x);
  const column = Math.floor(y);
  const dx = x - row;
  const dy = y - column;
  const a = row * axis.count + column;
  const b = a + axis.count;
  const { temperature, rate } = table;
  equilibrium.logTemperature =
    (temperature[a] * (1 - dy) + temperature[a + 1] * dy) * (1 - dx) +
    (temperature[b] * (1 - dy) + temperature[b + 1] * dy) * dx;
  equilibrium.rate =
    (rate[a] * (1 - dy) + rate[a + 1] * dy) * (1 - dx) + (rate[b] * (1 - dy) + rate[b + 1] * dy) * dx;
}
