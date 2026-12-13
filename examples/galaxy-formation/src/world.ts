import { createWorld as createKootaWorld } from 'koota';
import { Outbursts } from './black-holes/traits';
import { Supernovae } from './stars/traits';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Supernovae, Outbursts);
  return world;
}
