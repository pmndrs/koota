import type { SparseSet } from '@koota/collections';
import { isApplying } from '../command/buffer';
import { PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import { collectTableRuns } from '../storage/runs';
import { getColumnPage } from '../storage/stores';
import { getChunkColumns, getChunkEntities, groupRows } from '../storage/table';
import type { TableStorage } from '../storage/types';
import type { Trait, TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import { consecutiveStart } from './layout';
import { isModifier } from './query';
import type { QueryInstance, QueryPage, QueryTables, SelectionLayout } from './types';

/**
 * A required table trait and an excluded one each decide a table as a whole. Every other term
 * can only narrow the match further.
 */
function resolveQueryTables(query: QueryInstance): QueryTables | null {
  if (query.isTracking) return null;
  const instances = query.ctx.traitInstances;
  const required: TraitInstance[] = [];
  const excluded: TraitInstance[] = [];
  for (const term of query.parameters) {
    if (typeof term === 'function') {
      if ((term as Trait).storage === 'table') required.push(instances[(term as Trait).id]!);
    } else if (isModifier(term) && term.type === 'not' && term.pairs === null) {
      for (const trait of term.traits) {
        if (trait.storage === 'table') excluded.push(instances[trait.id]!);
      }
    }
  }
  if (required.length === 0) return null;
  return { required, excluded, storage: undefined, matched: [], known: 0 };
}

/**
 * The runs of table rows that hold the query's entities, each in a table with every selected
 * trait. Once a structural change has been applied in full, the matching tables contain the
 * query's entities. When their rows count the same they are those entities, and each chunk is one
 * run. A few rows outside the query, such as excluded entities, are stepped over. Null when
 * another term narrows the match further, a row is still in transit or the query has no required
 * table trait, and then the walk goes by entity.
 */
function findQueryRuns(query: QueryInstance, selected: TraitInstance[]): number[] | null {
  const storage = query.ctx.tables;
  // A row that is still moving sits in a table wider than its entity's traits.
  if (storage === undefined || storage.moving !== -1) return null;
  if (query.tables === undefined) query.tables = resolveQueryTables(query);
  const tables = query.tables;
  if (tables === null) return null;
  if (tables.storage !== storage || tables.known !== storage.tables.size) {
    const { required, excluded } = tables;
    tables.matched = Array.from(storage.tables.values()).filter(
      ({ traits }) =>
        required.every((instance) => traits.includes(instance)) &&
        !excluded.some((instance) => traits.includes(instance))
    );
    tables.storage = storage;
    tables.known = storage.tables.size;
  }
  const matched = tables.matched;
  let rows = 0;
  for (let t = 0; t < matched.length; t++) {
    const { traits, length } = matched[t];
    if (length === 0) continue;
    rows += length;
    for (let i = 0; i < selected.length; i++) if (!traits.includes(selected[i])) return null;
  }
  const chunks = collectTableRuns(matched);
  const members = query.exposed.length;
  if (rows === members) return chunks;
  // Past one row in sixteen the runs get too short to beat a walk by entity.
  if (rows - members > rows >>> 4) return null;
  return collectMemberRuns(storage, chunks, query.exposed, members);
}

/** Split each chunk into the stretches of rows whose entities the query holds. */
function collectMemberRuns(
  storage: TableStorage,
  chunks: number[],
  members: SparseSet,
  expected: number
): number[] | null {
  const runs: number[] = [];
  let end = 0;
  for (let r = 0, first = 0; r < chunks.length; r += 3) {
    const chunk = chunks[r];
    const count = chunks[r + 2] - first;
    first = chunks[r + 2];
    const entities = getChunkEntities(storage, chunk);
    let start = -1;
    for (let row = 0; row < count; row++) {
      if (members.has(entities[row])) {
        if (start === -1) start = row;
        end++;
      } else if (start !== -1) {
        runs.push(chunk, start, end);
        start = -1;
      }
    }
    if (start !== -1) runs.push(chunk, start, end);
  }
  return end === expected ? runs : null;
}

const identity = Uint16Array.from({ length: PAGE_SIZE }, (_, i) => i);

/** Brings the runs of a selection that reads table traits up to date and drops stale pages. */
function refreshTableLayout(query: QueryInstance, binding: ViewBinding, layout: SelectionLayout) {
  const rows = query.ctx.tables!.version;
  if (layout.membership === query.version && layout.rows === rows) return;
  layout.membership = query.version;
  layout.rows = rows;
  layout.runs =
    layout.storage === 'table' && !query.isTracking && !query.rechecks
      ? findQueryRuns(query, binding.instances)
      : null;
  layout.pages = null;
}

/** A hook can walk before every query has caught up with a change. Nothing is laid out then. */
export function getTableRuns(
  query: QueryInstance,
  binding: ViewBinding,
  layout: SelectionLayout
): number[] | null {
  if (isApplying(query.ctx)) return null;
  refreshTableLayout(query, binding, layout);
  return layout.runs;
}

/** Pages for a selection that reads at least one table trait. */
export function getTablePages(
  query: QueryInstance,
  binding: ViewBinding,
  layout: SelectionLayout
): QueryPage<any>[] {
  const storage = query.ctx.tables!;
  if (isApplying(query.ctx)) return gatherPages(query, binding, storage);
  refreshTableLayout(query, binding, layout);
  return (layout.pages ??=
    layout.runs !== null
      ? createRunPages(storage, layout.runs, binding.instances, layout)
      : gatherPages(query, binding, storage));
}

/**
 * One page per run. A run that covers its chunk borrows the chunk's own entity list and counts
 * the rows it had when the page was made, so rows appended later stay outside it. Any other run
 * copies its stretch of the list.
 */
function createRunPages(
  storage: TableStorage,
  runs: number[],
  instances: TraitInstance[],
  layout: SelectionLayout
) {
  const pages: QueryPage<any>[] = [];
  for (let r = 0, first = 0; r < runs.length; r += 3) {
    const chunk = runs[r];
    const start = runs[r + 1];
    const count = runs[r + 2] - first;
    first = runs[r + 2];
    const entities = getChunkEntities(storage, chunk);
    const rows = identity.subarray(start, start + count);
    pages.push({
      index: pages.length,
      start,
      entities: count === entities.length ? entities : entities.slice(start, start + count),
      stores: (layout.stores[chunk] ??= instances.map((instance) => getColumnPage(instance, chunk))),
      indices: instances.map(() => rows),
      count,
    });
  }
  return pages;
}

function sameRows(first: Uint16Array, rows: number[]) {
  for (let i = 0; i < first.length; i++) if (first[i] !== rows[i]) return false;
  return true;
}

/**
 * Pages built entity by entity, for a query that another term narrows and for a selection that
 * also reads traits stored by entity id. Storage groups the entities by the chunk of their row,
 * and by their entity page as well when the selection reads both storages.
 */
function gatherPages(
  query: QueryInstance,
  binding: ViewBinding,
  storage: TableStorage
): QueryPage<any>[] {
  const { instances, traits } = binding;
  const mixed = traits.some((trait) => trait.storage !== 'table');
  const { dense, length } = query.exposed;
  const groups = groupRows(storage, dense as Entity[], length, mixed);
  return groups.map(({ chunk, page, entities, rows: tableRows, ids }, index) => {
    const rows = Uint16Array.from(tableRows);
    const idRows = mixed && !sameRows(rows, ids) ? Uint16Array.from(ids) : rows;
    const stores: ReturnType<typeof getColumnPage>[] = [];
    const indices: Uint16Array[] = [];
    for (let j = 0; j < instances.length; j++) {
      const instance = instances[j];
      if (traits[j].storage !== 'table') {
        stores.push(getColumnPage(instance, page));
        indices.push(idRows);
      } else {
        stores.push(getChunkColumns(storage, instance, chunk));
        indices.push(rows);
      }
    }
    const first = indices[0];
    return {
      index,
      start: indices.every((other) => other === first) ? consecutiveStart(first) : undefined,
      entities,
      stores,
      indices,
      count: entities.length,
    };
  });
}
