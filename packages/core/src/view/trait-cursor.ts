import { assertsEnabled } from '../build-flags';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { ensureTraitInstance } from '../trait/registry';
import type { Trait } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { TraitCursor } from './types';

/**
 * Makes a cursor that reads one trait of any entity that holds it. The world, the trait's store
 * and the cursor are found once, so each move costs a page lookup per field. A schema trait moves
 * a read cursor of its own onto the entity's row. Any other trait hands out its stored value.
 */
export function createTraitCursor<T extends Trait>(ctx: WorldContext, trait: T): TraitCursor<T> {
  const { type, cursor } = trait[$internal];
  if (type === 'tag') {
    throw new Error('Koota: A tag has no data, so it has no cursor. Use entity.has() instead.');
  }
  const instance = ensureTraitInstance(ctx, trait);
  const store = instance.store;
  let at: (entity: Entity) => any;
  if (cursor !== undefined) {
    at = cursor.createAt(store);
  } else {
    at = (entity) => {
      const eid = getEntityId(entity);
      return (store as unknown[][])[eid >>> 10][eid & 1023];
    };
  }

  if (assertsEnabled) {
    const move = at;
    at = (entity) => {
      assertEntityAlive(ctx, entity);
      const eid = getEntityId(entity);
      if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) {
        throw new Error(
          `Koota: [TRAIT_PRESENT] A cursor reads only entities that hold its trait. Entity ${entity}, trait ${trait.id}.`
        );
      }
      return move(entity);
    };
  }

  return { at } as TraitCursor<T>;
}
