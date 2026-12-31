import { getArchetype, getArchetypeColumns } from '../archetype/rows';
import type { Archetype, ArchetypeGraph } from '../archetype/types';
import { runAtRest } from '../command/buffer';
import { getEntityId } from '../entity/handle';
import type { Table } from '../storage/types';
import { holdsTrait } from '../trait/membership';
import { requestTable } from '../trait/promotion';
import { isMovable } from '../trait/trait';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { ensureSelectionLayout } from './layout';
import type {
  ColumnGlobals,
  QueryInstance,
  SelectionLayout,
  ArchetypeHandle,
  TableCache,
  CachedTableEntry,
} from './types';

/**
 * Hands out the query's whole tables as they are stored. They are good until entities enter,
 * leave or move, which a caller that changes them holds off with a defer scope. The entries are
 * kept and handed out again, so a later call writes over them.
 *
 * A selection is checked the first time. Its layout is made again when a trait it reads or
 * tests changes storage, so a layout that keeps tables still has whole ones.
 *
 * The view keeps what it is handed where a call has nothing to do for as long as that stands.
 * Tables handed out to write count as written with every call, and the values of the world are
 * read with every call, so neither is kept.
 */
export function getQueryTables(
  query: QueryInstance,
  binding: ViewBinding,
  view: { kept: TableCache | null }
): CachedTableEntry[] {
  const { ctx } = query;
  const cache = ensureSelectionLayout(query, binding).tables ?? createTableCache(query, binding);
  const graph = ctx.archetypes;
  if (graph.leaving !== undefined) guardDyingRow(query, graph);
  const globals = cache.globals;
  if (globals !== null && !readGlobals(ctx, globals, cache.values)) return [];
  if (cache.revision !== graph.revision) {
    refreshTables(query, binding, cache);
    if (globals === null && binding.written.length === 0) view.kept = cache;
  }
  const entries = cache.entries;
  if (entries.length === 0) return entries;
  // A column write tells no one, so the traits handed out to write count as written from here,
  // which also has a sort keyed on one of them read again.
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
  return entries;
}

/**
 * The query's tables where each is whole as it is stored, for a kernel that goes through them
 * inside another walk. They are kept until a row moves. It asks nothing of storage, so a query
 * without whole tables has none here.
 */
export function readWholeTables(query: QueryInstance, binding: ViewBinding): Table[] | undefined {
  const { archetypes } = query.ctx;
  const layout = ensureSelectionLayout(query, binding);
  if (archetypes.leaving !== undefined) return;
  if (layout.wholeAt === archetypes.revision) return layout.whole;
  layout.wholeAt = archetypes.revision;
  if (
    query.nodes === null ||
    !layout.required ||
    layout.globals !== null ||
    isPartial(query, layout, binding.instances.length)
  )
    return (layout.whole = undefined);
  const tables: Table[] = [];
  for (const { id, entities, version } of query.nodes) {
    const count = entities.length;
    if (count !== 0) tables.push({ columns: readColumns(binding, id), count, revision: version });
  }
  return (layout.whole = tables);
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
 * The query reserves its row traits in tables for as long as it lives and can restore them when
 * no rows are held. In an isolated world this request is the only read that shapes storage.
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
  const columns = binding.instances.length;
  if (isPartial(query, layout, columns)) {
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
      // The request is honored once the world is at rest.
      throw new Error(
        "Koota: tables() has to bring a trait back to the tables, and rows cannot move during a walk or a hook. Call tables() on this query first, or declare the storage of its traits 'table'."
      );
    }
  }
  query.usesTables = true;
  return (layout.tables = {
    revision: -1,
    entries: [],
    byId: [],
    globals: layout.globals,
    values: [],
  });
}

/** The request belongs to the query and expires with it. A world that holds rows honors it at rest. */
function restoreTables(query: QueryInstance) {
  const { ctx, traitInstances } = query;
  for (const instance of traitInstances) {
    if (instance.splits || !requestTable(ctx, instance)) continue;
    runAtRest(ctx, () => {
      if (ctx.queriesHashMap.get(query.hash) === query) restoreTables(query);
    });
    return;
  }
}

/** Some rows of a matching table are outside the query, or a selected trait is outside the tables. */
function isPartial(query: QueryInstance, layout: SelectionLayout, columns: number) {
  return query.rowFilter !== null || (columns !== 0 && layout.storage !== 'table');
}

/** The columns a table is handed out with, which are those of the trait where it is the only one. */
function readColumns({ instances }: ViewBinding, id: number) {
  if (instances.length === 1) return getArchetypeColumns(instances[0], id);
  return instances.map((instance) => getArchetypeColumns(instance, id));
}

/**
 * Each selection keeps its projections by archetype. Only the row metadata and offset change.
 * All its tables share the same globals array, refreshed once per call.
 */
function refreshTables(query: QueryInstance, binding: ViewBinding, cache: TableCache) {
  const { ctx } = query;
  const nodes = query.nodes!;
  const { entries, byId } = cache;
  let offset = 0;
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const count = node.entities.length;
    if (count === 0) continue;
    const archetype = readArchetype(ctx, node.id);
    let entry = byId[node.id];
    if (entry === undefined) {
      entry = byId[node.id] = {
        table: { columns: readColumns(binding, node.id), count, revision: archetype.revision },
        archetype,
        offset,
        globals: cache.values,
      };
    } else {
      entry.table.count = count;
      entry.table.revision = archetype.revision;
      entry.archetype = archetype;
      entry.offset = offset;
    }
    entries[n++] = entry;
    offset += count;
  }
  if (entries.length !== n) entries.length = n;
  cache.revision = ctx.archetypes.revision;
}

/** Names a trait whose storage was declared sparse, which nothing but its declaration changes. */
function createPartialTablesError(query: QueryInstance) {
  const sparse = query.traitInstances.find((instance) => {
    const { kind, machine, storage } = instance.context;
    return kind === 'trait' && machine === undefined && storage === 'sparse';
  });
  return new Error(
    sparse === undefined
      ? 'Koota: tables() requires whole tables. Use each() when only some rows match.'
      : `Koota: tables() requires whole tables, and trait ${sparse.trait.id} is declared with sparse storage. Leave its storage undeclared or declare it 'table', or use each().`
  );
}

/**
 * Reads the world values a selection names into the list given. A world that lacks one of the
 * traits, or holds one that has to be absent, gives the selection no tables.
 */
function readGlobals(ctx: WorldContext, globals: ColumnGlobals, values: unknown[]) {
  if (ctx.worldEntity === null) return false;
  const eid = getEntityId(ctx.worldEntity);
  for (let i = 0; i < globals.terms.length; i++) {
    const { instance, at, absent } = globals.terms[i];
    if (holdsTrait(ctx, eid, instance) === absent) return false;
    if (at < 0) continue;
    const { cursor, get } = instance.context;
    if (cursor === undefined) values[at] = get(ctx, eid, instance.store);
    else {
      const copy = (values[at] ??= cursor.createCopy());
      cursor.readCopy(ctx, eid, instance.store, copy);
    }
  }
  return true;
}

/** All selections share a handle until the rows of this archetype change. */
export function readArchetype(ctx: WorldContext, id: number): ArchetypeHandle {
  const node = ctx.archetypes.byId[id];
  const handle = ctx.archetypeHandles[id];
  if (handle !== undefined && handle.revision === node.version) return handle;
  return (ctx.archetypeHandles[id] = createArchetypeHandle(node));
}

function createArchetypeHandle(node: Archetype): ArchetypeHandle {
  return {
    id: node.id,
    revision: node.version,
    count: node.entities.length,
    entities: node.entities,
  };
}
