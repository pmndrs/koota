import { Global, R, type World } from 'koota';
import { Time, Timer } from '../traits';

export function updateTimers(world: World) {
  world.query(Timer, R(Global(Time))).each((timer, { delta }, entity) => {
    timer.remaining -= delta;

    if (timer.remaining <= 0) {
      timer.completed = true;
      entity.remove(Timer);
    }
  });
}
