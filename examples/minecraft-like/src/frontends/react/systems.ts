import { R, type World } from 'koota';
import { Position, Rotation, Scale } from '../../transform';
import { Block } from '../../blocks/traits';
import { Reveal } from '../../terrain/traits';
import { BlockInstances, ColliderDebugRef, Ref } from './traits';

// Copy simulation transforms into mounted objects before rendering.
export function syncTransforms(world: World) {
  world.query(R(Position, Ref)).each((position, object) => {
    object.position.copy(position);
  });

  world.query(R(Rotation, Ref)).each((rotation, object) => {
    object.quaternion.copy(rotation);
  });

  world.query(R(Scale, Ref)).each((scale, object) => {
    object.scale.copy(scale);
  });

  // Physics boxes stay aligned to world axes and use their collider dimensions.
  world.query(R(Position, ColliderDebugRef)).each((position, object) => {
    object.position.copy(position);
  });
}

export function syncRisingBlocks(world: World) {
  const instances = world.get(BlockInstances);
  if (instances) world.query(Block, Reveal).forEach(instances.updateReveal);
}
