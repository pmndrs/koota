import type { Entity, World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { OPENING_ANGLE, SOFTENING } from '../gravity/config';
import { potentialAt } from '../gravity/tree';
import { survey } from './surroundings';
import { BlackHole } from './traits';

type Candidate = { entity: Entity; x: number; y: number; z: number; potential: number };

const candidates: Candidate[] = [];

/**
 * A black hole sinks to the bottom of its galaxy's potential well as dynamical friction from the
 * stars and dark matter it passes drains its orbit, Chandrasekhar 1943. Here each dark matter
 * particle weighs several times the black hole's own particle, so their pulls jostle it about
 * instead of smoothing into friction. As EAGLE does in its place, the black hole moves each step
 * to the gas particle deepest in the potential among its neighbors within three softening
 * lengths, and takes on its motion, Schaye et al. 2015, Bahé et al. 2022. It reads the potential
 * from the tree gravity built this step, so it runs after gravity.
 */
function sink(world: World, hole: Entity) {
  const position = hole.get(Position)!;
  const gas = survey(world, position, hole.get(Velocity)!);
  candidates.length = 0;
  candidates.push({ entity: hole, ...position, potential: 0 });
  for (const neighbor of gas.neighbors) {
    if (neighbor.r > 3 * SOFTENING) break;
    candidates.push({
      entity: neighbor.entity,
      x: position.x + neighbor.dx,
      y: position.y + neighbor.dy,
      z: position.z + neighbor.dz,
      potential: 0,
    });
  }
  if (candidates.length === 1) return;

  // The potential from everything but the black hole and the candidate itself, read from the
  // tree gravity built this step
  const holeMass = hole.get(Mass)!.value;
  for (const candidate of candidates) {
    const { x, y, z } = candidate;
    const own = candidate.entity.get(Mass)!.value;
    const apart = Math.hypot(x - position.x, y - position.y, z - position.z);
    candidate.potential =
      potentialAt(x, y, z, OPENING_ANGLE, SOFTENING) +
      own / SOFTENING +
      (candidate.entity === hole ? 0 : holeMass / Math.hypot(apart, SOFTENING));
  }
  let deepest = candidates[0];
  for (const candidate of candidates)
    if (candidate.potential < deepest.potential) deepest = candidate;
  if (deepest.entity === hole) return;

  hole.set(Position, { x: deepest.x, y: deepest.y, z: deepest.z });
  hole.set(Velocity, deepest.entity.get(Velocity)!);
}

export function sinkBlackHoles(world: World) {
  for (const entity of world.query(BlackHole, Position, Velocity).toArray()) sink(world, entity);
}
