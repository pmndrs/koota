import { f64, i32, trait } from 'koota';
import { NEIGHBORS } from './kernel';

// Energy is the internal energy per unit mass, and energyRate how fast compression and shocks
// change it. Smoothing is the kernel radius. Density, pressure and sound speed are samples from
// the last force solve, before heating and cooling. Balsara is the share of viscosity, near one in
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
  // Direct radiation in W/m². The first three components point toward the
  // sources weighted by flux. The fourth sums the flux from all directions.
  incident: f64([0, 0, 0, 0]),
});

// Pairs can span tables. Worker inputs follow the concatenated body tables, indexed
// by sourceIndex for each leaf slot. Sleeping particles keep their last known state.
export const GasParticle = trait({
  mass: f64.shared(0),
  vx: f64.shared(0),
  vy: f64.shared(0),
  vz: f64.shared(0),
  energy: f64.shared(0),
  density: f64.shared(0),
  pressure: f64.shared(0),
  term: f64.shared(0),
  sound: f64.shared(0),
  balsara: f64.shared(0),
});

// Each active particle writes one force and its neighbors for the step limits.
export const GasForce = trait({
  ax: f64.shared(0),
  ay: f64.shared(0),
  az: f64.shared(0),
  heating: f64.shared(0),
  courant: f64.shared(0),
  // Each point owns an offset. Only active points need space for a count and indices.
  neighborStart: i32.shared(-1),
  // A count and then up to 2 * NEIGHBORS - 2 indices. The length is stated for the type, which
  // needs a fixed stride.
  neighbors: i32.shared(
    Array<number>(2 * NEIGHBORS - 1).fill(0) as [number, ...number[]] & { length: 127 }
  ),
});

// The first slots of cut list the sleeping particles whose step a neighbor shortened.
export const GasStep = trait({
  step: f64(0),
  limit: f64(Infinity),
  cut: i32(0),
});
