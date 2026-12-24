import { f64, trait } from 'koota';

// Mass is the black hole's own mass in solar masses. The body's Mass also holds the gas about to
// fall in, which the black hole swallows as it grows past it. Accretion rate is in solar masses
// per megayear, the Eddington ratio is that rate over the most radiation pressure allows, and the
// reservoir is the feedback energy saved up until it can heat a gas particle
export const BlackHole = trait({
  id: 1,
  // Keeps a focused companion identifiable even through several mergers in one frame.
  mergedIds: () => [] as number[],
  mass: f64(0),
  // Current stellar mass bound within the nuclear aperture, already carried by the stars.
  nuclearMass: f64(0),
  accretionRate: f64(0),
  eddingtonRatio: f64(0),
  reservoir: f64(0),
  // Bolometric power in watts, radii in kpc and inner orbital period in seconds.
  luminosity: f64(0),
  gravitationalRadius: f64(0),
  diskRadius: f64(0),
  dustRadius: f64(0),
  // Kernel estimate at the hole in solar masses per cubic kpc, sampled out to inflowRadius.
  gasDensity: f64(0),
  innerPeriod: f64(0),
  diskAxis: f64([0, 1, 0]),
  thinFraction: f64(0),
  // Relative flux at direction cosine μ is a + b |μ| (1 + 2 |μ|).
  radiationPattern: f64([1, 0]),
  // Inward flux (M☉/Myr) in the outer half of the gas kernel, its outer radius (kpc)
  // and the mean inward speed (kpc/Myr). Only a fraction reaches the black hole.
  inflowRate: f64(0),
  inflowRadius: f64(0),
  inflowSpeed: f64(0),
  // Rotation vector in kpc/Myr and the first two angular modes of the incoming gas.
  gasRotation: f64([0, 0, 0]),
  inflowPattern: f64([0, 0, 0, 0]),
  // Accumulated inward travel in log radius and signed azimuth in radians.
  inflowPhase: f64(0),
  inflowRotation: f64(0),
  circulation: f64([0, 0, 0]),
  // Accreted mass weighted by the gas rotation axis approximates the disk orientation.
  // Inner disk alignment, Bardeen & Petterson (1975). https://doi.org/10.1086/181711
  spin: f64([0, 0, 0]),
  // Inside this radius (kpc) the black hole's pull beats the gas's own motion, Bondi 1952.
  bondiRadius: f64(0),
});

// Where black holes heated the gas around them this step
export const Outbursts = trait(() => [] as { x: number; y: number; z: number }[]);
