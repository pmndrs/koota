import type { World } from 'koota';
import { Time } from './traits';

export function updateTime(world: World) {
  const time = world.get(Time)!;

  const now = performance.now();
  time.delta = time.current === 0 ? 0 : Math.min((now - time.current) / 1000, 1 / 30);
  time.current = now;

  world.set(Time, time);
}
