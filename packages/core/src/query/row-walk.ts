import { compileMarkedRows } from '../archetype/marks';
import { compileRowLookup, readArchetypeId } from '../archetype/row-pages';
import { getArchetype, getArchetypeColumns, groupRows } from '../archetype/rows';
import type { MarkTest } from '../archetype/types';
import { ENTITY_ID_MASK, getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { keepTraitInTables, requestWalkReview } from '../trait/promotion';
import type { TraitInstance } from '../trait/types';
import { beginDefer, endDefer } from '../command/buffer';
import type { EntitySource, ViewBinding, WalkGuard } from '../view/types';
import type { WorldContext } from '../world/types';
import { ensureSelectionLayout, sparseLayout, walksPages } from './layout';
import { readQueryEntities, stampMembership } from './sources';
import { layoutQueryTables } from './table-layout';
import type {
  GroupWalk,
  IdWalks,
  ListWalk,
  QueryInstance,
  RowCallback,
  RowWalk,
  SelectionLayout,
  TableWalk,
} from './types';

let walkSerial = 0;

/**
 * Compiles the walk that hands a callback the columns of a row and the row. The loop over the
 * runs of a query's archetypes is the one each uses, and with a test of marks so are the loops
 * over the marked rows, so nothing is gathered first. The serial line keeps every source
 * distinct, since V8 hands identical sources one shared function and its record of the callback.
 */
function compileRowWalk(columns: number, test: MarkTest | null): RowWalk {
  const names = Array.from({ length: columns }, (_, i) => `c${i}`);
  const call = `callback(${[...names, 'row'].join(', ')});`;
  const marks = test === null ? null : compileMarkedRows(test);
  return new Function(`'use strict';
  // row walk ${walkSerial++}
  return function rows(ctx, callback, runs, stores) {
    var first = 0;
    for (var r = 0; r < runs.length; r += 3) {
      var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
      var delta = first - start, limit = end - delta;
      var columns = stores[pg];
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
      ${
        marks === null
          ? `for (var row = start; row < limit; row = (row + 1) | 0) { ${call} }`
          : `${marks.bind}
      ${marks.rows(call)}`
      }
      first = end;
    }
  }`)() as RowWalk;
}

/**
 * The two walks for traits stored by entity id, where a page of ids holds the columns and the
 * row is the id's place in the page.
 *
 * The walk by page goes through the list of the query's entities by page. A page whose ids
 * follow one another is walked as a count from its first row and any other reads its rows from
 * the list. The walk by row goes through the rows of the query's archetypes and keeps no list,
 * for a query whose entities have just changed. A row gives an entity, whose id names the page
 * and the row in it.
 *
 * A schema trait's columns of a page are an object, made once and kept by page. It is made by a
 * constructor of its own. An object literal would share its shape with any literal of the same
 * field names in user code, and a number field of theirs would then be stored as an object. Any
 * other trait keeps its records by page already. The walk by page makes the object when it comes to a page.
 * The walk by row changes page inside its loop, where a branch that makes one slows every row,
 * so the objects of the world's own pages with columns are made before it starts. A page of
 * another world is left out, since it may come to this one later with other columns.
 */
function compileIdWalks(instances: TraitInstance[], test: MarkTest | null): IdWalks {
  const names = instances.map((_, i) => `c${i}`);
  const take: string[] = [];
  const make: string[] = [];
  const fill: string[] = [];
  const kept: string[] = [];
  instances.forEach((instance, i) => {
    const store = instance.store as object;
    if (Array.isArray(store)) {
      take.push(`c${i} = s${i}[page];`);
      return;
    }
    const keys = Object.keys(store).map((key) => JSON.stringify(key));
    const columns = `new K${i}(${keys.map((key) => `s${i}[${key}][page]`).join(', ')})`;
    kept.push(
      `function K${i}(${keys.map((_, k) => `k${k}`).join(', ')}) { ${keys.map((key, k) => `this[${key}] = k${k};`).join(' ')} }`
    );
    kept.push(`var p${i} = [];`);
    take.push(`c${i} = p${i}[page];`);
    make.push(`if (c${i} === undefined) c${i} = p${i}[page] = ${columns};`);
    fill.push(
      `if (p${i}[page] === undefined && s${i}[${keys[0]}][page] !== undefined) p${i}[page] = ${columns};`
    );
  });
  const marks = test === null ? null : compileMarkedRows(test);
  const body = `var eid = members[row] & ${ENTITY_ID_MASK}, page = eid >>> 10;
        if (page !== previous) { previous = page; ${take.join(' ')} }
        callback(${[...names, 'eid & 1023'].join(', ')});`;
  return new Function(
    ...instances.map((_, i) => `s${i}`),
    `'use strict';
  // id walks ${walkSerial++}
  ${kept.join(' ')}
  function fill(owned) {
    for (var n = 0; n < owned.length; n++) { var page = owned[n]; ${fill.join(' ')} }
  }
  return {
    byPage: function rowsByPage(ctx, callback, sparse) {
      var offsets = sparse.offsets, starts = sparse.pageStarts, counts = sparse.pageCounts;
      var ids = sparse.pageIds, firsts = sparse.pageFirsts, ${names.join(', ')};
      for (var p = 0, total = sparse.pageCount; p < total; p++) {
        var page = ids[p], first = firsts[p];
        ${take.join(' ')} ${make.join(' ')}
        if (first >= 0) {
          for (var row = first, limit = first + counts[p]; row < limit; row = (row + 1) | 0) {
            callback(${[...names, 'row'].join(', ')});
          }
        } else {
          for (var i = starts[p], end = i + counts[p]; i < end; i = (i + 1) | 0) {
            callback(${[...names, 'offsets[i]'].join(', ')});
          }
        }
      }
    },
    byRow: function rowsByRow(ctx, callback, runs) {
      fill(ctx.entityIndex.ownedPages);
      var first = 0, previous = -1, ${names.join(', ')};
      for (var r = 0; r < runs.length; r += 3) {
        var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
        var delta = first - start, limit = end - delta;
        var members = ctx.archetypes.byId[pg].entities;
        ${
          marks === null
            ? `for (var row = start; row < limit; row = (row + 1) | 0) { ${body} }`
            : `${marks.bind}
        ${marks.rows(body)}`
        }
        first = end;
      }
    },
    byList: function rowsInOrder(ctx, callback, list) {
      var dense = list.dense, previous = -1, ${names.join(', ')};
      for (var i = 0, length = list.length; i < length; i = (i + 1) | 0) {
        var eid = dense[i] & ${ENTITY_ID_MASK}, page = eid >>> 10;
        if (page !== previous) { previous = page; ${take.join(' ')} ${make.join(' ')} }
        callback(${[...names, 'eid & 1023'].join(', ')});
      }
    },
  };`
  )(...instances.map((instance) => instance.store)) as IdWalks;
}

/** The same callback over rows gathered entity by entity and grouped by their archetype. */
function compileGroupWalk(columns: number): GroupWalk {
  const names = Array.from({ length: columns }, (_, i) => `c${i}`);
  return new Function(`'use strict';
  // group walk ${walkSerial++}
  return function rowsOfGroups(ctx, callback, groups, stores) {
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g], rows = group.rows, columns = stores[group.archetype];
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
      for (var i = 0; i < rows.length; i = (i + 1) | 0) {
        callback(${[...names, 'rows[i]'].join(', ')});
      }
    }
  }`)() as GroupWalk;
}

/**
 * The same callback over the entities of a list in its order. Each entity's row is found in the
 * row pages, and the columns change only when the archetype does.
 */
function compileListWalk(columns: number): ListWalk {
  const names = Array.from({ length: columns }, (_, i) => `c${i}`);
  return new Function(`'use strict';
  // list walk ${walkSerial++}
  return function rowsInOrder(ctx, callback, list, stores) {
    var dense = list.dense, rows = ctx.archetypes.rows, previous = -1, ${names.join(', ')};
    for (var i = 0, length = list.length; i < length; i = (i + 1) | 0) {
      var index = dense[i] & ${ENTITY_ID_MASK};
      ${compileRowLookup('rows')}
      if (p !== previous) {
        previous = p;
        var columns = stores[p];
        ${names.map((name, i) => `${name} = columns[${i}];`).join(' ')}
      }
      callback(${[...names, 'o'].join(', ')});
    }
  }`)() as ListWalk;
}

/** Even an empty walk needs the selected columns to keep sharing a row. */
function requireRowLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  let layout = ensureSelectionLayout(query, binding);
  if (layout.storage === 'mixed') {
    // Columns share a row in one storage only. A selected trait a review moved out of the tables
    // comes back here, as it does for a walk of whole tables.
    const selected = binding.instances;
    for (let i = 0; i < selected.length; i++) keepTraitInTables(selected[i].trait);
    layout = ensureSelectionLayout(query, binding);
  }
  if (layout.storage === 'mixed') {
    throw new Error(
      'Koota: eachRow() reads columns that share a row, so the selected traits must all have the same storage. Select the table traits or the sparse ones, or use each().'
    );
  }
  if (!layout.required) {
    throw new Error(
      'Koota: eachRow() reads a column at every row, so the query must require each selected trait. Select the required ones, or use each().'
    );
  }
  if (layout.global) {
    throw new Error(
      'Koota: eachRow() hands over columns, and a trait of the world has none. Read it from the world before the walk, or use each().'
    );
  }
  binding.usesRows = true;
  return layout;
}

/**
 * Walks a query row by row and hands the callback each selected trait's columns and the row,
 * which indexes them all. The selected traits have to share one kind of row: all in tables,
 * where the row is the entity's place in its archetype, or all stored by entity id, where it is
 * the id within its page. The query has to require each of them, so every row has a value in
 * every column. A query whose entities are rows of its archetypes is walked where they are, and
 * its marks are read as the walk goes. Traits stored by entity id are walked a page of ids at a
 * time once the query's entities have stayed the same for two walks. A query that keeps a list
 * has the rows of its table traits gathered entity by entity.
 *
 * Changes to what entities hold wait until the walk ends, so no row moves under it. Writes to a
 * column tell no one.
 */
export function walkQueryRows(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  callback: RowCallback
) {
  if (++query.walks === query.reviewWalks) requestWalkReview(ctx, query);
  const layout = requireRowLayout(query, binding);
  const instances = binding.instances;
  const columns = instances.length;
  if (columns !== 0 && layout.storage === 'sparse') {
    // The list of entities by page is made again whenever they change, so a query whose
    // entities have just changed is walked by its rows, which keeps nothing.
    const walks = (layout.idWalks ??= compileIdWalks(instances, query.rowFilter));
    if (layout.packed && !walksPages(query, layout)) {
      layoutQueryTables(query, layout, binding.walkDepth !== 0);
      if (layout.runs !== null)
        guardRowWalk(walks.byRow, ctx, binding, callback, layout.runs, undefined);
      return;
    }
    guardRowWalk(walks.byPage, ctx, binding, callback, sparseLayout(query), undefined);
    return;
  }
  const stores = layout.stores;
  if (!layout.packed) {
    const groups = groupQueryRows(query, layout, instances);
    const walk = (layout.groupWalk ??= compileGroupWalk(columns));
    guardRowWalk(walk, ctx, binding, callback, groups, stores);
    return;
  }
  const runs = tableRuns(query, binding, layout);
  if (runs === null) return;
  const walk = (layout.rowWalk ??= compileRowWalk(columns, query.rowFilter));
  guardRowWalk(walk, ctx, binding, callback, runs, stores);
}

/** Both column walks borrow the same pages and the row counts from the start of the walk. */
function tableRuns(query: QueryInstance, binding: ViewBinding, layout: SelectionLayout) {
  layoutQueryTables(query, layout, binding.walkDepth !== 0);
  const { runs, stores } = layout;
  if (runs === null) return null;
  for (let r = 0; r < runs.length; r += 3) {
    const id = runs[r];
    stores[id] ??= binding.instances.map((instance) => getArchetypeColumns(instance, id));
  }
  return runs;
}

export function walkQueryTables(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  callback: RowCallback
) {
  let layout = ensureSelectionLayout(query, binding);
  if (layout.tableWalk === null) {
    // Whole tables stay whole only while every trait the query names stays in them. One that has
    // left comes back here, and the query is laid out again around where its traits are now.
    const named = query.traitInstances;
    for (let i = 0; i < named.length; i++) keepTraitInTables(named[i].trait);
    layout = ensureSelectionLayout(query, binding);
  }
  if (!layout.required || layout.global) {
    throw new Error(
      'Koota: eachTable() requires a table column for every selected trait. Use select() to choose required traits.'
    );
  }
  // A dying entity's row stays in the table while removal hooks run, outside the query.
  const { leaving } = ctx.archetypes;
  if (
    query.nodes === null ||
    query.rowFilter !== null ||
    (binding.instances.length !== 0 && layout.storage !== 'table') ||
    (leaving !== undefined && query.nodes.includes(getArchetype(ctx.archetypes, leaving)))
  ) {
    throw createPartialTablesError(query);
  }
  const walk = (layout.tableWalk ??= compileTableWalk(binding));
  if (++query.walks === query.reviewWalks) requestWalkReview(ctx, query);
  const runs = tableRuns(query, binding, layout);
  if (runs === null) return;
  guardRowWalk(walk, ctx, binding, callback, runs, layout.stores);
}

/** Names a plain trait that is out of the tables, since only its storage can be set. */
function createPartialTablesError(query: QueryInstance) {
  const sparse = query.traitInstances.find((instance) => {
    const { kind, machine, storage } = instance.trait[$internal];
    return kind === 'trait' && machine === undefined && storage === 'sparse';
  });
  return new Error(
    sparse === undefined
      ? 'Koota: eachTable() requires whole tables. Use eachRow() when only some rows match.'
      : `Koota: eachTable() requires whole tables, and trait ${sparse.trait.id} is in sparse storage. Set its storage to 'table' before a world uses it, or use eachRow().`
  );
}

/**
 * Binds each table with its columns once. Leaving an unchanged count alone lets V8 specialize
 * the callback's loop bound. Nested walks need separate bindings if a spawn adds rows.
 *
 * The callback loops over a whole table while the walk runs once, so V8 is slow to give the walk
 * its best compiler. Maglev gets there first, and a small callback it inlined would run its loop
 * in Maglev code until then. Maglev inlines two calls deep, so the callback is called three
 * deep and is compiled on its own in the meantime.
 */
function compileTableWalk(binding: ViewBinding): TableWalk {
  const names = binding.instances.map((_, i) => `c${i}`);
  return new Function(
    'binding',
    `'use strict';
  // table walk ${walkSerial++}
  const stack = [];
  function bind(${['table', ...names].join(', ')}) {
    return function visit(callback, count, offset) {
      if (table.count !== count) table.count = count;
      if (table.offset !== offset) table.offset = offset;
      callback(${[...names, 'table'].join(', ')});
    };
  }
  function hand(visit, callback, count, offset) {
    visit(callback, count, offset);
  }
  function tables(ctx, callback, runs, stores) {
    const visits = stack[binding.walkDepth - 1] ??= [];
    let offset = 0;
    for (let r = 0; r < runs.length; r += 3) {
      const id = runs[r], end = runs[r + 2], count = end - offset;
      const visit = visits[id] ??= bind({ count, offset, entities: ctx.archetypes.byId[id].entities }, ...stores[id]);
      hand(visit, callback, count, offset);
      offset = end;
    }
  }
  tables.visits = stack;
  return tables;`
  )(binding) as TableWalk;
}

/**
 * Walks a sorted view of a query row by row in its order, with the same rules as a walk of the
 * query. Each entity's row is found as the walk reaches it, so entities next to each other in
 * the order and in storage cost the least. The view's list is guarded for the walk, so it keeps
 * its order while the callback runs.
 */
export function walkOrderedRows(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  source: EntitySource & WalkGuard,
  callback: RowCallback
) {
  const layout = requireRowLayout(query, binding);
  const { dense, length } = source;
  const instances = binding.instances;
  if (length === 0 || instances.length === 0) return;
  source.readers++;
  source.iterating++;
  try {
    if (layout.storage === 'sparse') {
      const walks = (layout.idWalks ??= compileIdWalks(instances, query.rowFilter));
      guardRowWalk(walks.byList, ctx, binding, callback, source, undefined);
      return;
    }
    const stores = layout.stores;
    const rows = ctx.archetypes.rows;
    for (let i = 0; i < length; i++) {
      const id = readArchetypeId(rows, getEntityId(dense[i] as Entity));
      stores[id] ??= instances.map((instance) => getArchetypeColumns(instance, id));
    }
    const walk = (layout.listWalk ??= compileListWalk(instances.length));
    guardRowWalk(walk, ctx, binding, callback, source, stores);
  } finally {
    source.iterating--;
    if (source.dense === dense) source.readers--;
  }
}

/**
 * The rows of a query's entities grouped by archetype, for a query that keeps a list. They are
 * kept until the query's entities change or a row moves.
 */
function groupQueryRows(query: QueryInstance, layout: SelectionLayout, instances: TraitInstance[]) {
  const graph = query.ctx.archetypes;
  const stamp = stampMembership(query);
  if (
    layout.rowGroups !== null &&
    layout.rowGroupsAt === stamp &&
    layout.rowGroupsRows === graph.revision
  ) {
    return layout.rowGroups;
  }
  const source = readQueryEntities(query);
  const groups = groupRows(graph, source.dense as Entity[], source.length);
  for (let g = 0; g < groups.length; g++) {
    const id = groups[g].archetype;
    layout.stores[id] ??= instances.map((instance) => getArchetypeColumns(instance, id));
  }
  layout.rowGroupsAt = stamp;
  layout.rowGroupsRows = graph.revision;
  return (layout.rowGroups = groups);
}

/**
 * Runs a walk inside a defer scope and closes the scope when the callback throws. The walk has
 * to stay a call from here: a loop that V8 inlines under a try keeps its checks and loads
 * inside the loop. V8 inlines a call only while it has seen a single target there, and the
 * calls below show it two before any walk runs.
 */
function guardRowWalk<R, S>(
  walk: (ctx: WorldContext, callback: RowCallback, rows: R, stores: S) => void,
  ctx: WorldContext,
  binding: ViewBinding,
  callback: RowCallback,
  rows: R,
  stores: S
) {
  beginDefer(ctx);
  binding.walkDepth++;
  try {
    walk(ctx, callback, rows, stores);
  } finally {
    endRowsWalk(ctx, binding);
  }
}

/** Marks the walked traits as possibly written, since a column write tells no one. */
function endRowsWalk(ctx: WorldContext, binding: ViewBinding) {
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
  binding.walkDepth--;
  endDefer(ctx);
}

{
  const ctx = { deferDepth: 0, unsettled: false } as WorldContext;
  const binding = { walkDepth: 0, written: [] } as unknown as ViewBinding;
  for (let i = 0; i < 32; i++) {
    const walk = i & 1 ? function first() {} : function second() {};
    guardRowWalk(walk as RowWalk, ctx, binding, undefined!, undefined!, undefined!);
  }
}
