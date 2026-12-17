import { R, Self, type World } from 'koota';
import { Transform } from '../motion/traits';
import { SpatialIndex } from './traits';

export function updateSpatialIndex(world: World) {
  const index = world.get(SpatialIndex)!;
  world.query(R(Transform), Self).each((transform, entity) => {
    const { $0: x, $1: y, $2: z } = transform.position;
    index.setEntity(entity, x, y, z);
  });
}
