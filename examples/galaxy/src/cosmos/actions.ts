import { createActions, Index, Not, R, type TraitRecord, type World } from 'koota';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import {
  BARYON_FRACTION,
  DARK_MATTER_COUNT,
  GAS_COUNT,
  HALO_MASS,
  MAX_DARK_MATTER_COUNT,
  MAX_GAS_COUNT,
  SPIN,
  VIRIAL_RADIUS,
  VIRIAL_SPEED,
} from '../halo/config';
import { densityAt, radialDispersion2, sampleRadius, sampleSpeed } from '../halo/hernquist';
import { DarkMatter } from '../halo/traits';
import { Star } from '../stars/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { ADIABATIC_INDEX } from '../units';

function randomDirection(length: number) {
  const z = Math.random() * 2 - 1;
  const angle = Math.random() * 2 * Math.PI;
  const ring = Math.sqrt(1 - z * z);
  return { x: length * ring * Math.cos(angle), y: length * ring * Math.sin(angle), z: length * z };
}

/** Dark matter in balance, with speeds drawn from the halo's distribution function. */
function seedHalo(world: World) {
  const halo = world.query(DarkMatter, Position, Velocity, Mass, Not(Clock));
  halo.each((position, velocity, mass) => {
    mass.value = (HALO_MASS * (1 - BARYON_FRACTION)) / DARK_MATTER_COUNT;
    const r = sampleRadius();
    const p = randomDirection(r);
    position.x = p.x;
    position.y = p.y;
    position.z = p.z;
    const v = randomDirection(sampleSpeed(r));
    velocity.x = v.x;
    velocity.y = v.y;
    velocity.z = v.z;
  });
}

/**
 * Hot gas follows the halo's profile, so it is in hydrostatic balance when its pressure over its
 * density equals the halo's radial velocity dispersion, the same balance the dark matter's random
 * motion holds, as in Kaufmann et al. 2007. It sits near the virial temperature, about a million
 * kelvin. It is gas left from the Big Bang, so every metal in it comes from the stars that form.
 * https://doi.org/10.1111/j.1365-2966.2006.11314.x
 */
function seedGas(world: World) {
  const particles = world.query(Gas, Position, Velocity, Mass, Index, Not(Clock));
  const total = particles.length;
  const each = (HALO_MASS * BARYON_FRACTION) / GAS_COUNT;
  const positions: { x: number; y: number; z: number; r: number; axis: number }[] = [];
  for (let i = 0; i < total; i++) {
    const r = sampleRadius();
    const { x, y, z } = randomDirection(r);
    positions.push({ x, y, z, r, axis: Math.hypot(x, z) || 1e-3 });
  }

  // Halos share one distribution of specific angular momentum, M(<j) = Mμj/(j0 + j), with μ near
  // 1.25. It is spread over cylinders around the spin axis, the gas nearer the axis holding less.
  // Its mean, j0 b(μ), is the spin parameter times √2 times virial speed and radius.
  // Bullock et al. (2001). https://arxiv.org/abs/astro-ph/0011001
  const mu = 1 + 10 ** -0.6;
  const b = -mu * Math.log(1 - 1 / mu) - 1;
  const j0 = (Math.SQRT2 * SPIN * VIRIAL_SPEED * VIRIAL_RADIUS) / b;
  positions.sort((a, b) => a.axis - b.axis);

  particles.each((gas, position, velocity, mass, rank) => {
    mass.value = each;
    const { x, y, z, r, axis } = positions[rank];
    const share = (rank + 0.5) / total;
    const speed = (j0 * share) / (mu - share) / axis;
    position.x = x;
    position.y = y;
    position.z = z;
    velocity.x = (speed * z) / axis;
    velocity.z = (-speed * x) / axis;
    // The gas density is the baryon share of the halo's, which sets the first smoothing length
    const density = BARYON_FRACTION * densityAt(r);
    gas.density = density;
    gas.energy = radialDispersion2(r) / (ADIABATIC_INDEX - 1);
    gas.smoothing = Math.cbrt((3 * NEIGHBORS * each) / (4 * Math.PI * density));
  });
}

/**
 * Moves one kind of matter so its center of mass sits still at the origin. Random sampling leaves
 * a small net drift, and the gas would fall toward a halo drifting away from it.
 */
function center(world: World, kind: typeof DarkMatter | typeof Gas) {
  const sum = { mass: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const matter = world.query(kind, Position, Velocity, Mass);
  matter.select(R(Position, Velocity, Mass)).each((position, velocity, mass) => {
    sum.mass += mass.value;
    sum.x += position.x * mass.value;
    sum.y += position.y * mass.value;
    sum.z += position.z * mass.value;
    sum.vx += velocity.x * mass.value;
    sum.vy += velocity.y * mass.value;
    sum.vz += velocity.z * mass.value;
  });
  matter.select(Position, Velocity).each((position, velocity) => {
    position.x -= sum.x / sum.mass;
    position.y -= sum.y / sum.mass;
    position.z -= sum.z / sum.mass;
    velocity.x -= sum.vx / sum.mass;
    velocity.y -= sum.vy / sum.mass;
    velocity.z -= sum.vz / sum.mass;
  });
}

type Particle = {
  position: TraitRecord<typeof Position>;
  velocity: TraitRecord<typeof Velocity>;
  mass: TraitRecord<typeof Mass>;
  gas?: TraitRecord<typeof Gas>;
};

export type ParticleCounts = { gas?: number; darkMatter?: number };

export const cosmosActions = createActions((world) => {
  // Keep the removed samples so reversing a drag restores the clouds and their composition.
  const clouds: Particle[] = [];
  const halo: Particle[] = [];

  function resize(kind: typeof Gas | typeof DarkMatter, count: number, reserve: Particle[]) {
    const bodies = world.query(kind, Position, Velocity, Mass, Clock, Acceleration);
    if (count < bodies.length) {
      // Gas is seeded in order of distance from the spin axis. Sample across the whole disk.
      const candidates = bodies.toArray();
      const { now } = world.get(Time)!;
      while (candidates.length > count) {
        const pick = Math.floor(Math.random() * candidates.length);
        const body = candidates[pick];
        candidates[pick] = candidates[candidates.length - 1];
        candidates.pop();

        const velocity = body.get(Velocity)!;
        const gas = body.get(Gas);
        const { start, end } = body.get(Clock)!;
        // The first kick left velocity and heat at midstep. Resume from the current tick.
        if (end > start) {
          const dt = (now - (start + end) / 2) * TICK;
          const acceleration = body.get(Acceleration)!;
          velocity.x += acceleration.x * dt;
          velocity.y += acceleration.y * dt;
          velocity.z += acceleration.z * dt;
          if (gas) gas.energy = Math.max(0, gas.energy + gas.energyRate * dt);
        }
        reserve.push({ position: body.get(Position)!, velocity, mass: body.get(Mass)!, gas });
        body.destroy();
      }
      return;
    }

    while (bodies.length < count && reserve.length) {
      const { position, velocity, mass, gas } = reserve.pop()!;
      world.spawn(
        gas ? Gas(gas) : DarkMatter,
        Position(position),
        Velocity(velocity),
        Mass(mass),
        Acceleration,
        Clock
      );
    }
    // Only the new samples lack clocks. Leave the rest of the galaxy in place.
    const extra = count - bodies.length;
    if (!extra) return;
    for (let i = 0; i < extra; i++) world.spawn(kind);
    const particles = world.query(kind, Not(Clock));
    particles.add(Position, Velocity, Mass);
    if (kind === Gas) seedGas(world);
    else seedHalo(world);
    particles.add(Acceleration, Clock);
  }

  return {
    /** Change only the requested population. Gas may still turn into stars between edits. */
    setParticleCounts: ({ gas, darkMatter }: ParticleCounts) => {
      for (const count of [gas, darkMatter]) {
        if (count !== undefined && (!Number.isInteger(count) || count < 0))
          throw new RangeError('Particle counts must be nonnegative integers');
      }
      if (gas !== undefined) {
        const room = Math.max(0, MAX_GAS_COUNT - world.query(Star).length);
        resize(Gas, Math.min(gas, room), clouds);
      }
      if (darkMatter !== undefined)
        resize(DarkMatter, Math.min(darkMatter, MAX_DARK_MATTER_COUNT), halo);
    },

    /**
     * Start with one isolated halo. Placing a black hole adds no stars, gas or dark matter.
     * For isolated and merging galaxies see Springel, Di Matteo & Hernquist (2005).
     * https://arxiv.org/abs/astro-ph/0411108
     * EAGLE follows many galaxies in a cosmological volume, Schaye et al. (2015).
     * https://arxiv.org/abs/1407.7040
     */
    initialize() {
      resize(DarkMatter, DARK_MATTER_COUNT, halo);
      resize(Gas, GAS_COUNT, clouds);
      center(world, DarkMatter);
      center(world, Gas);
    },
  };
});
