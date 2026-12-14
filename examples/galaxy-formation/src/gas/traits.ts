import { f64, trait } from 'koota';
import { doubles, indices } from '../workers/buffers';

// Energy is the internal energy per unit mass, and energyRate how fast compression and shocks
// change it. Smoothing is the radius of the particle's kernel. Density, pressure and sound speed
// follow from these each step. Balsara is the share of viscosity the flow gets, near one in
// shocks and near zero in shearing flow like a turning disk. Metals is the mass fraction of
// elements heavier than helium
export const Gas = trait({
  energy: f64(0),
  energyRate: f64(0),
  smoothing: f64(0),
  density: f64(0),
  pressure: f64(0),
  soundSpeed: f64(0),
  balsara: f64(1),
  metals: f64(0),
});

// Pairs can span tables. These arrays follow the points added to the tree, including
// the last known state of sleeping particles.
export const GasParticles = trait(() => ({
  mass: doubles(0),
  vx: doubles(0),
  vy: doubles(0),
  vz: doubles(0),
  energy: doubles(0),
  density: doubles(0),
  pressure: doubles(0),
  term: doubles(0),
  sound: doubles(0),
  balsara: doubles(0),
}));

// Each active particle writes one force and its neighbors for the ordered step limits.
export const GasForces = trait(() => ({
  ax: doubles(0),
  ay: doubles(0),
  az: doubles(0),
  heating: doubles(0),
  courant: doubles(0),
  neighbors: indices(0),
}));

export const GasSteps = trait(() => ({
  active: indices(0),
  step: new Float64Array(0),
  limit: new Float64Array(0),
}));
