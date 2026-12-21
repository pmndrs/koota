import { Global, system } from 'koota';
import { Time } from './traits';

export const updateTime = system((world, now: number) => {
  world.query(Global(Time)).each((time) => {
    time.delta = time.current < 0 ? 0 : Math.min((now - time.current) / 1000, 1 / 30);
    time.current = now;
  });
});
