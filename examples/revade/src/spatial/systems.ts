import { R, type World } from 'koota';
import { Transform } from '../motion/traits';
import { SpatialIndex } from './traits';

export function updateSpatialIndex(world: World) {
  const index = world.get(SpatialIndex)!;
  world.query(R(Transform)).each(({ position }, entity) => {
    index.setEntity(entity, ...position);
  });
}
