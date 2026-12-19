import { system } from 'koota';
import { Time } from './traits';

// Count the fixed tick boundaries crossed since the previous timestamp in milliseconds.
export const updateTime = system((world, now: number) => {
  const { lastTick, delta } = world.get(Time)!;
  const tick = Math.floor(now / 1000 / delta);
  if (tick <= lastTick) return 0;
  world.set(Time, { lastTick: tick });
  return lastTick < 0 ? 0 : tick - lastTick;
});
