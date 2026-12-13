import { f64, trait } from 'koota';
import { createGasTree } from './tree';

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

// Positions and kernel radii from the start of this step, shared by gas, stars and black holes.
export const GasTree = trait(createGasTree);
