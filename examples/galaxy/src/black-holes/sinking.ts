import type { Entity, World } from 'koota';
import { Mass, Position } from '../bodies/traits';
import { OPENING_ANGLE, SOFTENING } from '../gravity/config';
import { gravityTree } from '../gravity/tree/build';
import { potentialAt } from '../gravity/tree/search';
import { withTree } from '../tree/view';
import { nearestGas } from './surroundings';

type Candidate = { entity: Entity; x: number; y: number; z: number; potential: number };

/**
 * A black hole sinks to the bottom of its galaxy's potential well as dynamical friction from the
 * stars and dark matter it passes drains its orbit, Chandrasekhar 1943. Here each dark matter
 * particle weighs several times the black hole's own particle, so their pulls jostle it about
 * instead of smoothing into friction. In its place the black hole moves each step to the gas
 * particle deepest in the potential among its neighbors within three softening lengths, however
 * fast that gas moves, the baseline of Bahé et al. 2022. It also takes on that particle's motion,
 * which theirs does not. It reads the potential from the tree gravity built this step, so it runs
 * after gravity.
 */
export function findDeepest(world: World, hole: Entity) {
  const position = hole.get(Position)!;
  const candidates: Candidate[] = [{ entity: hole, ...position, potential: 0 }];
  for (const neighbor of nearestGas(world, position)) {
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
  withTree(gravityTree(world), (view) => {
    for (const candidate of candidates) {
      const { x, y, z } = candidate;
      const own = candidate.entity.get(Mass)!.value;
      const apart = Math.hypot(x - position.x, y - position.y, z - position.z);
      candidate.potential =
        potentialAt(view, x, y, z, OPENING_ANGLE, SOFTENING) +
        own / SOFTENING +
        (candidate.entity === hole ? 0 : holeMass / Math.hypot(apart, SOFTENING));
    }
  });
  let deepest = candidates[0];
  for (const candidate of candidates)
    if (candidate.potential < deepest.potential) deepest = candidate;
  if (deepest.entity !== hole) return deepest;
}
