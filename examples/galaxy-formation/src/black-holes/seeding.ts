import { R, type Entity, type World } from 'koota';
import { Gas } from '../gas/traits';
import { SEED_MASS } from './config';
import { BlackHole } from './traits';

/**
 * Cosmological simulations seed a black hole in the densest gas of each halo heavier than 10^10/h
 * solar masses that has none, Schaye et al. 2015. This halo is far heavier, so it gets one at once.
 */
export function seedBlackHoles(world: World) {
  if (world.queryFirst(BlackHole)) return;
  let densest: Entity | undefined;
  let most = 0;
  world.query(R(Gas)).eachTable(({ density }, { count, entities }) => {
    for (let row = 0; row < count; row++) {
      if (density[row] <= most) continue;
      most = density[row];
      densest = entities[row];
    }
  });
  if (!densest) return;

  densest.remove(Gas);
  densest.add(BlackHole({ mass: SEED_MASS }));
}
