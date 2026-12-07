import { assertsEnabled } from '../build-flags';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { requiresTrait } from '../query/matching';
import { DESTROYED_WORD, REMOVED_WORD } from '../trait/mask-table';
import { ensureTraitInstance } from '../trait/registry';
import type { TraitInstance } from '../trait/types';
import type { EntityView } from './entity-view';

type RowGet = (entity: Entity) => unknown;

/** A get that compiles on first use and replaces itself, so each call site sees one getter. */
export function lazyRowGet(view: EntityView): RowGet {
  return (entity) => (view.get = createRowGet(view))(entity);
}

/**
 * Compiles the get of a view. Each schema trait moves a read record of its own onto the entity's
 * row, so a get costs a page lookup per field. Other traits hand out their stored value. Several
 * traits share one tuple, so a get allocates nothing. A live query that requires every selected
 * trait returns the compiled read directly in production.
 */
export function createRowGet(view: EntityView): RowGet {
  const { traits, stores, projection } = view.binding;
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

  get = checkRowTraits(view, get);
  if (assertsEnabled) {
    const read = get;
    get = (entity) => {
      if (!view.has(entity)) {
        throw new Error(
          `Koota: [VIEW_MEMBER] get reads only entities in its view. Check with has first. Entity ${entity}.`
        );
      }
      return read(entity);
    };
  }
  return get;
}

/** Only optional selections and tracking batches need to check row data at read time. */
function checkRowTraits(view: EntityView, read: RowGet): RowGet {
  const { ctx, binding } = view;
  const { scope, traits } = binding;
  const checks: { instance: TraitInstance; historyWord: number }[] = [];
  for (const trait of traits) {
    const instance = ensureTraitInstance(ctx, trait);
    // An exposed tracking batch can outlive changes to the entity's current traits.
    if (scope && !scope.isTracking && requiresTrait(scope.masks, instance)) continue;
    let historyWord = 0;
    if (scope?.retains) {
      // Removed terms keep their last value. Other traits may be read if held at destruction.
      const tracksRemoval = scope.trackingGroups.some(
        (group) =>
          group.type === 'remove' &&
          group.pairs === null &&
          ((group.bitmasks[instance.generationId] ?? 0) & instance.bitflag) !== 0
      );
      historyWord = tracksRemoval ? REMOVED_WORD : DESTROYED_WORD;
    }
    checks.push({ instance, historyWord });
  }
  if (checks.length === 0) return read;
  return (entity) => {
    // A detached relation list can still contain a handle whose slot has been reused.
    if (scope === null) assertEntityAlive(ctx, entity);
    const eid = getEntityId(entity);
    const pageId = eid >>> 10;
    const slot = (eid & 1023) << 2;
    for (const { instance, historyWord } of checks) {
      const page = instance.masks[pageId];
      if ((page[slot] & instance.bitflag) !== 0) continue;
      if (historyWord !== 0 && (page[slot + historyWord] & instance.bitflag) !== 0) continue;
      throw new Error(
        `Koota: [TRAIT_PRESENT] No readable value for trait ${instance.trait.id} on entity ${entity}.`
      );
    }
    return read(entity);
  };
}
