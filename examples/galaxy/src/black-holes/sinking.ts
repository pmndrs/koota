import type { Entity, TraitRecord, World } from 'koota';
import type { Position } from '../bodies/traits';
import { gasActions } from '../gas/actions';
import { gravityActions } from '../gravity/actions';
import { SOFTENING } from '../gravity/config';
import type { BlackHole } from './traits';

/** Bound stars, companions and merger remnants need continuous orbits. */
export function shouldReposition(hole: TraitRecord<typeof BlackHole>, count: number) {
  return count === 1 && !hole.mergedIds.length && !hole.nuclearMass;
}

/**
 * A black hole sinks to the bottom of its galaxy's potential well as dynamical friction from the
 * stars and dark matter it passes drains its orbit, Chandrasekhar 1943. Here each dark matter
 * particle weighs several times the black hole's own particle, so their pulls jostle it about
 * instead of smoothing into friction. In its place the black hole moves each step to the gas
 * particle deepest in the potential among its neighbors within three softening lengths, however
 * fast that gas moves, the baseline of Bahé et al. 2022. It also takes on that particle's motion,
 * which theirs does not. It reads the potential from the tree gravity built this step, so it runs
 * after gravity.
 * Dynamical friction, Chandrasekhar (1943). https://doi.org/10.1086/144517
 * Repositioning, Bahé et al. (2022). https://doi.org/10.1093/mnras/stac1339
 */
export function findDeepest(
  world: World,
  hole: Entity,
  position: Readonly<TraitRecord<typeof Position>>
) {
  const neighbors = gasActions(world).nearest(position);
  if (!neighbors.length || neighbors[0].r > 3 * SOFTENING) return;

  let deepest: Entity | undefined;
  gravityActions(world).withPotential(hole, (at) => {
    let lowest = at(hole);
    for (const { entity, r } of neighbors) {
      if (r > 3 * SOFTENING) break;
      const potential = at(entity);
      if (potential < lowest) {
        lowest = potential;
        deepest = entity;
      }
    }
  });
  return deepest;
}
