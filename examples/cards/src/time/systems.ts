import { system } from 'koota';
import { Time } from './traits';

export const updateTime = system((world, now: number) => {
  const { current } = world.get(Time)!;
  const delta = current < 0 ? 0 : Math.min((now - current) / 1000, 0.1);
  world.set(Time, { current: now, delta });
});
