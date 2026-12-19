import { system } from 'koota';
import { Time } from './traits';

export const updateTime = system((world, now: number) => {
  const time = world.get(Time)!;

  time.delta = time.current < 0 ? 0 : Math.min((now - time.current) / 1000, 1 / 30);
  time.current = now;

  world.set(Time, time);
});
