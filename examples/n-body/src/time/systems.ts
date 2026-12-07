import type { World } from 'koota';
import { Time } from './traits';

export function updateTime(world: World, delta: number) {
  world.set(Time, { delta: Math.min(delta, 1 / 30) });
}
