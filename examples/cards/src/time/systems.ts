import type { World } from 'koota';
import { Time } from './traits';

export function updateTime(world: World) {
  const { current } = world.get(Time)!;
  const now = performance.now();
  const delta = current === 0 ? 0 : Math.min((now - current) / 1000, 0.1);
  world.set(Time, { current: now, delta });
}
