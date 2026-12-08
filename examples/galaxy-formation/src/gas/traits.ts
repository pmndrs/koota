import { trait } from 'koota';

// Energy is the internal energy per unit mass, and energyRate how fast compression and shocks
// change it. Smoothing is the radius of the particle's kernel. Density, pressure and sound speed
// follow from these each step. Balsara is the share of viscosity the flow gets, near one in
// shocks and near zero in shearing flow like a turning disk. Metals is the mass fraction of
// elements heavier than helium. Index is the particle's place in the neighbor tree this step
export const Gas = trait({
  energy: 0,
  energyRate: 0,
  smoothing: 0,
  density: 0,
  pressure: 0,
  soundSpeed: 0,
  balsara: 1,
  metals: 0,
  index: 0,
});

export type GasRecord = {
  energy: number;
  energyRate: number;
  smoothing: number;
  density: number;
  pressure: number;
  soundSpeed: number;
  balsara: number;
  metals: number;
  index: number;
};
