import { R, system } from 'koota';
import { Block } from '../../blocks/traits';
import { Reveal } from '../../terrain/traits';
import { Position, Rotation, Scale } from '../../transform';
import { BlockInstances, ColliderDebugRef, Ref } from './traits';

// Copy simulation transforms into mounted objects before rendering.
export const syncTransforms = system((world) => {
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
});

export const syncRisingBlocks = system((world) => {
  const instances = world.get(BlockInstances);
  if (instances) world.query(Block, Reveal).forEach(instances.updateReveal);
});
