import { f64, trait } from 'koota';

// Mass is the black hole's own mass in solar masses. The body's Mass also holds the gas about to
// fall in, which the black hole swallows as it grows past it. Accretion rate is in solar masses
// per megayear, the Eddington ratio is that rate over the most radiation pressure allows, and the
// reservoir is the feedback energy saved up until it can heat a gas particle
export const BlackHole = trait({
  mass: f64(0),
  accretionRate: f64(0),
  eddingtonRatio: f64(0),
  reservoir: f64(0),
  // Inward flux (M☉/Myr) in the outer half of the gas kernel, its outer radius (kpc)
  // and the mean inward speed (kpc/Myr). Only a fraction reaches the black hole.
  inflowRate: f64(0),
  inflowRadius: f64(0),
  inflowSpeed: f64(0),
  // Rotation vector in kpc/Myr and the first two angular modes of the incoming gas.
  gasRotation: f64([0, 0, 0]),
  inflowPattern: f64([0, 0, 0, 0]),
});

// Where black holes heated the gas around them this step
export const Outbursts = trait(() => [] as { x: number; y: number; z: number }[]);
