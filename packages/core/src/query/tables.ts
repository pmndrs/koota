import { getArchetype } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { assertTableScope } from '../command/buffer';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { requestStorage } from '../trait/promotion';
import { isMovable } from '../trait/trait';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { reviewWalks } from './archetypes';
import { destroyTableEntities } from './bulk';
import {
  columnArguments,
  gatherColumns,
  markColumnWrites,
  readGlobals,
  tableRuns,
  writableGlobalError,
  writeBackColumns,
} from './columns';
import { ensureSelectionLayout } from './layout';
import { gatherQuery } from './sources';
import type {
  GatheredColumns,
  QueryInstance,
  SelectionLayout,
  TableCache,
  TableEntry,
} from './types';

let gatheredRevision = 0;

/** Whole tables stay in place until the caller's explicit defer scope ends. */
export function getQueryTables(query: QueryInstance, binding: ViewBinding): TableEntry[] {
  const { ctx } = query;
  assertTableScope(ctx);
  if (++query.walks === query.reviewWalks) reviewWalks(ctx, query);
  const layout = ensureSelectionLayout(query, binding);
  if (layout.globals?.writable) throw writableGlobalError();
  if (!layout.required) {
    throw new Error(
      'Koota: tables() requires a table column for every selected trait. Use select() to choose required traits.'
    );
  }
  if (query.nodes === null) throw createPartialTablesError(query);
  const columns = binding.instances.length;
  const partial = query.rowFilter !== null || (columns !== 0 && layout.storage !== 'table');
  if (partial) {
    const named = query.traitInstances;
    // Declared storage and machine states cannot move.
    for (let i = 0; i < named.length; i++) {
      if (!named[i].splits && !isMovable(named[i].trait[$internal])) {
        throw createPartialTablesError(query);
      }
    }
    // Storage reviews wait until the world is at rest.
    for (let i = 0; i < named.length; i++) {
      if (!named[i].splits) requestStorage(ctx, named[i].trait);
    }
  }
  query.usesTables = true;
  const caches = (layout.tables ??= []);
  const cache = (caches[layout.tableDepth] ??= createTableCache(layout, binding));
  const values = readGlobals(ctx, binding, cache.values);
  if (values === undefined) return [];

  // A dying entity's row stays in the table while removal hooks run, outside the query.
  const { leaving } = ctx.archetypes;
  if (
    partial ||
    (leaving !== undefined && query.nodes.includes(getArchetype(ctx.archetypes, leaving)))
  ) {
    return gatherTable(query, binding, layout, values);
  }

  if (cache.revision !== ctx.archetypes.revision) {
    refreshTables(query, binding, layout, cache, values);
  }
  const entries = cache.entries;
  if (entries.length === 0) return entries;
  if (values !== null) {
    // Schema records update in place. A factory trait can be replaced between calls.
    const terms = layout.globals!.terms;
    for (let i = 0; i < terms.length; i++) {
      const { instance, at } = terms[i];
      if (at < 0 || instance.trait[$internal].cursor !== undefined) continue;
      for (let t = 0; t < entries.length; t++) entries[t][at] = values[i];
    }
    layout.tableDepth++;
  }
  ctx.tableReleases.push(cache.release);
  return entries;
}

function createTableCache(layout: SelectionLayout, binding: ViewBinding): TableCache {
  return {
    revision: -1,
    entries: [],
    byId: [],
    values: [],
    release() {
      if (layout.globals !== null) layout.tableDepth--;
      markColumnWrites(binding);
    },
  };
}

/** Keep tuples by archetype so an empty table only shifts entries in the active list. */
function refreshTables(
  query: QueryInstance,
  binding: ViewBinding,
  layout: SelectionLayout,
  cache: TableCache,
  values: unknown[] | null
) {
  const { ctx } = query;
  const runs = tableRuns(query, binding, layout);
  const entries = cache.entries;
  let offset = 0;
  let n = 0;
  if (runs !== null) {
    for (let r = 0; r < runs.length; r += 3) {
      const id = runs[r];
      const node = ctx.archetypes.byId[id]!;
      const end = runs[r + 2];
      let entry = cache.byId[id];
      if (entry === undefined) {
        const columns = layout.stores[id]!;
        const args = values === null ? columns : columnArguments(columns, layout.globals!, values);
        entry = cache.byId[id] = [
          ...args,
          createTable(ctx, node.entities, offset, cache.release, node),
        ];
      } else {
        const table = entry[entry.length - 1] as ReturnType<typeof createTable>;
        if (table.revision !== node.version) {
          entry[entry.length - 1] = createTable(ctx, node.entities, offset, cache.release, node);
        } else if (table.offset !== offset) table.offset = offset;
      }
      entries[n] = entry;
      offset = end;
      n++;
    }
  }
  entries.length = n;
  cache.revision = ctx.archetypes.revision;
}

/** Names a trait whose storage was declared sparse, which nothing but its declaration changes. */
function createPartialTablesError(query: QueryInstance) {
  const sparse = query.traitInstances.find((instance) => {
    const { kind, machine, storage } = instance.trait[$internal];
    return kind === 'trait' && machine === undefined && storage === 'sparse';
  });
  return new Error(
    sparse === undefined
      ? 'Koota: tables() requires whole tables. Use eachRow() when only some rows match.'
      : `Koota: tables() requires whole tables, and trait ${sparse.trait.id} is declared with sparse storage. Leave its storage undeclared or declare it 'table', or use eachRow().`
  );
}

/** All selections of the same query see each other's edits while a storage move waits. */
function gatherTable(
  query: QueryInstance,
  binding: ViewBinding,
  layout: SelectionLayout,
  values: unknown[] | null
): TableEntry[] {
  const { ctx } = query;
  if (query.temporary === null) {
    const entities = gatherQuery(query);
    if (entities.length === 0) return [];
    const columns: GatheredColumns = new Map();
    query.temporary = { entities, columns };
    ctx.tableReleases.push(() => {
      query.temporary = null;
      writeBackColumns(columns);
    });
  }
  const { entities, columns } = query.temporary;
  const args = gatherColumns(ctx, binding, layout, entities, entities.length, values, columns);
  if (values !== null) layout.tableDepth++;
  const release = () => {
    if (values !== null) layout.tableDepth--;
  };
  ctx.tableReleases.push(release);
  return [[...args, createTable(ctx, entities, 0, release)]];
}

function createTable(
  ctx: WorldContext,
  entities: readonly Entity[],
  offset: number,
  release: () => void,
  node?: Archetype
) {
  const revision = node?.version ?? ++gatheredRevision;
  function destroy(count: number) {
    // A saved method must never target replacement rows, even inside a later defer.
    if (!ctx.tableReleases.includes(release) || (node && node.version !== revision)) {
      throw new Error('Koota: Use the table inside the world.defer() call that returned it.');
    }
    destroyTableEntities(ctx, node, entities, count);
  }
  return {
    id: node?.id ?? 0,
    revision,
    count: entities.length,
    offset,
    entities,
    destroy,
    destroyAll() {
      destroy(entities.length);
    },
  };
}
