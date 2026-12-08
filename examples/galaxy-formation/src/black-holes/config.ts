// A black hole is seeded at 10^5/h solar masses, Springel et al. 2005 and Schaye et al. 2015. How
// the first ones formed is not settled, so the seed stands in for it
export const SEED_MASS = 1.475e5;

// The share of the rest mass energy of infalling gas a thin accretion disk radiates, Shakura &
// Sunyaev 1973
export const RADIATIVE_EFFICIENCY = 0.1;
// The share of that radiation which heats the surrounding gas, set so black holes land on the
// observed relation between their mass and their galaxy's, Booth & Schaye 2009
export const COUPLING_EFFICIENCY = 0.15;
// Feedback heats one gas particle at a time by at least this many kelvin, hot enough that it
// cannot radiate the energy away before it moves, Booth & Schaye 2009, Schaye et al. 2015
export const HEATING_TEMPERATURE = 10 ** 8.5;
// How fast an accretion disk drains, in the angular momentum limit of Rosas-Guevara et al. 2015.
// Disk viscosity is not resolved, so EAGLE set it to match the observed black hole mass function,
// Schaye et al. 2015
export const DISK_VISCOSITY = 2 * Math.PI;
