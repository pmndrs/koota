import type { World } from 'koota';
import { Time } from './traits';

// Count the fixed tick boundaries crossed since the previous timestamp in milliseconds.
export function updateTime(world: World, now = performance.now()) {
  const { lastTick, delta } = world.get(Time)!;
  const tick = Math.floor(now / 1000 / delta);
  if (tick <= lastTick) return 0;
  world.set(Time, { lastTick: tick });
  return lastTick < 0 ? 0 : tick - lastTick;
}
