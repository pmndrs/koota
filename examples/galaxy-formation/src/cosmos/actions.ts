import { createActions, Not, Or, R, type World } from 'koota';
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

function randomDirection(length: number) {
  const z = Math.random() * 2 - 1;
  const angle = Math.random() * 2 * Math.PI;
  const ring = Math.sqrt(1 - z * z);
  return { x: length * ring * Math.cos(angle), y: length * ring * Math.sin(angle), z: length * z };
}

/** Dark matter in balance, with speeds drawn from the halo's distribution function. */
function seedHalo(world: World) {
  const halo = world.query(DarkMatter, Position, Velocity, Mass, Not(Clock));
  const mass = (HALO_MASS * (1 - BARYON_FRACTION)) / halo.length;
  halo.eachTable((position, velocity, { value }, { count }) => {
    value.fill(mass, 0, count);
    for (let row = 0; row < count; row++) {
      const r = sampleRadius();
      const p = randomDirection(r);
      position.x[row] = p.x;
      position.y[row] = p.y;
      position.z[row] = p.z;
      const v = randomDirection(sampleSpeed(r));
      velocity.x[row] = v.x;
      velocity.y[row] = v.y;
      velocity.z[row] = v.z;
    }
  });
}

/**
 * Hot gas follows the halo's profile, so it is in hydrostatic balance when its pressure over its
 * density equals the halo's radial velocity dispersion, the same balance the dark matter's random
 * motion holds, as in Kaufmann et al. 2007. It sits near the virial temperature, about a million
 * kelvin. It is gas left from the Big Bang, so every metal in it comes from the stars that form.
 */
function seedGas(world: World) {
  const particles = world.query(Gas, Position, Velocity, Mass, Not(Clock));
  const total = particles.length;
  const mass = (HALO_MASS * BARYON_FRACTION) / total;
  const positions: { x: number; y: number; z: number; r: number; axis: number }[] = [];
  for (let i = 0; i < total; i++) {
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

  particles.eachTable((gas, position, velocity, { value }, { count, offset }) => {
    value.fill(mass, 0, count);
    for (let row = 0; row < count; row++) {
      const rank = offset + row;
      const { x, y, z, r, axis } = positions[rank];
      const share = (rank + 0.5) / total;
      const speed = (j0 * share) / (mu - share) / axis;
      position.x[row] = x;
      position.y[row] = y;
      position.z[row] = z;
      velocity.x[row] = (speed * z) / axis;
      velocity.z[row] = (-speed * x) / axis;
      // The gas density is the baryon share of the halo's, which sets the first smoothing length
      const density = (BARYON_FRACTION * HALO_MASS * densityAt(r)) / TOTAL_MASS;
      gas.energy[row] = radialDispersion2(r) / (ADIABATIC_INDEX - 1);
      gas.smoothing[row] = Math.cbrt((3 * NEIGHBORS * mass) / (4 * Math.PI * density));
    }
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
    for (let i = 0; i < DARK_MATTER_COUNT; i++) world.spawn(DarkMatter);
    for (let i = 0; i < GAS_COUNT; i++) world.spawn(Gas);
    // Only new particles lack a clock. Fill their initial conditions before they start stepping.
    const particles = world.query(Or(DarkMatter, Gas), Not(Clock));
    particles.add(Position, Velocity, Mass);
    seedHalo(world);
    seedGas(world);
    particles.add(Acceleration, Clock);
    center(world, DarkMatter);
    center(world, Gas);
  },
}));
