import { G } from '../units';
import { CONCENTRATION, HALO_MASS, VIRIAL_RADIUS } from './config';

// Cosmological halos follow the NFW profile, whose mass grows without limit. The Hernquist profile
// matches it in the middle, where the galaxy forms, yet has a finite mass and closed forms for
// its potential, velocity dispersion and distribution function.
// NFW, Navarro, Frenk & White (1997). https://arxiv.org/abs/astro-ph/9611107
// Hernquist (1990). https://doi.org/10.1086/168845

const c = CONCENTRATION;
// The scale radius that gives an NFW halo's central density when the total mass is the halo mass,
// Springel, Di Matteo & Hernquist (2005), Eq. 2. https://arxiv.org/abs/astro-ph/0411108
const matched = (VIRIAL_RADIUS / c) * Math.sqrt(2 * (Math.log(1 + c) - c / (1 + c)));
// This halo holds its whole mass inside the virial radius, so its total is larger. A larger scale
// radius keeps the same central density, which leaves 10 to 15% more mass than NFW inside 20 kpc.
export const SCALE_RADIUS = (matched * VIRIAL_RADIUS) / (VIRIAL_RADIUS - matched);
// The total mass that leaves the halo mass inside the virial radius
export const TOTAL_MASS = (HALO_MASS * (VIRIAL_RADIUS + SCALE_RADIUS) ** 2) / VIRIAL_RADIUS ** 2;

const a = SCALE_RADIUS;
const M = TOTAL_MASS;

export function densityAt(r: number) {
  return (M * a) / (2 * Math.PI * r * (r + a) ** 3);
}

export function massWithin(r: number) {
  return (M * r * r) / (r + a) ** 2;
}

/** The binding potential, the negative of the gravitational potential. */
export function bindingAt(r: number) {
  return (G * M) / (r + a);
}

/** Draws a radius inside the virial radius with the profile's mass distribution. */
export function sampleRadius() {
  const root = Math.sqrt(Math.random()) * (VIRIAL_RADIUS / (VIRIAL_RADIUS + a));
  return (a * root) / (1 - root);
}

/** The radial velocity dispersion of an isotropic halo, Hernquist 1990 equation 10. */
export function radialDispersion2(r: number) {
  const x = r / a;
  return (
    ((G * M) / (12 * a)) *
    (12 * x * (1 + x) ** 3 * Math.log((1 + x) / x) -
      (x / (1 + x)) * (25 + 52 * x + 42 * x * x + 12 * x ** 3))
  );
}

/**
 * The isotropic distribution function up to a constant, Hernquist 1990 equation 17, for a body
 * bound by an energy per unit mass. It gives how many bodies move with each speed at each place.
 */
function distribution(binding: number) {
  const q = Math.sqrt((binding * a) / (G * M));
  if (q <= 0 || q >= 1) return 0;
  const q2 = q * q;
  return (
    (3 * Math.asin(q) + q * Math.sqrt(1 - q2) * (1 - 2 * q2) * (8 * q2 * q2 - 8 * q2 - 3)) /
    (1 - q2) ** 2.5
  );
}

/**
 * Draws a speed for a body at a radius from the distribution function, so the halo starts in
 * balance. The chance of a speed v is v² times the distribution at the energy it leaves.
 */
export function sampleSpeed(r: number) {
  const binding = bindingAt(r);
  const escape = Math.sqrt(2 * binding);
  const weight = (v: number) => v * v * distribution(binding - (v * v) / 2);

  let peak = 0;
  for (let i = 1; i < 64; i++) peak = Math.max(peak, weight((escape * i) / 64));
  peak *= 1.1;

  while (true) {
    const v = Math.random() * escape;
    if (Math.random() * peak < weight(v)) return v;
  }
}
