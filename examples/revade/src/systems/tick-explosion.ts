import { Global, R, type World } from 'koota';
import { Explosion, Time } from '../traits';

export function tickExplosion(world: World) {
  world.query(Explosion, R(Global(Time))).each((explosion, { delta }, entity) => {
    explosion.current += delta * 1000;
    if (explosion.current >= explosion.duration) {
      entity.destroy();
    }
  });
}
