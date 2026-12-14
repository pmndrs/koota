import { compileMarkedRows } from '../archetype/marks';
import { compileRowLookup, readArchetypeId } from '../archetype/row-pages';
import { getArchetype, getArchetypeColumns, groupRows } from '../archetype/rows';
import type { Archetype, MarkTest } from '../archetype/types';
import { ENTITY_ID_MASK, getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { createLocatedAccessors } from '../storage/accessors';
import { createColumn, createPage } from '../storage/stores';
import type { Column, Schema } from '../storage/types';
import { holdsTrait } from '../trait/membership';
import { requestStorage } from '../trait/promotion';
import { isMovable } from '../trait/trait';
import type { TraitInstance } from '../trait/types';
import { beginDefer, endDefer } from '../command/buffer';
import type { EntitySource, ViewBinding, WalkGuard } from '../view/types';
import type { WorldContext } from '../world/types';
import { reviewWalks } from './archetypes';
import { destroyTableEntities } from './bulk';
import { ensureSelectionLayout, sparseLayout, walksPages } from './layout';
import { gatherQuery, readQueryEntities, stampMembership } from './sources';
import { layoutQueryTables } from './table-layout';
import type {
  ColumnGlobals,
  ColumnWalk,
  GroupWalk,
  IdWalks,
  ListWalk,
  QueryInstance,
  RowCallback,
  RowWalk,
  SelectionLayout,
  Table,
  TableWalk,
} from './types';

let walkSerial = 0;
let gatheredRevision = 0;

/**
 * A walk with no world terms needs no buffer. If a required term is missing, undefined skips
 * the walk. Otherwise each nesting depth reuses its own records and their tuples.
 */
function readGlobals(ctx: WorldContext, binding: ViewBinding) {
  const { globals } = binding.layout!;
  if (globals === null) return null;
  if (ctx.worldEntity === null) return;
  const eid = getEntityId(ctx.worldEntity);
  const values = (globals.buffers[binding.walkDepth] ??= []);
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

/** Keep world values in locals outside the row loop. */
function compileColumns(binding: ViewBinding) {
  const names = binding.instances.map((_, i) => `c${i}`);
  const { globals } = binding.layout!;
  if (globals === null) return { names, args: names, load: '' };
  const values = globals.terms.map((_, i) => `g${i}`);
  const load = values
    .map((name, i) => (globals.terms[i].at < 0 ? '' : `var ${name} = globals[${i}];`))
    .join(' ');
  return { names, args: columnArguments(names, globals, values), load };
}

/**
 * Compiles the walk that hands a callback the columns of a row and the row. The loop over the
 * runs of a query's archetypes is the one each uses, and with a test of marks so are the loops
 * over the marked rows, so nothing is gathered first. The serial line keeps every source
 * distinct, since V8 hands identical sources one shared function and its record of the callback.
 *
 * The first row of a run is called before the loop. A callback that reads a const, a let or an
 * import from outside carries a check for an unset variable, and with it in the loop V8 repeats
 * every check and load of the run on each row. A call ahead of the loop lets V8 drop them.
 */
function compileRowWalk(binding: ViewBinding, test: MarkTest | null): RowWalk {
  const { names, args, load } = compileColumns(binding);
  const call = `callback(${[...args, 'row'].join(', ')});`;
  const marks = test === null ? null : compileMarkedRows(test);
  return new Function(`'use strict';
  // row walk ${walkSerial++}
  return function rows(ctx, callback, runs, stores, globals) {
    ${load}
    var first = 0;
    for (var r = 0; r < runs.length; r += 3) {
      var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
      var delta = first - start, limit = end - delta;
      var columns = stores[pg];
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
      ${
        marks === null
          ? `if (start < limit) {
        var row = start;
        ${call}
        for (row = (start + 1) | 0; row < limit; row = (row + 1) | 0) { ${call} }
      }`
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
function compileIdWalks(binding: ViewBinding, test: MarkTest | null): IdWalks {
  const { names, args, load } = compileColumns(binding);
  const { instances } = binding;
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
        callback(${[...args, 'eid & 1023'].join(', ')});`;
  return new Function(
    ...instances.map((_, i) => `s${i}`),
    `'use strict';
  // id walks ${walkSerial++}
  ${kept.join(' ')}
  function fill(owned) {
    for (var n = 0; n < owned.length; n++) { var page = owned[n]; ${fill.join(' ')} }
  }
  return {
    byPage: function rowsByPage(ctx, callback, sparse, stores, globals) {
      ${load}
      var offsets = sparse.offsets, starts = sparse.pageStarts, counts = sparse.pageCounts;
      var ids = sparse.pageIds, firsts = sparse.pageFirsts, ${names.join(', ')};
      for (var p = 0, total = sparse.pageCount; p < total; p++) {
        var page = ids[p], first = firsts[p];
        ${take.join(' ')} ${make.join(' ')}
        if (first >= 0) {
          for (var row = first, limit = first + counts[p]; row < limit; row = (row + 1) | 0) {
            callback(${[...args, 'row'].join(', ')});
          }
        } else {
          for (var i = starts[p], end = i + counts[p]; i < end; i = (i + 1) | 0) {
            callback(${[...args, 'offsets[i]'].join(', ')});
          }
        }
      }
    },
    byRow: function rowsByRow(ctx, callback, runs, stores, globals) {
      ${load}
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
    byList: function rowsInOrder(ctx, callback, list, stores, globals) {
      ${load}
      var dense = list.dense, previous = -1, ${names.join(', ')};
      for (var i = 0, length = list.length; i < length; i = (i + 1) | 0) {
        var eid = dense[i] & ${ENTITY_ID_MASK}, page = eid >>> 10;
        if (page !== previous) { previous = page; ${take.join(' ')} ${make.join(' ')} }
        callback(${[...args, 'eid & 1023'].join(', ')});
      }
    },
  };`
  )(...instances.map((instance) => instance.store)) as IdWalks;
}

/** The same callback over rows gathered entity by entity and grouped by their archetype. */
function compileGroupWalk(binding: ViewBinding): GroupWalk {
  const { names, args, load } = compileColumns(binding);
  return new Function(`'use strict';
  // group walk ${walkSerial++}
  return function rowsOfGroups(ctx, callback, groups, stores, globals) {
    ${load}
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g], rows = group.rows, columns = stores[group.archetype];
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
      for (var i = 0; i < rows.length; i = (i + 1) | 0) {
        callback(${[...args, 'rows[i]'].join(', ')});
      }
    }
  }`)() as GroupWalk;
}

/**
 * The same callback over the entities of a list in its order. Each entity's row is found in the
 * row pages, and the columns change only when the archetype does.
 */
function compileListWalk(binding: ViewBinding): ListWalk {
  const { names, args, load } = compileColumns(binding);
  return new Function(`'use strict';
  // list walk ${walkSerial++}
  return function rowsInOrder(ctx, callback, list, stores, globals) {
    ${load}
    var dense = list.dense, rows = ctx.archetypes.rows, ${[...names, 'previous = -1'].join(', ')};
    for (var i = 0, length = list.length; i < length; i = (i + 1) | 0) {
      var index = dense[i] & ${ENTITY_ID_MASK};
      ${compileRowLookup('rows')}
      if (p !== previous) {
        previous = p;
        var columns = stores[p];
        ${names.map((name, i) => `${name} = columns[${i}];`).join(' ')}
      }
      callback(${[...args, 'o'].join(', ')});
    }
  }`)() as ListWalk;
}

/**
 * The layout of a selection for a walk of columns, which even an empty walk asks for. Columns
 * share a row in one storage only. A trait declared sparse shares one only with others kept by
 * entity id for good, whatever storage the rest have now, so the answer never turns on a storage
 * the trait domain chose. Any other selection spread over both storages asks for its traits
 * back in the tables, which happens at once in a world at rest. A layout that comes back mixed
 * is walked gathered, until the traits have moved.
 */
function requireRowLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  let layout = ensureSelectionLayout(query, binding);
  if (!layout.required) {
    throw new Error(
      'Koota: eachRow() reads a column at every row, so the query must require each selected trait. Select the required ones, or use each().'
    );
  }
  if (layout.globals?.writable) throw writableGlobalError();
  if (layout.apart) {
    throw new Error(
      'Koota: eachRow() reads columns that share a row, so the selected traits must all have the same storage. Select the table traits or the sparse ones, or use each().'
    );
  }
  // The selection says what it needs before the first trait is reviewed.
  binding.usesRows = true;
  if (layout.storage === 'mixed') {
    const selected = binding.instances;
    for (let i = 0; i < selected.length; i++) {
      if (!selected[i].splits) requestStorage(query.ctx, selected[i].trait);
    }
    layout = ensureSelectionLayout(query, binding);
  }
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
  if (++query.walks === query.reviewWalks) reviewWalks(ctx, query);
  const layout = requireRowLayout(query, binding);
  const instances = binding.instances;
  const columns = instances.length;
  if (layout.storage === 'mixed') {
    const source = readQueryEntities(query);
    walkGathered(ctx, binding, layout, source.dense as Entity[], source.length, callback, false);
    return;
  }
  if (columns !== 0 && layout.storage === 'sparse') {
    // The list of entities by page is made again whenever they change, so a query whose
    // entities have just changed is walked by its rows, which keeps nothing.
    const walks = (layout.idWalks ??= compileIdWalks(binding, query.rowFilter));
    if (layout.packed && !walksPages(query, layout)) {
      layoutQueryTables(query, layout);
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
    const walk = (layout.groupWalk ??= compileGroupWalk(binding));
    guardRowWalk(walk, ctx, binding, callback, groups, stores);
    return;
  }
  const runs = tableRuns(query, binding, layout);
  if (runs === null) return;
  const walk = (layout.rowWalk ??= compileRowWalk(binding, query.rowFilter));
  guardRowWalk(walk, ctx, binding, callback, runs, stores);
}

/** Both column walks borrow the same pages and the row counts from the start of the walk. */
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

/**
 * Walks a query table by table and hands the callback each selected trait's columns and the
 * table. Every row of a table has to match, so every trait the query names has to be in the
 * tables. One that the trait domain moved out is asked back, which happens at once in a world
 * at rest, and the query keeps its traits in the tables for as long as it lives. Until they are
 * there, and while a dying entity's row waits in one of the tables, the entities are walked
 * gathered as one table.
 */
export function walkQueryTables(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  callback: RowCallback
) {
  if (++query.walks === query.reviewWalks) reviewWalks(ctx, query);
  let layout = ensureSelectionLayout(query, binding);
  if (layout.globals?.writable) throw writableGlobalError();
  if (!layout.required) {
    throw new Error(
      'Koota: eachTable() requires a table column for every selected trait. Use select() to choose required traits.'
    );
  }
  if (query.nodes === null) throw createPartialTablesError(query);
  const columns = binding.instances.length;
  if (query.rowFilter !== null || (columns !== 0 && layout.storage !== 'table')) {
    const named = query.traitInstances;
    // A storage that was declared, or that a machine keeps, is not moved.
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
  }
  // A dying entity's row stays in the table while removal hooks run, outside the query.
  const { leaving } = ctx.archetypes;
  if (
    query.rowFilter !== null ||
    (columns !== 0 && layout.storage !== 'table') ||
    (leaving !== undefined && query.nodes.includes(getArchetype(ctx.archetypes, leaving)))
  ) {
    const entities = gatherQuery(query);
    walkGathered(ctx, binding, layout, entities, entities.length, callback, true);
    return;
  }
  let walk = layout.tableWalk;
  if (walk === null) {
    walk = layout.tableWalk = compileTableWalk(binding);
    query.usesTables = true;
  }
  const runs = tableRuns(query, binding, layout);
  if (runs === null) return;
  guardRowWalk(walk, ctx, binding, callback, runs, layout.stores);
}

function writableGlobalError() {
  return new Error(
    'Koota: eachRow() and eachTable() can only read a trait of the world. Use R(Global(T)) to read it, or each() to write it.'
  );
}

/** Names a trait whose storage was declared sparse, which nothing but its declaration changes. */
function createPartialTablesError(query: QueryInstance) {
  const sparse = query.traitInstances.find((instance) => {
    const { kind, machine, storage } = instance.trait[$internal];
    return kind === 'trait' && machine === undefined && storage === 'sparse';
  });
  return new Error(
    sparse === undefined
      ? 'Koota: eachTable() requires whole tables. Use eachRow() when only some rows match.'
      : `Koota: eachTable() requires whole tables, and trait ${sparse.trait.id} is declared with sparse storage. Leave its storage undeclared or declare it 'table', or use eachRow().`
  );
}

/**
 * Walks columns wherever the selected traits are stored. It serves a selection whose traits do
 * not share rows and a query whose rows are not whole tables, until the trait domain has given
 * the traits the storage that was asked for. The entities are given as a list. Each selected
 * trait's values are copied into columns made for the walk, the callback runs over those as one
 * table or row by row, and every row it changed is written back when it ends. A record kept
 * whole is handed over as it is, so a write into it lands at once.
 */
function walkGathered(
  ctx: WorldContext,
  binding: ViewBinding,
  layout: SelectionLayout,
  entities: readonly Entity[],
  length: number,
  callback: RowCallback,
  whole: boolean
) {
  if (length === 0) return;
  const { instances, written } = binding;
  const values = readGlobals(ctx, binding);
  if (values === undefined) return;
  const columns: unknown[] = [];
  const gathered: unknown[] = [];
  const stores: (Record<string, Column[]> | undefined)[] = [];
  const scratch = (layout.scratch ??= []);
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    const { get, createStore } = instance.trait[$internal];
    const from = instance.store;
    if (Array.isArray(from)) {
      const column = new Array<unknown>(length);
      for (let row = 0; row < length; row++) column[row] = get(ctx, getEntityId(entities[row]), from);
      columns.push(column);
      gathered.push(column.slice());
      stores.push(undefined);
      continue;
    }
    const schema = instance.schema as Record<string, unknown>;
    const store = createStore() as Record<string, Column[]>;
    for (const key in store) store[key][0] = createColumn(schema[key], length);
    const { set } = (scratch[i] ??= createLocatedAccessors(
      schema as Schema,
      'var p = 0, o = index;'
    ));
    for (let row = 0; row < length; row++) {
      set(ctx, row, store, get(ctx, getEntityId(entities[row]), from));
    }
    const was: Record<string, Column> = {};
    for (const key in store) was[key] = store[key][0].slice();
    columns.push(createPage(store, 0));
    gathered.push(was);
    stores.push(store);
  }
  const args = values === null ? columns : columnArguments(columns, layout.globals!, values);
  beginDefer(ctx);
  binding.walkDepth++;
  try {
    if (whole) {
      callback(...args, createTable(ctx, entities, 0));
    } else {
      const at = args.push(0) - 1;
      for (let row = 0; row < length; row++) {
        args[at] = row;
        callback(...args);
      }
    }
  } finally {
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (!written.includes(instance)) continue;
      const set = instance.trait[$internal].set;
      const store = stores[i];
      if (store === undefined) {
        const column = columns[i] as unknown[];
        const was = gathered[i] as unknown[];
        for (let row = 0; row < length; row++) {
          if (column[row] === was[row]) continue;
          set(ctx, getEntityId(entities[row]), instance.store, column[row]);
        }
        continue;
      }
      const was = gathered[i] as Record<string, Column>;
      const read = scratch[i]!.get;
      for (let row = 0; row < length; row++) {
        let changed = false;
        for (const key in store) {
          const column = store[key][0];
          const stride = column.length / length;
          for (let c = row * stride, end = c + stride; c < end; c++) {
            if (column[c] !== was[key][c]) changed = true;
          }
        }
        if (changed) set(ctx, getEntityId(entities[row]), instance.store, read(ctx, row, store));
      }
    }
    endRowsWalk(ctx, binding);
  }
}

function createTable(
  ctx: WorldContext,
  entities: readonly Entity[],
  offset: number,
  node?: Archetype
): Table {
  return {
    id: node?.id ?? 0,
    revision: node?.version ?? ++gatheredRevision,
    count: entities.length,
    offset,
    entities,
    destroy(count) {
      destroyTableEntities(ctx, node, entities, count);
    },
    destroyAll() {
      destroyTableEntities(ctx, node, entities, entities.length);
    },
  };
}

/**
 * Binds each table with its columns once. Leaving an unchanged count alone lets V8 specialize
 * the callback's loop bound. Nested walks share the same rows and bindings.
 *
 * The callback loops over a whole table while the walk runs once, so V8 is slow to give the walk
 * its best compiler. Maglev gets there first, and a small callback it inlined would run its loop
 * in Maglev code until then. Maglev inlines two calls deep, so the callback is called three
 * deep and is compiled on its own in the meantime.
 */
function compileTableWalk(binding: ViewBinding): TableWalk {
  const { names, args, load } = compileColumns(binding);
  return new Function(
    'createTable',
    `'use strict';
  // table walk ${walkSerial++}
  const visits = [];
  function bind(${['ctx', 'node', 'offset', ...names].join(', ')}) {
    const table = createTable(ctx, node.entities, offset, node);
    return function visit(callback, count, offset, globals) {
      ${load}
      if (table.revision !== node.version) table.revision = node.version;
      if (table.count !== count) table.count = count;
      if (table.offset !== offset) table.offset = offset;
      callback(${[...args, 'table'].join(', ')});
    };
  }
  function hand(visit, callback, count, offset, globals) {
    visit(callback, count, offset, globals);
  }
  function tables(ctx, callback, runs, stores, globals) {
    let offset = 0;
    for (let r = 0; r < runs.length; r += 3) {
      const id = runs[r], end = runs[r + 2], count = end - offset;
      const visit = visits[id] ??= bind(ctx, ctx.archetypes.byId[id], offset, ...stores[id]);
      hand(visit, callback, count, offset, globals);
      offset = end;
    }
  }
  tables.visits = visits;
  return tables;`
  )(createTable) as TableWalk;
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
  if (length === 0 || (instances.length === 0 && layout.globals === null)) return;
  source.readers++;
  source.iterating++;
  try {
    if (layout.storage === 'mixed') {
      walkGathered(ctx, binding, layout, dense as Entity[], length, callback, false);
      return;
    }
    if (instances.length !== 0 && layout.storage === 'sparse') {
      const walks = (layout.idWalks ??= compileIdWalks(binding, query.rowFilter));
      guardRowWalk(walks.byList, ctx, binding, callback, source, undefined);
      return;
    }
    const stores = layout.stores;
    const rows = ctx.archetypes.rows;
    for (let i = 0; i < length; i++) {
      const id = readArchetypeId(rows, getEntityId(dense[i] as Entity));
      stores[id] ??= instances.map((instance) => getArchetypeColumns(instance, id));
    }
    const walk = (layout.listWalk ??= compileListWalk(binding));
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
  walk: ColumnWalk<R, S>,
  ctx: WorldContext,
  binding: ViewBinding,
  callback: RowCallback,
  rows: R,
  stores: S
) {
  const values = readGlobals(ctx, binding);
  if (values === undefined) return;
  beginDefer(ctx);
  binding.walkDepth++;
  try {
    walk(ctx, callback, rows, stores, values);
  } finally {
    endRowsWalk(ctx, binding);
  }
}

/** Marks the walked traits as possibly written, since a column write tells no one. */
function endRowsWalk(ctx: WorldContext, binding: ViewBinding) {
  binding.walkDepth--;
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
  endDefer(ctx);
}

{
  const ctx = { deferDepth: 0, unsettled: false } as WorldContext;
  const binding = { written: [], walkDepth: 0, layout: { globals: null } } as unknown as ViewBinding;
  for (let i = 0; i < 32; i++) {
    const walk = i & 1 ? function first() {} : function second() {};
    guardRowWalk(walk as RowWalk, ctx, binding, undefined!, undefined!, undefined!);
  }
}
