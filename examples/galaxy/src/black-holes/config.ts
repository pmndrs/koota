// EAGLE seed mass of 10^5/h solar masses, Schaye et al. (2015). https://arxiv.org/abs/1407.7040
export const SEED_MASS = 1.475e5;

// Assume a thin disk radiates 10% of the rest energy. See Shakura & Sunyaev (1973).
// https://ui.adsabs.harvard.edu/abs/1973A%26A....24..337S/abstract
export const RADIATIVE_EFFICIENCY = 0.1;
// The share of that radiation which heats the surrounding gas, set so black holes land on the
// observed relation between their mass and their galaxy's, Booth & Schaye 2009.
// https://doi.org/10.1111/j.1365-2966.2009.15043.x
export const COUPLING_EFFICIENCY = 0.15;
// Feedback heats one gas particle at a time by at least this many kelvin, hot enough that it
// cannot radiate the energy away before it moves, Booth & Schaye 2009, Schaye et al. 2015
export const HEATING_TEMPERATURE = 10 ** 8.5;
// How fast an accretion disk drains, in the angular momentum limit of Rosas-Guevara et al. 2015.
// Disk viscosity is not resolved, so EAGLE set it to match the observed black hole mass function,
// Schaye et al. 2015
export const DISK_VISCOSITY = 2 * Math.PI;

// Use 5 pc softening for close hole-hole and hole-star forces. This sets the numerical merger scale.
export const PAIR_SOFTENING = 0.005;
