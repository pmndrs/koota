import type { Entity, World } from 'koota';
import { Gas, type GasRecord } from '../gas/traits';
import { SEED_MASS } from './config';
import { BlackHole } from './traits';

const densest = { entity: undefined as Entity | undefined, density: 0 };

function findDensest(gas: GasRecord, entity: Entity) {
  if (gas.density > densest.density) {
    densest.density = gas.density;
    densest.entity = entity;
  }
}

/**
 * Cosmological simulations seed a black hole in the densest gas of each halo heavier than 10^10/h
 * solar masses that has none, Schaye et al. 2015. This halo is far heavier, so it gets one at once.
 */
export function seedBlackHoles(world: World) {
  if (world.query(BlackHole).length > 0) return;
  densest.entity = undefined;
  densest.density = 0;
  world.query(Gas).each(findDensest);
  const entity = densest.entity as Entity | undefined;
  if (!entity) return;

  entity.remove(Gas);
  entity.add(BlackHole({ mass: SEED_MASS }));
}
