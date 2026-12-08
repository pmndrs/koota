import type { Entity, World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { Time } from '../time/traits';
import { G, KILOPARSEC, LIGHT_SPEED, PROTON_MASS, SOLAR_MASS, THOMSON_CROSS_SECTION } from '../units';
import { COUPLING_EFFICIENCY, DISK_VISCOSITY, RADIATIVE_EFFICIENCY } from './config';
import { survey } from './surroundings';
import { BlackHole } from './traits';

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
 */
function accrete(world: World, entity: Entity, delta: number) {
  const hole = entity.get(BlackHole)!;
  const gas = survey(world, entity.get(Position)!, entity.get(Velocity)!);
  const motion2 = gas.soundSpeed ** 2 + gas.speed ** 2;
  const bondi =
    motion2 > 0 ? (4 * Math.PI * G * G * hole.mass ** 2 * gas.density) / motion2 ** 1.5 : 0;
  const circulation = gas.rotation > 0 ? (gas.soundSpeed / gas.rotation) ** 3 / DISK_VISCOSITY : 1;
  const eddington = hole.mass / (RADIATIVE_EFFICIENCY * EDDINGTON_TIME);
  const rate = Math.min(bondi * Math.min(circulation, 1), eddington);

  // What the accretion disk radiates never reaches the black hole, and a share of it heats the gas
  hole.mass += (1 - RADIATIVE_EFFICIENCY) * rate * delta;
  hole.reservoir += COUPLING_EFFICIENCY * RADIATIVE_EFFICIENCY * rate * LIGHT_SPEED ** 2 * delta;
  hole.accretionRate = rate;
  hole.eddingtonRatio = rate / eddington;
  entity.set(BlackHole, hole);
}

/**
 * The black hole's particle stands for it and the gas about to fall in. Once the black hole
 * outweighs its particle, the particle takes in the nearest gas particle whole, its mass and its
 * momentum, so the black hole's growth shows in gravity, Springel et al. 2005.
 */
function swallow(world: World, entity: Entity) {
  const mass = entity.get(Mass)!.value;
  if (entity.get(BlackHole)!.mass <= mass) return;
  const nearest = survey(world, entity.get(Position)!, entity.get(Velocity)!).neighbors[0];
  if (!nearest) return;

  const velocity = entity.get(Velocity)!;
  const total = mass + nearest.mass;
  // Neighbor velocities are relative to the black hole, so the gas's momentum adds this share
  entity.set(Velocity, {
    x: velocity.x + (nearest.mass * nearest.vx) / total,
    y: velocity.y + (nearest.mass * nearest.vy) / total,
    z: velocity.z + (nearest.mass * nearest.vz) / total,
  });
  entity.set(Mass, { value: total });
  nearest.entity.destroy();
}

export function feedBlackHoles(world: World) {
  const delta = world.get(Time)!.delta;
  for (const entity of world.query(BlackHole, Position, Velocity, Mass).toArray()) {
    accrete(world, entity, delta);
    swallow(world, entity);
  }
}
