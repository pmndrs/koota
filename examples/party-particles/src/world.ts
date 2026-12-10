import { createWorld as createKootaWorld } from 'koota';
import { ParticleCycle } from './particles/traits';
import { Time } from './time/traits';

export function createWorld(options: { floor?: number; drain?: boolean } = {}) {
  // The renderer reads live particles, so expired ones can release their slots immediately.
  const world = createKootaWorld({ retain: 0 });
  world.add(Time, ParticleCycle(options));
  return world;
}
