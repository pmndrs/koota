import { getArchetype, getArchetypeColumns } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { holdsTrait } from '../trait/membership';
import { requestStorage } from '../trait/promotion';
import { isMovable } from '../trait/trait';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { reviewWalks } from './archetypes';
import { destroyTableEntities } from './bulk';
import { ensureSelectionLayout } from './layout';
import { layoutQueryTables } from './table-layout';
import type { ColumnGlobals, QueryInstance, SelectionLayout, TableCache, TableEntry } from './types';

/**
 * Hands out the query's whole tables as they are stored. They are good until entities enter,
 * leave or move, which a caller that changes them holds off with a defer scope. The entries are
 * kept and handed out again, so a later call writes over them.
 *
 * Every trait the query names has to be in the tables, and the query keeps them there for as long
 * as it lives. One that the trait domain moved out is brought back before the tables are handed
 * over, which moves rows, so it needs a world where no walk or hook holds a row.
 */
export function getQueryTables(query: QueryInstance, binding: ViewBinding): TableEntry[] {
  const { ctx } = query;
  if (++query.walks === query.reviewWalks) reviewWalks(ctx, query);
  let layout = ensureSelectionLayout(query, binding);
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
      if (!named[i].splits && !isMovable(named[i].trait[$internal])) {
        throw createPartialTablesError(query);
      }
    }
    // The query says what it needs before the first trait is reviewed.
    query.usesTables = true;
    for (let i = 0; i < named.length; i++) {
      if (!named[i].splits) requestStorage(ctx, named[i].trait);
    }
    layout = ensureSelectionLayout(query, binding);
    if (isPartial(query, layout, columns)) {
      // The review runs once the world is at rest, so a later call finds whole tables.
      throw new Error(
        "Koota: tables() has to bring a trait back to the tables, and rows cannot move while a walk or a hook holds them. Call tables() on this query first, or declare the storage of its traits 'table'."
      );
    }
  }
  query.usesTables = true;
  // A dying entity's row stays in the table while removal hooks run, outside the query.
  const { leaving } = ctx.archetypes;
  if (leaving !== undefined && query.nodes.includes(getArchetype(ctx.archetypes, leaving))) {
    throw new Error(
      'Koota: tables() cannot borrow a table while one of its entities is being destroyed.'
    );
  }
  const cache = (layout.tables ??= { revision: -1, entries: [], byId: [], values: [] });
  const values = readGlobals(ctx, binding, cache.values);
  if (values === undefined) return [];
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
  }
  // A column write tells no one, so the traits handed out to write count as written from here.
  markColumnWrites(binding);
  return entries;
}

/** Some rows of a matching table are outside the query, or a selected trait is outside the tables. */
function isPartial(query: QueryInstance, layout: SelectionLayout, columns: number) {
  return query.rowFilter !== null || (columns !== 0 && layout.storage !== 'table');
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
        entry = cache.byId[id] = [...args, createTable(ctx, node.entities, offset, node)];
      } else {
        const table = entry[entry.length - 1] as ReturnType<typeof createTable>;
        if (table.revision !== node.version) {
          entry[entry.length - 1] = createTable(ctx, node.entities, offset, node);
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
      ? 'Koota: tables() requires whole tables. Use each() when only some rows match.'
      : `Koota: tables() requires whole tables, and trait ${sparse.trait.id} is declared with sparse storage. Leave its storage undeclared or declare it 'table', or use each().`
  );
}

/**
 * A walk with no world terms needs no buffer. If a required term is missing, undefined skips
 * the walk. Otherwise each nesting depth reuses its own records and their tuples.
 */
function readGlobals(ctx: WorldContext, binding: ViewBinding, buffer?: unknown[]) {
  const { globals } = binding.layout!;
  if (globals === null) return null;
  if (ctx.worldEntity === null) return;
  const eid = getEntityId(ctx.worldEntity);
  const values = buffer ?? (globals.buffers[binding.walkDepth] ??= []);
  for (let i = 0; i < globals.terms.length; i++) {
    const { instance, at } = globals.terms[i];
    if (!holdsTrait(ctx, eid, instance)) return;
    if (at < 0) continue;
    const { cursor, get } = instance.trait[$internal];
    if (cursor === undefined) values[i] = get(ctx, eid, instance.store);
    else {
      const copy = (values[i] ??= cursor.createCopy());
      cursor.readCopy(ctx, eid, instance.store, copy);
    }
  }
  return values;
}

/** Insert world values in selection order, leaving the column indices alone. */
function columnArguments<T>(columns: T[], globals: ColumnGlobals, values: T[]): T[] {
  const args = columns.slice();
  for (let i = 0; i < globals.terms.length; i++) {
    const { at } = globals.terms[i];
    if (at >= 0) args.splice(at, 0, values[i]);
  }
  return args;
}

/** The runs of the query's tables, with the columns of each selected trait kept by archetype. */
function tableRuns(query: QueryInstance, binding: ViewBinding, layout: SelectionLayout) {
  layoutQueryTables(query, layout);
  const { runs, stores } = layout;
  if (runs === null) return null;
  for (let r = 0; r < runs.length; r += 3) {
    const id = runs[r];
    stores[id] ??= binding.instances.map((instance) => getArchetypeColumns(instance, id));
  }
  return runs;
}

/** Invalidate dependent sorts even though column writes do not send change events. */
function markColumnWrites(binding: ViewBinding) {
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
}

function createTable(
  ctx: WorldContext,
  entities: readonly Entity[],
  offset: number,
  node: Archetype
) {
  const revision = node.version;
  function destroy(count: number) {
    // A saved method must never target replacement rows.
    if (node.version !== revision) {
      throw new Error('Koota: The table changed since tables() returned it. Call tables() again.');
    }
    destroyTableEntities(ctx, node, entities, count);
  }
  return {
    id: node.id,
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
