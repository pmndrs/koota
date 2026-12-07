import { createWorld as createKootaWorld } from 'koota';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time);
  return world;
}
