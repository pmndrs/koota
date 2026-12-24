import type { TraitRecord } from 'koota';
import type { Star } from './traits';

/**
 * The share of a cluster's birth mass its stars have shed by an age in megayears, through winds,
 * supernovae and planetary nebulae, for a Chabrier initial mass function. A fifth is gone within
 * 30 million years and half within 10 billion, Leitner & Kravtsov 2011.
 * https://doi.org/10.1088/0004-637X/734/1/48
 */
function shed(age: number) {
  return 0.046 * Math.log(age / 0.276 + 1);
}

/**
 * Cumulative Type Ia supernovae per solar mass of birth mass at an age in megayears.
 * Exponential delay model, Schaye et al. (2015). https://arxiv.org/abs/1407.7040
 * About two events per 1000 solar masses, Maoz & Mannucci (2012). https://arxiv.org/abs/1111.4492
 */
function typeIa(age: number) {
  return 2e-3 * (1 - Math.exp(-age / 2000));
}

export function ejecta(star: Readonly<TraitRecord<typeof Star>>, duration: number) {
  const before = Math.max(star.age - duration, 0);
  const returned = star.birthMass * (shed(star.age) - shed(before));
  const explosions = star.birthMass * (typeIa(star.age) - typeIa(before));
  // The returned gas carries the metals the stars were born with, and the new ones they
  // made, 0.03 of the mass left in stars for every mass returned, 0.445. That is half the
  // yield of a Chabrier initial mass function, as when stars above 40 solar masses collapse
  // without ejecting. For the dependence of the yield on the stellar mass range see
  // Vincenzo et al. (2016). https://doi.org/10.1093/mnras/stv2598
  // Here each Type Ia supernova returns 1.4 solar masses of iron and other metals.
  const ejected = returned + 1.4 * explosions;
  const metals = returned * (star.metals + (0.03 * (1 - 0.445)) / 0.445) + 1.4 * explosions;
  return { ejected, metals };
}
