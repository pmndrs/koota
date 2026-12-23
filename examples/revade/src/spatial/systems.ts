import { Global, R, Self, system } from 'koota';
import { Transform } from '../motion/traits';
import { SpatialIndex } from './traits';

export const updateSpatialIndex = system((world) => {
  world.query(R(Transform), Global(SpatialIndex), Self).each((transform, index, entity) => {
    const { $0: x, $1: y, $2: z } = transform.position;
    index.setEntity(entity, x, y, z);
  });
});
