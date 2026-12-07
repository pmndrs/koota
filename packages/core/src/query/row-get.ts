import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { ViewBinding } from '../view/types';
import type { QueryInstance } from './types';

type RowGet = (entity: Entity) => unknown;

/**
 * Compiles the get of a view. Each schema trait moves a read record of its own onto the entity's
 * row, so a get costs a membership check and a page lookup per field. Other traits hand out their
 * stored value. Several traits share one tuple, so a get allocates nothing.
 */
export function createRowGet(query: QueryInstance, binding: ViewBinding): RowGet {
  const { traits, stores, projection } = binding;
  if (traits.length !== projection.length || traits.length === 0) {
    throw new Error(
      'Koota: get reads the traits of a row. Select them without relation pairs or world traits.'
    );
  }

  const reads: RowGet[] = [];
  for (let i = 0; i < traits.length; i++) {
    const cursor = traits[i][$internal].cursor;
    const store = stores[i] as unknown[][];
    reads.push(
      cursor !== undefined
        ? cursor.createAt(store)
        : (entity) => {
            const eid = getEntityId(entity);
            return store[eid >>> 10][eid & 1023];
          }
    );
  }

  if (reads.length === 1) {
    const read = reads[0];
    return (entity) => (query.exposed.has(entity) ? read(entity) : undefined);
  }

  const row: unknown[] = new Array(reads.length);
  return (entity) => {
    if (!query.exposed.has(entity)) return undefined;
    for (let i = 0; i < reads.length; i++) row[i] = reads[i](entity);
    return row;
  };
}
