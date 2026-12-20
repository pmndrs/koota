import { createWorld as createKootaWorld } from 'koota';
import { EnemySpawner } from './enemies/traits';
import { Controls } from './input/traits';
import { Transform } from './motion/traits';
import { SpatialIndex } from './spatial/traits';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Controls, EnemySpawner, SpatialIndex);
  const index = world.get(SpatialIndex)!;
  world.onRemove(Transform, (entity) => index.removeEntity(entity));
  return world;
}
