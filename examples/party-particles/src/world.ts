import { createWorld as createKootaWorld } from 'koota';
import { ParticleCycle } from './particles/traits';
import { Time } from './time/traits';

export function createWorld(options: { floor?: number; drain?: boolean } = {}) {
  const world = createKootaWorld();
  world.add(Time, ParticleCycle(options));
  return world;
}
