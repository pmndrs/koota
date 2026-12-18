import { sharedSpace } from '../archetype/space';
import { getArchetype, getArchetypeColumns } from '../archetype/rows';
import type { Archetype, ArchetypeGraph } from '../archetype/types';
import { runAtRest } from '../command/buffer';
import { getEntityId } from '../entity/handle';
import { holdsTrait } from '../trait/membership';
import { requestTable } from '../trait/promotion';
import { isMovable } from '../trait/trait';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { reviewWalks } from './archetypes';
import { ensureSelectionLayout } from './layout';
import type {
  ColumnGlobals,
  QueryInstance,
  SelectionLayout,
  Table,
  TableCache,
  TableEntry,
} from './types';

/**
 * Hands out the query's whole tables as they are stored. They are good until entities enter,
 * leave or move, which a caller that changes them holds off with a defer scope. The entries are
 * kept and handed out again, so a later call writes over them.
 *
 * A selection is checked the first time. Its layout is made again when a trait it reads or
 * tests changes storage, so a layout that keeps tables still has whole ones.
 */
export function getQueryTables(query: QueryInstance, binding: ViewBinding): TableEntry[] {
  const { ctx } = query;
  if (++query.walks === query.reviewWalks) reviewWalks(ctx, query);
  const cache = ensureSelectionLayout(query, binding).tables ?? createTableCache(query, binding);
  const graph = ctx.archetypes;
  if (graph.leaving !== undefined) guardDyingRow(query, graph);
  const globals = cache.globals;
  const values = globals === null ? null : readGlobals(ctx, globals, cache.values);
  if (values === undefined) return [];
  if (cache.revision !== graph.revision) refreshTables(query, binding, cache, values);
  const entries = cache.entries;
  if (entries.length === 0) return entries;
  if (values !== null) writeGlobals(globals!, entries, values);
  // A column write tells no one, so the traits handed out to write count as written from here,
  // which also has a sort keyed on one of them read again.
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
  return entries;
}

/** A dying entity's row stays in its table while removal hooks run, outside the query. */
function guardDyingRow(query: QueryInstance, graph: ArchetypeGraph) {
  if (query.nodes!.includes(getArchetype(graph, graph.leaving!))) {
    throw new Error(
      'Koota: tables() cannot hand out a table while one of its entities is being destroyed.'
    );
  }
}

/**
 * Checks that a selection can be handed out as whole tables and gives its layout the cache that
 * keeps them.
 *
 * A shared query reserves its row traits in tables and can restore them when no rows are held.
 * In an isolated world a query can only use the whole tables it already matches.
 */
function createTableCache(query: QueryInstance, binding: ViewBinding): TableCache {
  let layout = binding.layout!;
  if (layout.globals?.writable) {
    throw new Error(
      'Koota: tables() can only read a trait of the world. Use R(Global(T)) to read it, or each() to write it.'
    );
  }
  if (!layout.required) {
    throw new Error(
      'Koota: tables() requires a table column for every selected trait. Use select() to choose required traits.'
    );
  }
  if (query.nodes === null) throw createPartialTablesError(query);
  const shared = query.ctx.archetypes.space === sharedSpace;
  const columns = binding.instances.length;
  if (isPartial(query, layout, columns)) {
    if (!shared) throw createPartialTablesError(query);
    const named = query.traitInstances;
    // Declared storage and machine states cannot move.
    for (let i = 0; i < named.length; i++) {
      if (!named[i].splits && !isMovable(named[i].context)) {
        throw createPartialTablesError(query);
      }
    }
    // Declare the requirement once, even when several calls meet the same open walk.
    if (!query.usesTables) {
      query.usesTables = true;
      restoreTables(query);
    }
    layout = ensureSelectionLayout(query, binding);
    if (isPartial(query, layout, columns)) {
      // The request follows the blocking scope, even if it belongs to another world.
      throw new Error(
        "Koota: tables() has to bring a trait back to the tables, and rows cannot move during a walk, a hook or another world's defer scope. Call tables() on this query first, or declare the storage of its traits 'table'."
      );
    }
  }
  query.usesTables = shared;
  return (layout.tables = {
    revision: -1,
    entries: [],
    byId: [],
    globals: layout.globals,
    values: [],
  });
}

/** The request belongs to the query and expires with it, even when another world holds rows. */
function restoreTables(query: QueryInstance) {
  const { ctx, traitInstances } = query;
  for (const instance of traitInstances) {
    if (instance.splits) continue;
    const blocked = requestTable(ctx, instance);
    if (blocked === undefined) continue;
    runAtRest(blocked, () => {
      if (ctx.queriesHashMap.get(query.hash) === query) restoreTables(query);
    });
    return;
  }
}

/**
 * Puts the world values read for this call in every entry. A schema record is one object that
 * updates in place, so only a value stored whole, which can be replaced between calls, is written.
 */
function writeGlobals(globals: ColumnGlobals, entries: TableEntry[], values: unknown[]) {
  const terms = globals.terms;
  for (let i = 0; i < terms.length; i++) {
    const { instance, at } = terms[i];
    if (at < 0 || instance.context.cursor !== undefined) continue;
    for (let t = 0; t < entries.length; t++) entries[t][at] = values[i];
  }
}

/** Some rows of a matching table are outside the query, or a selected trait is outside the tables. */
function isPartial(query: QueryInstance, layout: SelectionLayout, columns: number) {
  return query.rowFilter !== null || (columns !== 0 && layout.storage !== 'table');
}

/**
 * Lists an entry for each table that holds entities, which ends with the table and the count of
 * rows in the entries before it. Entries are kept by archetype, so a table that empties or fills
 * only changes the list.
 */
function refreshTables(
  query: QueryInstance,
  binding: ViewBinding,
  cache: TableCache,
  values: unknown[] | null
) {
  const { ctx } = query;
  const nodes = query.nodes!;
  const { entries, byId } = cache;
  let offset = 0;
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const count = node.entities.length;
    if (count === 0) continue;
    const table = readTable(ctx, node.id);
    let entry = byId[node.id];
    if (entry === undefined) {
      const columns: unknown[] = binding.instances.map((instance) =>
        getArchetypeColumns(instance, node.id)
      );
      // World values go in at their place in the selection.
      if (values !== null) {
        const terms = cache.globals!.terms;
        for (let t = 0; t < terms.length; t++) {
          if (terms[t].at >= 0) columns.splice(terms[t].at, 0, values[t]);
        }
      }
      entry = byId[node.id] = [...columns, table, offset];
    } else {
      entry[entry.length - 2] = table;
      entry[entry.length - 1] = offset;
    }
    entries[n++] = entry;
    offset += count;
  }
  if (entries.length !== n) entries.length = n;
  cache.revision = ctx.archetypes.revision;
}

/** Point to the sparse row trait when a storage declaration could make whole tables possible. */
function createPartialTablesError(query: QueryInstance) {
  const sparse = query.traitInstances.find((instance) => {
    const { kind, machine, storage } = instance.context;
    return kind === 'trait' && machine === undefined && storage === 'sparse';
  });
  if (sparse && query.ctx.archetypes.space !== sharedSpace) {
    return new Error(
      `Koota: tables() requires whole tables. Trait ${sparse.trait.id} is sparse. Use setStorage('table') before use, or use each().`
    );
  }
  return new Error(
    sparse === undefined
      ? 'Koota: tables() requires whole tables. Use each() when only some rows match.'
      : `Koota: tables() requires whole tables, and trait ${sparse.trait.id} is declared with sparse storage. Leave its storage undeclared or declare it 'table', or use each().`
  );
}

/**
 * Reads the world values a selection names into the list given. A world that lacks one of the
 * traits gives undefined, and the selection has no tables.
 */
function readGlobals(ctx: WorldContext, globals: ColumnGlobals, values: unknown[]) {
  if (ctx.worldEntity === null) return;
  const eid = getEntityId(ctx.worldEntity);
  for (let i = 0; i < globals.terms.length; i++) {
    const { instance, at } = globals.terms[i];
    if (!holdsTrait(ctx, eid, instance)) return;
    if (at < 0) continue;
    const { cursor, get } = instance.context;
    if (cursor === undefined) values[i] = get(ctx, eid, instance.store);
    else {
      const copy = (values[i] ??= cursor.createCopy());
      cursor.readCopy(ctx, eid, instance.store, copy);
    }
  }
  return values;
}

/**
 * The handle of an archetype's table. A world keeps one for each table, which tables() hands out
 * with the columns and a row names as its table. A table whose rows changed gets a new handle,
 * so a saved one never stands for other rows.
 */
export function readTable(ctx: WorldContext, id: number): Table {
  const node = ctx.archetypes.byId[id];
  const table = ctx.tableHandles[id];
  if (table !== undefined && table.revision === node.version) return table;
  return (ctx.tableHandles[id] = createTable(node));
}

function createTable(node: Archetype): Table {
  return {
    id: node.id,
    revision: node.version,
    count: node.entities.length,
    entities: node.entities,
  };
}
