import type { World } from 'koota';
import { Ref } from '../traits';
import { Transform } from '../../../traits';

/** Copies every transform into the Three object its view registered. */
export function syncTransforms(world: World) {
  world.query(Transform, Ref).each((transform, object) => {
    object.position.fromArray(transform.position.array, transform.position.offset);
    object.quaternion.fromArray(transform.quaternion.array, transform.quaternion.offset);
  });
}
