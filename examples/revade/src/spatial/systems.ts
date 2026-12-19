import { R, Self, system } from 'koota';
import { Transform } from '../motion/traits';
import { SpatialIndex } from './traits';

export const updateSpatialIndex = system((world) => {
  const index = world.get(SpatialIndex)!;
  world.query(R(Transform), Self).each((transform, entity) => {
    const { $0: x, $1: y, $2: z } = transform.position;
    index.setEntity(entity, x, y, z);
  });
});
