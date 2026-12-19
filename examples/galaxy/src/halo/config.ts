import { G, KM_PER_S } from '../units';

// One gas particle for each of dark matter, as in EAGLE. Enough dark matter for a softening of about
// a kiloparsec, near the thickness of the disk, so the disk's own gravity can hold it thin, and
// enough gas that star formation in the late disk is still sampled by a few hundred particles
export const DARK_MATTER_COUNT = 40_000;
export const GAS_COUNT = 40_000;

// Gas and the stars it forms share a budget. Each population can start at twice its default.
export const MAX_GAS_COUNT = 2 * GAS_COUNT;
export const MAX_DARK_MATTER_COUNT = 2 * DARK_MATTER_COUNT;

// A halo the mass of the Milky Way's, in solar masses. Its mean density is 200 times the critical
// density of the universe
export const HALO_MASS = 1e12;

// Hubble constant in km/s/Mpc and baryon fraction, Planck 2018 VI. https://arxiv.org/abs/1807.06209
export const HUBBLE = 67.66;
export const BARYON_FRACTION = 0.02242 / (HUBBLE / 100) ** 2 / 0.3111;

// Median halo spin, Bullock et al. (2001). https://arxiv.org/abs/astro-ph/0011001
export const SPIN = 0.035;

const hubbleRate = (HUBBLE * KM_PER_S) / 1000;
const criticalDensity = (3 * hubbleRate ** 2) / (8 * Math.PI * G);
// The radius inside which the halo's mean density is 200 times critical, and the speed of a
// circular orbit there
export const VIRIAL_RADIUS = Math.cbrt((3 * HALO_MASS) / (4 * Math.PI * 200 * criticalDensity));
export const VIRIAL_SPEED = Math.sqrt((G * HALO_MASS) / VIRIAL_RADIUS);

// Concentration in Planck cosmology, Dutton & Macciò (2014). https://doi.org/10.1093/mnras/stu742
export const CONCENTRATION = 10 ** (0.905 - 0.101 * Math.log10((HALO_MASS * HUBBLE) / 100 / 1e12));
