import { Global, R, type World } from 'koota';
import { SpatialHashMap, Transform } from '../traits';

export function updateSpatialHashing(world: World) {
  world.query(R(Transform), Global(SpatialHashMap)).each(({ position }, spatialHashMap, entity) => {
    spatialHashMap.setEntity(entity, position.x, position.y, position.z);
  });
}
