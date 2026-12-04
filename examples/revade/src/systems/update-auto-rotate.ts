import { Global, type World } from 'koota';
import { AutoRotate, Time, Transform } from '../traits';

export function updateAutoRotate(world: World) {
  world.query(Transform, AutoRotate, Global(Time)).each(({ rotation }, autoRotate, { delta }) => {
    rotation.x = rotation.y += delta * autoRotate.speed;
  });
}
