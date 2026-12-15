import type { TraitRecord } from 'koota';
import type { Star } from './traits';

/**
 * The share of a cluster's birth mass its stars have shed by an age in megayears, through winds,
 * supernovae and planetary nebulae, for a Chabrier initial mass function. A fifth is gone within
 * 30 million years and half within 10 billion, Leitner & Kravtsov 2011.
 */
function shed(age: number) {
  return 0.046 * Math.log(age / 0.276 + 1);
}

/**
 * Type Ia supernovae a cluster has had per solar mass of birth mass by an age in megayears. White
 * dwarfs pulled over the Chandrasekhar mass by a companion explode after an exponential spread of
 * delays, Schaye et al. 2015, near the observed 2 per 1000 solar masses, Maoz & Mannucci 2012.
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
  // without ejecting, Vincenzo et al. 2016. It leaves the stars and cold gas as rich in metals
  // as observed galaxies of this mass. Each Type Ia supernova blows its 1.4 solar mass white
  // dwarf apart as iron and other metals
  const ejected = returned + 1.4 * explosions;
  const metals = returned * (star.metals + (0.03 * (1 - 0.445)) / 0.445) + 1.4 * explosions;
  return { ejected, metals };
}
