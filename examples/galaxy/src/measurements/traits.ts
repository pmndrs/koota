import { trait } from 'koota';

// The galaxy as a whole, as it was last measured. Masses are in solar masses, the radius holding
// half the stars' mass in kpc and the star formation rate in solar masses per Myr. Counts are
// simulation particles of each kind and metallicity is the share of the gas mass in metals.
// Rotation is the stars' mean orbital speed as a share of the circular speed, 1 for a cold disk
// and near 0 for a ball of random orbits. Due is the simulation time of the next measurement, in
// Myr
export const Measurements = trait({
  stellarMass: 0,
  gasMass: 0,
  darkMatterMass: 0,
  starCount: 0,
  gasCount: 0,
  darkMatterCount: 0,
  metallicity: 0,
  halfMassRadius: 0,
  rotation: 0,
  formationRate: 0,
  due: 0,
});
