import { beginDefer, endDefer } from '../command/buffer';
import { compilePageLoop } from '../storage/cursors';
import type { Store } from '../storage/types';
import { getTraitInstance } from '../trait/registry';
import type { EntitySource, ViewBinding, WalkGuard } from '../view/types';
import type { WorldContext } from '../world/types';
import { ensureQueryLayout } from './layout';
import type { QueryInstance, RowCallback, RowWalks } from './types';

let walkSerial = 0;

/**
 * Compiles the two walks that hand a callback the columns of a row and the row. Traits are
 * stored by entity id, so a page of ids holds the columns and the row is the id's place in the
 * page.
 *
 * The walk by page goes through the query's entities listed by page. A page whose ids follow one
 * another is walked as a count from its first row and any other reads its rows from the list.
 * The walk by list goes through the query's own entities in the order it holds them and keeps
 * nothing, for a query whose entities have just changed. It runs each stretch of entities on one
 * page in an inner loop, as each does.
 *
 * A schema trait's columns of a page are an object, made once and kept by page. It is made by a
 * constructor of its own. An object literal would share its shape with any literal of the same
 * field names in user code, and a number field of theirs would then be stored as an object. Any
 * other trait keeps its records by page already. The walk by page makes the object when it comes to a page.
 * The walk by list changes page between stretches, where a branch that makes one slows a
 * scattered list, so the objects of the world's own pages with columns are made before it starts.
 *
 * The serial line keeps every source distinct, since V8 hands identical sources one shared
 * function and its record of the callback.
 */
function compileRowWalks(stores: Store<any>[]): RowWalks {
  const names = stores.map((_, i) => `c${i}`);
  const take: string[] = [];
  const make: string[] = [];
  const fill: string[] = [];
  const kept: string[] = [];
  stores.forEach((store, i) => {
    if (Array.isArray(store)) {
      take.push(`c${i} = s${i}[pg];`);
      return;
    }
    const keys = Object.keys(store).map((key) => JSON.stringify(key));
    const columns = `new K${i}(${keys.map((key) => `s${i}[${key}][pg]`).join(', ')})`;
    kept.push(
      `function K${i}(${keys.map((_, k) => `k${k}`).join(', ')}) { ${keys.map((key, k) => `this[${key}] = k${k};`).join(' ')} }`
    );
    kept.push(`var p${i} = [];`);
    take.push(`c${i} = p${i}[pg];`);
    make.push(`if (c${i} === undefined) c${i} = p${i}[pg] = ${columns};`);
    fill.push(
      `if (p${i}[pg] === undefined && s${i}[${keys[0]}][pg] !== undefined) p${i}[pg] = ${columns};`
    );
  });
  const declared = names.length === 0 ? '' : `var ${names.join(', ')};`;
  return new Function(
    ...stores.map((_, i) => `s${i}`),
    `'use strict';
  // row walks ${walkSerial++}
  ${kept.join(' ')}
  return {
    byPage: function rowsByPage(callback, layout) {
      var offsets = layout.offsets, starts = layout.pageStarts, counts = layout.pageCounts;
      var ids = layout.pageIds, firsts = layout.pageFirsts;
      ${declared}
      for (var p = 0, total = layout.pageCount; p < total; p++) {
        var pg = ids[p], first = firsts[p];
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
    byList: function rowsByList(callback, entities, length, owned) {
      for (var n = 0; n < owned.length; n++) { var pg = owned[n]; ${fill.join(' ')} }
      ${declared}
      ${compilePageLoop(take.join(' '), `callback(${[...names, 'off'].join(', ')});`)}
    },
  };`
  )(...stores) as RowWalks;
}

/** Why a selection cannot be walked row by row, or nothing when it can. */
function refuseRows(ctx: WorldContext, query: QueryInstance, binding: ViewBinding): string {
  const { traits, projection } = binding;
  for (let i = 0; i < projection.length; i++) {
    const part = projection[i];
    if (typeof part !== 'function' && (part.mode === 'global' || part.mode === 'globalRead')) {
      return 'Koota: eachRow() hands over columns, and a trait of the world has none. Read it from the world before the walk, or use each().';
    }
  }
  // Every entity the query takes holds each trait it requires, so every row has a value.
  const masks = query.masks;
  for (let t = 0; t < traits.length; t++) {
    const instance = getTraitInstance(ctx.traitInstances, traits[t])!;
    let required = false;
    for (let m = 0; m < masks.length; m += 4) {
      if (masks[m] === instance.generationId) required = (masks[m + 1] & instance.bitflag) !== 0;
    }
    if (!required) {
      return 'Koota: eachRow() reads a column at every row, so the query must require each selected trait. Select the required ones, or use each().';
    }
  }
  return '';
}

/**
 * Walks a query row by row and hands the callback each selected trait's columns and the row,
 * which indexes them all. The query has to require each selected trait, so every row has a value
 * in every column. The entities are walked a page of ids at a time once they have stayed the
 * same for two walks. That needs them listed by page, which is made again whenever they change,
 * so a walk that finds them changed goes through the query's own list instead.
 *
 * Changes to what entities hold wait until the walk ends, so no row loses its data under it.
 * Writes to a column tell no one.
 */
export function walkQueryRows(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  source: EntitySource,
  callback: RowCallback
) {
  const refusal = (binding.rowRefusal ??= refuseRows(ctx, query, binding));
  if (refusal !== '') throw new Error(refusal);
  const { dense, length } = source;
  if (length === 0) return;
  const walks = (binding.rowWalks ??= compileRowWalks(binding.stores));
  const steady = binding.rowsWalkedAt === query.version;
  binding.rowsWalkedAt = query.version;
  if (steady) {
    guardRowWalk(
      walks.byPage,
      ctx,
      query,
      binding,
      source,
      callback,
      ensureQueryLayout(query, source),
      0,
      undefined
    );
  } else {
    guardRowWalk(
      walks.byList,
      ctx,
      query,
      binding,
      source,
      callback,
      dense,
      length,
      ctx.entityIndex.ownedPages
    );
  }
}

/**
 * Walks an ordered view row by row in its order, for a view the query sorts. The walk goes
 * through the view's list, running each stretch of entities on one page in an inner loop, so
 * entities next to each other in the order and in storage cost the least. The view guards its own
 * list, which keeps its order while the walk runs. The query still decides what may be selected.
 */
export function walkOrderedRows(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  source: EntitySource & WalkGuard,
  callback: RowCallback
) {
  const refusal = (binding.rowRefusal ??= refuseRows(ctx, query, binding));
  if (refusal !== '') throw new Error(refusal);
  const { dense, length } = source;
  if (length === 0) return;
  const walks = (binding.rowWalks ??= compileRowWalks(binding.stores));
  guardRowWalk(
    walks.byList,
    ctx,
    source,
    binding,
    source,
    callback,
    dense,
    length,
    ctx.entityIndex.ownedPages
  );
}

/**
 * Runs a walk inside a defer scope and closes the scope when the callback throws. A nested run
 * of a tracking query keeps this batch while the walk counts as iterating, and a removal leaves
 * the walked array alone while it counts as a reader. The guard is the query for a query walk
 * and the ordered list for a walk in order.
 *
 * The walk has to stay a call from here: a loop that V8 inlines under a try keeps its checks and
 * loads inside the loop. V8 inlines a call only while it has seen a single target there, and the
 * calls below show it two before any walk runs.
 */
function guardRowWalk<A, B, C>(
  walk: (callback: RowCallback, a: A, b: B, c: C) => void,
  ctx: WorldContext,
  guard: WalkGuard,
  binding: ViewBinding,
  source: EntitySource,
  callback: RowCallback,
  a: A,
  b: B,
  c: C
) {
  const entities = source.dense;
  guard.readers++;
  guard.iterating++;
  beginDefer(ctx);
  try {
    walk(callback, a, b, c);
  } finally {
    endRowWalk(ctx, guard, binding, source, entities);
  }
}

/** Marks the walked traits as possibly written, since a column write tells no one. */
function endRowWalk(
  ctx: WorldContext,
  guard: WalkGuard,
  binding: ViewBinding,
  source: EntitySource,
  entities: readonly number[]
) {
  guard.iterating--;
  if (source.dense === entities) guard.readers--;
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
  endDefer(ctx);
}

{
  const ctx = { deferDepth: 0 } as WorldContext;
  const guard: WalkGuard = { readers: 0, iterating: 0 };
  const binding = { written: [] } as unknown as ViewBinding;
  const source: EntitySource = { dense: [], length: 0 };
  for (let i = 0; i < 32; i++) {
    const walk = i & 1 ? function first() {} : function second() {};
    guardRowWalk(walk, ctx, guard, binding, source, undefined!, undefined, undefined, undefined);
  }
}
