import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { ensureTraitInstance } from '../trait/registry';
import type { EntityView } from './entity-view';

type RowGet = (entity: Entity) => unknown;

/** A get that compiles on first use and replaces itself, so each call site sees one getter. */
export function lazyRowGet(view: EntityView): RowGet {
  return (entity) => (view.get = createRowGet(view))(entity);
}

/**
 * Compiles the get of a view. Each schema trait moves a read record of its own onto the entity's
 * row, so a get costs a page lookup per field. Other traits hand out their stored value. Several
 * traits share one tuple, so a get allocates nothing. The entity must be in the view and hold its
 * traits. Development builds check both by wrapping the read once here, so production reads carry
 * no branch.
 */
export function createRowGet(view: EntityView): RowGet {
  const { ctx, binding } = view;
  const { traits, stores, projection } = binding;
  if (traits.length !== projection.length || traits.length === 0) {
    throw new Error(
      'Koota: get reads the traits of a row. Select them without relation pairs or world traits.'
    );
  }

  // A schema trait reads through a record of its own that get moves, so the row holds the same
  // records on every call and is filled once. Any other trait hands out its stored value.
  const reads: RowGet[] = [];
  const row: unknown[] = [];
  for (let i = 0; i < traits.length; i++) {
    const cursor = traits[i][$internal].cursor;
    const store = stores[i] as unknown[][];
    if (cursor !== undefined) {
      const record = cursor.create().read;
      reads.push(cursor.createAt(store, record));
      row.push(record);
    } else {
      reads.push((entity) => {
        const eid = getEntityId(entity);
        return store[eid >>> 10][eid & 1023];
      });
      row.push(undefined);
    }
  }

  let get: RowGet;
  if (reads.length === 1) {
    get = reads[0];
  } else {
    // Compiled per view, so each read call site sees one trait and inlines
    const names = reads.map((_, i) => `r${i}`);
    const moves = names.map((r, i) =>
      row[i] === undefined ? `row[${i}] = ${r}(entity);` : `${r}(entity);`
    );
    get = new Function(
      ...names,
      'row',
      `return function get(entity) { ${moves.join(' ')} return row; };`
    )(...reads, row) as RowGet;
  }

  if (assertsEnabled) {
    const read = get;
    // A list may hold entities without the selected traits, so membership alone is not enough.
    const instances = traits.map((trait) => ensureTraitInstance(ctx, trait));
    get = (entity) => {
      if (!view.has(entity)) {
        throw new Error(
          `Koota: [VIEW_MEMBER] get reads only entities in its view. Check with has first. Entity ${entity}.`
        );
      }
      const eid = getEntityId(entity);
      for (let i = 0; i < instances.length; i++) {
        if ((instances[i].masks[eid >>> 10][(eid & 1023) << 2] & instances[i].bitflag) === 0) {
          throw new Error(
            `Koota: [TRAIT_PRESENT] get reads only selected traits the entity holds. Entity ${entity}, trait ${traits[i].id}.`
          );
        }
      }
      return read(entity);
    };
  }
  return get;
}
