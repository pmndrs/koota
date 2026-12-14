import { R, type Entity, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { Time } from '../time/traits';
import { blackHoleActions } from './actions';
import { BlackHole, Outbursts } from './traits';

/**
 * Cosmological simulations seed a black hole in the densest gas of each halo heavier than 10^10/h
 * solar masses that has none, Schaye et al. 2015. This halo is far heavier, so it gets one at once.
 */
export function seedBlackHoles(world: World) {
  if (world.queryFirst(BlackHole)) return;
  let densest: Entity | undefined;
  let most = 0;
  world.query(R(Gas)).each(({ density }, entity) => {
    if (density <= most) return;
    most = density;
    densest = entity;
  });
  if (densest) blackHoleActions(world).seed(densest);
}

export function sinkBlackHoles(world: World) {
  const holes = blackHoleActions(world);
  for (const entity of world.query(BlackHole, Position, Velocity, Mass)) holes.sink(entity);
}

export function feedBlackHoles(world: World) {
  const holes = blackHoleActions(world);
  const { delta } = world.get(Time)!;
  for (const entity of world.query(BlackHole, Position, Velocity, Mass)) holes.feed(entity, delta);
}

export function heatAroundBlackHoles(world: World) {
  world.get(Outbursts)!.length = 0;
  const holes = blackHoleActions(world);
  for (const entity of world.query(BlackHole, Position)) holes.heat(entity);
}
