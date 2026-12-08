import { createWorld as createKootaWorld, type TraitRecord } from 'koota';
import { Bounds } from './balls/traits';
import { Time } from './time/traits';

export function createWorld(bounds?: TraitRecord<typeof Bounds>) {
  const world = createKootaWorld();
  world.add(Time, Bounds(bounds));
  return world;
}
