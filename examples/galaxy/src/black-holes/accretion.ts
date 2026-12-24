import type { Cursor } from 'koota';
import { G, KILOPARSEC, LIGHT_SPEED, PROTON_MASS, SOLAR_MASS, THOMSON_CROSS_SECTION } from '../units';
import { COUPLING_EFFICIENCY, DISK_VISCOSITY, RADIATIVE_EFFICIENCY } from './config';
import type { survey } from './surroundings';
import type { BlackHole } from './traits';

// Light pushes on the electrons of infalling gas, and once its push matches gravity's pull no more
// gas can fall in. At that Eddington limit a black hole of mass M takes in M over this many
// megayears times the radiative efficiency, about 450
const EDDINGTON_TIME =
  ((THOMSON_CROSS_SECTION / KILOPARSEC ** 2 / (PROTON_MASS / SOLAR_MASS)) * LIGHT_SPEED) /
  (4 * Math.PI * G);

/**
 * A black hole draws in gas at the Bondi & Hoyle rate, the gas inside the radius where its pull
 * beats the gas's thermal and bulk motion, 4πG²M²ρ / (c² + v²)^(3/2), Bondi 1952. Gas that circles
 * the black hole must first lose its angular momentum through an accretion disk. When the gas
 * circles faster than sound crosses it, that is slower than the free fall Bondi assumes, by
 * (c / V_φ)³ over the disk's viscosity, Rosas-Guevara et al. 2015. A rotating disk of gas therefore
 * feeds the black hole only a trickle. Radiation caps the rate at the Eddington limit.
 * Relative motion, Bondi & Hoyle (1944). https://doi.org/10.1093/mnras/104.5.273
 * Spherical inflow, Bondi (1952). https://doi.org/10.1093/mnras/112.2.195
 * Angular momentum, Rosas-Guevara et al. (2015). https://doi.org/10.1093/mnras/stv2056
 */
export function accrete(
  hole: Cursor<typeof BlackHole>,
  gas: ReturnType<typeof survey>,
  delta: number,
  particleMass: number
) {
  const motion2 = gas.soundSpeed ** 2 + gas.speed ** 2;
  const bondi =
    motion2 > 0 ? (4 * Math.PI * G * G * hole.mass ** 2 * gas.density) / motion2 ** 1.5 : 0;
  const circulation = gas.rotation > 0 ? (gas.soundSpeed / gas.rotation) ** 3 / DISK_VISCOSITY : 1;
  const eddington = hole.mass / (RADIATIVE_EFFICIENCY * EDDINGTON_TIME);
  const supply = gas.available + Math.max(0, particleMass - hole.mass);
  const limit = delta > 0 ? supply / ((1 - RADIATIVE_EFFICIENCY) * delta) : Infinity;
  const rate = Math.min(bondi * Math.min(circulation, 1), eddington, limit);

  // What the accretion disk radiates never reaches the black hole, and a share of it heats the gas
  const grown = (1 - RADIATIVE_EFFICIENCY) * rate * delta;
  hole.mass += grown;
  // Gas hands over its angular momentum at the same inner orbit whichever way it turned
  const [x, y, z] = gas.inflow.gasRotation;
  const turning = Math.hypot(x, y, z);
  const share = turning > 0 ? grown / turning : 0;
  hole.spin.$0 += share * x;
  hole.spin.$1 += share * y;
  hole.spin.$2 += share * z;
  hole.bondiRadius = motion2 > 0 ? (G * hole.mass) / motion2 : 0;
  hole.reservoir += COUPLING_EFFICIENCY * RADIATIVE_EFFICIENCY * rate * LIGHT_SPEED ** 2 * delta;
  hole.accretionRate = rate;
  hole.eddingtonRatio = rate / eddington;
}
