import { R, type World } from 'koota';
import { Block } from '../../blocks/traits';
import { Reveal } from '../../terrain/traits';
import { Position, Rotation, Scale } from '../../transform';
import { BlockInstances, ColliderDebugRef, Ref } from './traits';

// Copy simulation transforms into mounted objects before rendering.
export function syncTransforms(world: World) {
  world.query(R(Position, Ref)).eachRow((positions, objects, row) => {
    objects[row].position.copy(positions[row]);
  });

  world.query(R(Rotation, Ref)).eachRow((rotations, objects, row) => {
    objects[row].quaternion.copy(rotations[row]);
  });

  world.query(R(Scale, Ref)).eachRow((scales, objects, row) => {
    objects[row].scale.copy(scales[row]);
  });

  // Physics boxes stay aligned to world axes and use their collider dimensions.
  world.query(R(Position, ColliderDebugRef)).eachRow((positions, objects, row) => {
    objects[row].position.copy(positions[row]);
  });
}

export function syncRisingBlocks(world: World) {
  const instances = world.get(BlockInstances);
  if (instances) world.query(Block, Reveal).forEach(instances.updateReveal);
}
