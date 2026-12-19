import { f64, trait } from 'koota';

// Axis of rotation scaled by orbital radius in kpc, and angular speed in radians per Myr.
// The particle's Position and Velocity still belong to the galaxy's gravity solver.
// Sparse storage keeps the solver's body rows in their original order.
export const NuclearOrbit = trait({ x: f64(0), y: f64(0), z: f64(0), omega: f64(0) }).setStorage(
  'sparse'
);
