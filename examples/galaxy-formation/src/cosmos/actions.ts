import { createActions, R, type World } from 'koota';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { DarkMatter } from '../dark-matter/traits';
import { NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { Clock } from '../time/traits';
import { ADIABATIC_INDEX } from '../units';
import {
  BARYON_FRACTION,
  DARK_MATTER_COUNT,
  GAS_COUNT,
  HALO_MASS,
  SPIN,
  VIRIAL_RADIUS,
  VIRIAL_SPEED,
} from './config';
import { densityAt, radialDispersion2, sampleRadius, sampleSpeed, TOTAL_MASS } from './hernquist';

const point = { x: 0, y: 0, z: 0 };

function randomDirection(length: number) {
  const z = Math.random() * 2 - 1;
  const angle = Math.random() * 2 * Math.PI;
  const ring = Math.sqrt(1 - z * z);
  point.x = length * ring * Math.cos(angle);
  point.y = length * ring * Math.sin(angle);
  point.z = length * z;
  return point;
}

/** Dark matter in balance, with speeds drawn from the halo's distribution function. */
function seedHalo(world: World) {
  const mass = (HALO_MASS * (1 - BARYON_FRACTION)) / DARK_MATTER_COUNT;
  for (let i = 0; i < DARK_MATTER_COUNT; i++) {
    const r = sampleRadius();
    const { x, y, z } = randomDirection(r);
    world.spawn(
      DarkMatter,
      Position({ x, y, z }),
      Velocity(randomDirection(sampleSpeed(r))),
      Mass({ value: mass }),
      Acceleration,
      Clock
    );
  }
}

/**
 * Hot gas follows the halo's profile, so it is in hydrostatic balance when its pressure over its
 * density equals the halo's radial velocity dispersion, the same balance the dark matter's random
 * motion holds, as in Kaufmann et al. 2007. It sits near the virial temperature, about a million
 * kelvin. It is gas left from the Big Bang, so every metal in it comes from the stars that form.
 */
function seedGas(world: World) {
  const mass = (HALO_MASS * BARYON_FRACTION) / GAS_COUNT;
  const positions: { x: number; y: number; z: number; r: number; axis: number }[] = [];
  for (let i = 0; i < GAS_COUNT; i++) {
    const r = sampleRadius();
    const { x, y, z } = randomDirection(r);
    positions.push({ x, y, z, r, axis: Math.hypot(x, z) || 1e-3 });
  }

  // Halos share one distribution of specific angular momentum, M(<j) = Mμj/(j0 + j), with μ near
  // 1.25. It is spread over cylinders around the spin axis, the gas nearer the axis holding less.
  // Its mean, j0 b(μ), is the spin parameter times √2 times virial speed and radius, Bullock et al.
  // 2001
  const mu = 1 + 10 ** -0.6;
  const b = -mu * Math.log(1 - 1 / mu) - 1;
  const j0 = (Math.SQRT2 * SPIN * VIRIAL_SPEED * VIRIAL_RADIUS) / b;
  positions.sort((a, b) => a.axis - b.axis);

  positions.forEach(({ x, y, z, r, axis }, rank) => {
    const share = (rank + 0.5) / GAS_COUNT;
    const speed = (j0 * share) / (mu - share) / axis;
    // The gas density is the baryon share of the halo's, which sets the first smoothing length
    const density = (BARYON_FRACTION * HALO_MASS * densityAt(r)) / TOTAL_MASS;
    world.spawn(
      Gas({
        energy: radialDispersion2(r) / (ADIABATIC_INDEX - 1),
        smoothing: Math.cbrt((3 * NEIGHBORS * mass) / (4 * Math.PI * density)),
      }),
      Position({ x, y, z }),
      Velocity({ x: (speed * z) / axis, y: 0, z: (-speed * x) / axis }),
      Mass({ value: mass }),
      Acceleration,
      Clock
    );
  });
}

/**
 * Moves one kind of matter so its center of mass sits still at the origin. Random sampling leaves
 * a small net drift, and the gas would fall toward a halo drifting away from it.
 */
function center(world: World, kind: typeof DarkMatter | typeof Gas) {
  const sum = { mass: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const matter = world.query(kind, Position, Velocity, Mass);
  matter.select(R(Position, Velocity, Mass)).eachTable((position, velocity, mass, { count }) => {
    for (let row = 0; row < count; row++) {
      const m = mass.value[row];
      sum.mass += m;
      sum.x += position.x[row] * m;
      sum.y += position.y[row] * m;
      sum.z += position.z[row] * m;
      sum.vx += velocity.x[row] * m;
      sum.vy += velocity.y[row] * m;
      sum.vz += velocity.z[row] * m;
    }
  });
  matter.select(Position, Velocity).eachTable((position, velocity, { count }) => {
    for (let row = 0; row < count; row++) {
      position.x[row] -= sum.x / sum.mass;
      position.y[row] -= sum.y / sum.mass;
      position.z[row] -= sum.z / sum.mass;
      velocity.x[row] -= sum.vx / sum.mass;
      velocity.y[row] -= sum.vy / sum.mass;
      velocity.z[row] -= sum.vz / sum.mass;
    }
  });
}

export const cosmosActions = createActions((world) => ({
  /** Fills the world with a halo of dark matter and the hot gas held in it, both at rest. */
  initialize: () => {
    seedHalo(world);
    seedGas(world);
    center(world, DarkMatter);
    center(world, Gas);
  },
}));
