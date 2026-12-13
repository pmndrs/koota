import { R, type Entity, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { Time } from '../time/traits';
import { accrete, swallow } from './accretion';
import { SEED_MASS } from './config';
import { heat } from './feedback';
import { sink } from './sinking';
import { BlackHole, Outbursts } from './traits';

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

export function sinkBlackHoles(world: World) {
  for (const entity of world.query(BlackHole, Position, Velocity)) sink(world, entity);
}

export function feedBlackHoles(world: World) {
  const delta = world.get(Time)!.delta;
  for (const entity of world.query(BlackHole, Position, Velocity, Mass)) {
    accrete(world, entity, delta);
    swallow(world, entity);
  }
}

export function heatAroundBlackHoles(world: World) {
  world.get(Outbursts)!.length = 0;
  for (const entity of world.query(BlackHole, Position, Velocity)) heat(world, entity);
}
