import { compileMarkedRows } from '../archetype/marks';
import { getArchetypeColumns } from '../archetype/rows';
import type { MarkTest } from '../archetype/types';
import { beginDefer, endDefer } from '../command/buffer';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { getColumnPage } from '../storage/stores';
import { consecutiveStart, ensureSelectionLayout, sparseLayout } from './layout';
import { getQueryRuns } from './run-layout';
import { layoutQueryTables } from './table-layout';
import type { IdWalk, QueryInstance, QueryRun, RowCallback, RowWalk, RunWalk } from './types';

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
 * The walk for traits stored by entity id. A page of ids holds its columns and the row is the
 * id's place in the page. A page whose ids follow one another is walked as a count from its
 * first row and any other reads its rows from the list the layout keeps.
 */
function compileIdWalk(columns: number): IdWalk {
  const names = Array.from({ length: columns }, (_, i) => `c${i}`);
  return new Function(`'use strict';
  // id walk ${walkSerial++}
  return function rowsById(ctx, callback, sparse, layout) {
    var offsets = sparse.offsets, starts = sparse.pageStarts, counts = sparse.pageCounts;
    var stores = layout.idStores, firsts = layout.idFirsts;
    for (var p = 0, pages = sparse.pageCount; p < pages; p++) {
      var columns = stores[p], first = firsts[p];
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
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
  }`)() as IdWalk;
}

/** The same callback over runs that were gathered, for a query that is not walked as rows. */
function compileRunWalk(columns: number): RunWalk {
  const names = Array.from({ length: columns }, (_, i) => `c${i}`);
  return new Function(`'use strict';
  // run walk ${walkSerial++}
  return function rowsOfRuns(callback, runs) {
    for (var r = 0; r < runs.length; r++) {
      var run = runs[r], columns = run.columns;
      ${names.map((name, i) => `var ${name} = columns[${i}];`).join(' ')}
      for (var row = run.start, end = run.end; row < end; row = (row + 1) | 0) {
        callback(${[...names, 'row'].join(', ')});
      }
    }
  }`)() as RunWalk;
}

/**
 * Walks a query row by row and hands the callback each selected trait's columns and the row,
 * which indexes them all. The selected traits have to share one kind of row, as for runs. A
 * query whose entities are rows of its archetypes is walked where they are, and its marks are
 * read as the walk goes. Any other is walked through its runs.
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
  const layout = ensureSelectionLayout(query, binding);
  if (layout.storage === 'mixed') {
    throw new Error(
      'Koota: eachRow() reads columns that share a row, so the selected traits must all have the same storage. Select the table traits or the sparse ones, or use each().'
    );
  }
  const instances = binding.instances;
  const columns = instances.length;
  if (columns !== 0 && layout.storage === 'sparse') {
    const sparse = sparseLayout(query);
    if (layout.idStoresOf !== sparse) {
      layout.idStoresOf = sparse;
      layout.idStores = Array.from(sparse.pageIds, (id) =>
        instances.map((instance) => getColumnPage(instance, id))
      );
      const firsts = (layout.idFirsts = new Int32Array(sparse.pageCount));
      for (let p = 0; p < sparse.pageCount; p++) {
        const from = sparse.pageStarts[p];
        const rows = sparse.offsets.subarray(from, from + sparse.pageCounts[p]);
        firsts[p] = consecutiveStart(rows) ?? -1;
      }
    }
    const walk = (layout.idWalk ??= compileIdWalk(columns));
    guardRowWalk(walk, ctx, binding, callback, sparse, layout);
    return;
  }
  if (query.nodes === null || !layout.packed || (columns !== 0 && layout.storage !== 'table')) {
    const gathered = getQueryRuns(query, binding);
    guardRunWalk((layout.runWalk ??= compileRunWalk(columns)), ctx, binding, callback, gathered);
    return;
  }
  layoutQueryTables(query, layout, binding.walkDepth !== 0);
  const runs = layout.runs;
  if (runs === null) return;
  const stores = layout.stores;
  for (let r = 0; r < runs.length; r += 3) {
    const id = runs[r];
    stores[id] ??= instances.map((instance) => getArchetypeColumns(instance, id));
  }
  const walk = (layout.rowWalk ??= compileRowWalk(columns, query.rowFilter));
  guardRowWalk(walk, ctx, binding, callback, runs, stores);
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

function guardRunWalk(
  walk: RunWalk,
  ctx: WorldContext,
  binding: ViewBinding,
  callback: RowCallback,
  runs: QueryRun<any>[]
) {
  beginDefer(ctx);
  binding.walkDepth++;
  try {
    walk(callback, runs);
  } finally {
    endRowsWalk(ctx, binding);
  }
}

/** Marks the walked traits as possibly written, since a column write tells no one. */
function endRowsWalk(ctx: WorldContext, binding: ViewBinding) {
  const instances = binding.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  binding.walkDepth--;
  endDefer(ctx);
}

{
  const ctx = { deferDepth: 0, unsettled: false } as WorldContext;
  const binding = { walkDepth: 0, instances: [] } as unknown as ViewBinding;
  for (let i = 0; i < 32; i++) {
    const walk = i & 1 ? function first() {} : function second() {};
    guardRowWalk(walk as RowWalk, ctx, binding, undefined!, undefined!, undefined!);
    guardRunWalk(walk as RunWalk, ctx, binding, undefined!, undefined!);
  }
}
