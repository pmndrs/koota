import type { SparseSet } from '@koota/collections';
import { compileMarkedRows } from '../archetype/marks';
import type { MarkTest } from '../archetype/types';
import { endDefer } from '../command/buffer';
import { ENTITY_ID_MASK, getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emit, hasSubscribers } from '../hook/hook';
import { $internal } from '../internal';
import { sameParams } from '../query/query';
import { batchQueryUpdates, queueQueryRecheck, recheckQuery } from '../query/updates';
import { hasChangedQuery } from '../query/tracking';
import { readAoS } from '../storage/accessors';
import { compileSparseLoop, compileSparseRecord } from '../storage/cursors';
import {
  compileTableCursor,
  compileTableLoop,
  compileTableRunLoop,
} from '../storage/table-iteration';
import type { CursorKind, CursorSource, TableCursor } from '../storage/types';
import { hasSubscribers, notifyWalkChanges } from '../trait/hooks';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { storageEpoch } from '../trait/trait';
import { refreshViewBinding } from './binding';
import type {
  DenseWalk,
  Callback,
  EntitySource,
  IterationBufferPool,
  IterationBuffers,
  IteratorCache,
  ViewBinding,
  ViewIterators,
} from './types';

// Weak projection keys share iterators without retaining unused traits or world relation storage.
const iteratorCache: IteratorCache = { keys: new WeakMap(), iterators: undefined };

let iteratorSerial = 0;

export function ensureViewIterators(
  traits: Trait[],
  projection: ViewBinding['projection']
): ViewIterators {
  let cache = iteratorCache;
  for (let i = 0; i < projection.length; i++) {
    // A trait is keyed by its storage, so a set compiled for storage it has left is never found.
    const part = projection[i];
    const key = typeof part === 'function' ? part[$internal].storageKey : part;
    let next = cache.keys.get(key);
    if (next === undefined) {
      next = { keys: new WeakMap(), iterators: undefined };
      cache.keys.set(key, next);
    }
    cache = next;
  }
  return (cache.iterators ??= compileViewIterators(traits, projection));
}

/**
 * Compiles a fresh iterator set. The serial line keeps every source distinct, since V8 hands
 * identical sources one shared function and feedback vector.
 * Each projected SoA trait contributes its cursor operations. AoS traits bind pages of records,
 * and custom accessors have their own call sites. The loop is chosen once for the projection.
 */
function compileViewIterators(
  traits: Trait[],
  projection: ViewBinding['projection'],
  chained = false,
  filter: MarkTest | null = null
): ViewIterators {
  const accessors: unknown[] = [];
  const bind: string[] = [];
  const hoist: string[] = [];
  const plainCursors: string[] = [];
  const tracked: string[] = [];
  const read: string[] = [];
  const rebind: string[] = [];
  const rebindPooled: string[] = [];
  const pools: number[] = [];
  const seek: CursorSource['seek'][] = [];
  const write: string[] = [];
  const detect: string[] = [];
  const snapshot: string[] = [];
  const args: string[] = [];
  const table: TableCursor[] = [];

  for (let j = 0; j < traits.length; j++) {
    const traitCtx = traits[j][$internal];
    // The trait's place among the written traits, or -1 for a read trait.
    const w = reads[j] ? -1 : writes++;
    const record = `{ changedEntities[changed] = entity; changedSlots[changed++] = ${w}; }`;
    hoist.push(`var s${j} = stores[${j}];`);
    if (w !== -1) tracked.push(`var observed${j} = buffers.tracked[${w}];`);

    // Storage writes the source that finds a record. The walk only names its locals.
    const c = `c${j}`;
    const packed =
      traitCtx.storage === 'table'
        ? compileTableCursor(j, `s${j}`, c, `r${j}`, traits[j])
        : undefined;
    const cursor = traitCtx.cursor;
    if (cursor !== undefined) {
      const source = packed ? packed.source! : cursor.compile(c, `s${j}`);
      if (packed) table.push(packed.column);
      else {
        rebind.push(source.bind);
        const pooled = cursor.compilePool(c, `s${j}`, `k${j}`);
        if (pooled !== undefined) pools.push(j);
        rebindPooled.push(pooled ?? source.bind);
      }
      args.push(c);
      const pair = `cursors[${j}]`;
      plainCursors.push(`var ${c} = ${pair}.plain; ${source.init}`);
      tracked.push(`var ${c} = observed${j} ? ${pair}.write : ${pair}.plain; ${source.init}`);
      seek.push(source.seek);
      // Scalar fields are written in place. Only tuple copies are stored after the callback.
      if (source.flush.plain) write.push(source.flush.plain);
      detect.push(`${source.flush.write} if (${source.changed} && observed${j}) ${record}`);
      continue;
    }

    // The callback holds the stored value itself and cannot replace it, so there is nothing to
    // write back. A value mutated in place is the same reference, so its snapshot is compared.
    if (packed) {
      table.push(packed.column);
      read.push(packed.read);
    } else if (traitCtx.get === readAoS) {
      const record = compileSparseRecord(j, `s${j}`, `r${j}`);
      rebind.push(record.bind);
      rebindPooled.push(record.bind);
      read.push(record.read);
    } else {
      bind.push(`const g${j} = a[${accessors.length}];`);
      accessors.push(traitCtx.get);
      read.push(`var r${j} = g${j}(ctx, eid, s${j});`);
    }
    args.push(`r${j}`);
    snapshot.push(`if (observed${j}) snapshotAtomic(r${j}, snapshots, ${j});`);
    detect.push(`if (observed${j} && atomicChanged(r${j}, snapshots[${j}])) ${record}`);
  }

  // Target values are passed as arguments and never enter trait writeback or tracking.
  // Match sets belong to the binding, so shared iterators read them per walk.
  const paged = rebind.length > 0 || table.length > 0;
  let traitIndex = 0;
  const projectedArgs = projection.map((part, j) => {
    if (typeof part === 'function' || part.mode === 'read') return args[traitIndex++];
    if (part.mode === 'global' || part.mode === 'globalRead') {
      const { cursor, type } = part.instance.trait[$internal];
      const once = part.mode === 'globalRead';
      globals.push(`var gk${j} = readGlobal(ctx, instances[${j}], buffers, ${j}, ${once});`);
      globals.push(`if (gk${j} === 0) return 0;`);
      // A tag has no value, so it gates the walk and adds no argument.
      if (type === 'tag') return '';
      if (cursor === undefined) {
        globals.push(`var gv${j} = buffers.globals[${j}];`);
        if (!once) {
          globalFlush.push(
            `if (gk${j} === 2) commitAtomicGlobal(ctx, instances[${j}], buffers, ${j});`
          );
        }
        return `gv${j}`;
      }
      // A read world trait is copied out once, so its fields are values the walk already holds.
      if (once) {
        globals.push(`var gc${j} = buffers.globals[${j}], gs${j} = instances[${j}].store;`);
        globalBind.push(cursor.compileCopy(`gc${j}`, `gs${j}`));
        return `gc${j}`;
      }
      // The world's row is bound once and its fields are written in place like any other row.
      const c = `gc${j}`;
      const source = cursor.compile(c, `gs${j}`);
      globals.push(
        `var ${c} = buffers.globals[${j}], gs${j} = instances[${j}].store; ${source.init}`
      );
      globalBind.push(`${source.bind} ${source.seek.write}`);
      globalFlush.push(
        `${source.flush.write} if (${source.changed}) commitGlobal(ctx, instances[${j}]);`
      );
      return c;
    }
    hoist.push(`var rt${j} = instances[${j}].relationTargets${paged ? `, rp${j}` : ''};`);
    if (paged) {
      rebind.push(`rp${j} = rt${j}[pg];`);
      rebindPooled.push(`rp${j} = rt${j}[pg];`);
    }
    const slot = paged ? `rp${j}[off]` : `rt${j}[eid >>> 10][eid & 1023]`;
    // The walk's defer scope keeps every target list as it is, so the stored value is passed as is.
    if (part.mode === 'slot') return slot;
    hoist.push(`var ts${j} = buffers.targetSnapshots[${j}];`);
    hoist.push(`var tf${j} = buffers.binding.targets[${j}];`);
    return `filterTargetSnapshot(${slot}, ts${j}, tf${j})`;
  });

  // World traits are read before the first row. A walk whose world lacks one has no value to
  // hand over, so it returns with no row walked and its caller ends it as usual. The cursor
  // source addresses a row by pg and off, which are set to the world's row for the bind.
  if (globalBind.length !== 0) {
    globals.push(
      `var geid = ctx.worldEntity & ${ENTITY_ID_MASK}, pg = geid >>> 10, off = geid & 1023;`
    );
    globals.push(...globalBind);
  }
  // A defer scope keeps every row's entity, traits and pairs alive until the walk ends.
  const setup = (kind: CursorKind) => `
    var entities = source.dense;
    var cursors = buffers.cursors;
    ${hoist.join('\n    ')}
    ${kind === 'plain' ? plainCursors.join('\n    ') : ''}`;
  // Each trait is passed as its own argument, so the values stay in registers.
  // A walk over several lists passes the index it has reached. A walk of runs counts from it,
  // and a walk by entity adds it as an int32, which costs nothing when the callback ignores it.
  const call = (index: string) => `callback(${[...projectedArgs, 'entity', index].join(', ')});`;
  // The step for one entity is the same under every loop.
  const step = (kind: CursorKind, before: string[], after: string[], index: string) => `
      ${seek.map((source) => source[kind]).join('\n      ')}
      ${read.join('\n      ')}
      ${before.join('\n      ')}
      ${call(index)}
      ${after.join('\n      ')}`;

  const loop = (body: string) => {
    if (table.length > 0) return compileTableLoop(table, rebind, body);
    if (paged) return compileSparseLoop(rebind.join(' '), body);
    return `
    for (var i = 0; i < length; i++) {
      var entity = entities[i], eid = entity & ${ENTITY_ID_MASK};
      ${body}
    }`;
  };
  // A guarded step ends the walk when it throws, so the caller needs no try block. Around the
  // whole walk a try keeps V8 from moving checks and loads out of the loop once the walk is
  // inlined. Around one step it costs nothing.
  const guard = (body: string) => `try {${body}
      } catch (error) { endEach(ctx, buffers, source, entities); throw error; }`;

  const listed = chained ? '(i + first0) | 0' : 'i';
  const plain = step('plain', [], write, listed);
  const observed = step('write', snapshot, detect, listed);
  const tracking = `${tracked.join(' ')}
    var snapshots = buffers.atomicSnapshots, changedEntities = buffers.changedEntities;
    var changedTraits = buffers.changedTraits, changed = changed0;`;
  // A scope with rows is walked row by row. A table trait is read from its column in the row's
  // archetype and a trait stored by entity id from the row's entity. Marks limit the walk to the
  // rows the scope's test of traits held by entity id asks for. Any other sequence is walked by
  // entity, with the loop above.
  const rowed = chained && accessors.length === 0 && traits.length === projection.length;
  const marks = filter === null ? null : compileMarkedRows(filter);
  // The plain walk of rows marks its traits as possibly written when it is done, so whoever
  // started it has only the scope to close.
  const written = 'for (var w = 0; w < walked.length; w++) walked[w].version++;';
  // A walk of rows whose entities lie scattered over pages of ids changes page at nearly every
  // row, and a trait stored by entity id then has its columns stored into its cursor each time.
  // The pooled walk keeps a cursor for each page instead and only takes the page's cursor. With
  // few page changes that is the slower of the two, so both count their changes and hand the
  // buffers the other walk when the count says so.
  const swaps = pools.length > 0;
  const turn = 'turns = (turns + 1) | 0;';
  const turned = marks === null ? 'first' : '(n - first0)';
  const dense = (kind: CursorKind, body: string) => `function bind_${kind}(buffers, stores) {
    ${setup(kind)}
    ${kind === 'plain' ? 'var walked = buffers.binding.instances, pooled;' : ''}
    return function dense(ctx, callback, runs, first0, changed0) {
      ${kind === 'write' ? tracking : swaps ? 'var turns = 0;' : ''}
      ${compileTableRunLoop(table, kind === 'plain' && swaps ? [turn, ...rebind] : rebind, body, marks)}
      ${kind === 'write' ? 'return changed;' : written}
      ${kind === 'plain' && swaps ? `if ((turns << 2) > ${turned}) buffers.dense = (pooled ??= bind_pooled(buffers, stores, dense));` : ''}
    }
  }`;
  // The lists of cursors grow with the world's pages before the loop, which holds no call.
  const densePooled = (body: string) => `function bind_pooled(buffers, stores, single) {
    ${setup('plain')}
    var walked = buffers.binding.instances;
    ${pools.map((j) => `var k${j} = [], K${j} = c${j}.constructor;`).join(' ')}
    return function dense(ctx, callback, runs, first0) {
      var turns = 0;
      ${pools
        .map(
          (j) => `for (var q = k${j}.length; q < ctx.pageLimit; q++) k${j}.push(new K${j}());
      var c${j} = k${j}[0];`
        )
        .join('\n      ')}
      ${compileTableRunLoop(table, [turn, ...rebindPooled], body, marks)}
      ${written}
      if ((turns << 3) < ${turned}) buffers.dense = single;
    }
  }`;
  // A selection stored by entity id alone can also be walked a page of ids at a time, from the
  // list of a page's entities and their slots. The bind then runs once per page, where the walk
  // of rows runs it whenever the next row's entity is on another page. A page whose ids follow
  // one another is walked as a count from its first slot.
  const byPage = rowed && table.length === 0 && rebind.length > 0;
  const pages = `function bind_pages(buffers, stores) {
    ${setup('plain')}
    var walked = buffers.binding.instances;
    return function pages(ctx, callback, layout) {
      var offsets = layout.offsets, members = layout.entities, ids = layout.pageIds;
      var starts = layout.pageStarts, counts = layout.pageCounts, firsts = layout.pageFirsts;
      for (var p = 0, total = layout.pageCount; p < total; p++) {
        var pg = ids[p], i = starts[p], end = i + counts[p], shift = firsts[p] - i;
        ${rebind.join(' ')}
        if (firsts[p] >= 0) {
          for (; i < end; i = (i + 1) | 0) {
            var entity = members[i], off = (i + shift) | 0;
            ${step('plain', [], write, 'i')}
          }
        } else {
          for (; i < end; i = (i + 1) | 0) {
            var entity = members[i], off = offsets[i];
            ${step('plain', [], write, 'i')}
          }
        }
      }
      ${written}
    }
  }`;
  const bound = (kind: CursorKind) =>
    `(buffers.${kind === 'plain' ? 'dense' : 'denseTracked'} ??= bind_${kind}(buffers, stores))`;
  const each = setup('plain') + loop(guard(plain));
  // The walk of a scope with rows goes through the lists its supplier put in the buffers, in one
  // loop. A list that comes with runs is walked as rows, through guardWalk, which ends the walk
  // when the callback throws. Any other is walked by entity.
  const several = `${setup('plain')}
    var all = buffers.lists, lens = buffers.lengths, allRuns = buffers.listRuns, first0 = 0;
    for (var n = 0; n < count; n++) {
      var entities = all[n], length = lens[n];
      ${
        rowed
          ? `var runs = allRuns[n];
      if (runs) guardWalk(${bound('plain')}, ctx, callback, runs, first0, buffers);
      else {`
          : '{'
      }
        ${loop(guard(step('plain', [], write, '(i + first0) | 0')))}
      }
      first0 = (first0 + length) | 0;
    }`;
  const track =
    (rowed
      ? `var runs = buffers.runs;
    if (runs) return ${bound('write')}(ctx, callback, runs, first0, changed0);`
      : '') +
    setup('write') +
    tracking +
    loop(observed) +
    'return changed;';

  return new Function(
    'a',
    'instances',
    'snapshotAtomic',
    'atomicChanged',
    'filterTargetSnapshot',
    'endEach',
    'guardWalk',
    `'use strict';
  // iterators ${iteratorSerial++}
  ${bind.join('\n  ')}
  ${rowed ? dense('plain', step('plain', [], write, 'i')) + dense('write', step('write', snapshot, detect, 'i')) : ''}
  ${rowed && swaps ? densePooled(step('plain', [], write, 'i')) : ''}
  ${byPage ? pages : ''}
  return {
    each: function each(ctx, entities, length, callback, buffers, stores, first0) {${each}},
    track: function track(ctx, entities, length, callback, buffers, stores, first0, changed0) {${track}},
    lists: ${chained ? `function lists(ctx, count, callback, buffers, stores) {${several}}` : 'undefined'},
    bind: ${rowed ? 'bind_plain' : 'undefined'},
    ranged: ${rowed},
    bindPages: ${byPage ? 'bind_pages' : 'undefined'},
  };`
  )(
    accessors,
    // Relation and world trait instances by projection position, so the hoists read storage
    // with one load.
    projection.map((part) =>
      typeof part === 'function' || part.mode === 'read' ? undefined : part.instance
    ),
    snapshotAtomic,
    atomicChanged,
    filterTargetSnapshot,
    endEach,
    guardWalk
  ) as ViewIterators;
}

/**
 * Runs a walk of runs and ends it when the callback throws. A loop that V8 inlines under a try
 * keeps its checks and loads inside the loop, which makes a tight walk more than twice as slow,
 * so the walk has to stay a call from here. V8 inlines a call only while it has seen a single
 * target there, and the calls below this function show it two before any walk runs. V8 starts
 * recording what a call site sees after a function has run about eight times, so they repeat
 * well past that.
 */
export function guardWalk<R>(
  walk: (ctx: WorldContext, callback: Callback, rows: R, first: number) => void,
  ctx: WorldContext,
  callback: Callback,
  runs: R,
  first: number,
  buffers: IterationBuffers
) {
  try {
    return walk(ctx, callback, runs, first);
  } catch (error) {
    endEach(ctx, buffers);
    throw error;
  }
}
for (let i = 0; i < 32; i++) {
  guardWalk(
    (i & 1 ? function first() {} : function second() {}) as DenseWalk<void>,
    undefined!,
    undefined!,
    undefined!,
    0,
    undefined!
  );
}

/** Copies only the targets inside the pair's target query, so the callback sees what matched. */
function filterTargetSnapshot(
  targets: readonly Entity[],
  snapshot: Entity[],
  matches: SparseSet
): Entity[] {
  let length = 0;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (matches.has(target)) snapshot[length++] = target;
  }
  if (snapshot.length !== length) trimTargetSnapshot(snapshot, length);
  return snapshot;
}

/** Popping keeps the backing store, which a length write would release. */
function trimTargetSnapshot(snapshot: Entity[], length: number) {
  while (snapshot.length > length) snapshot.pop();
}

// hasOwnProperty.call inside for-in hits a V8 fast path that Object.hasOwn does not.
function snapshotAtomic(value: any, snapshots: IterationBuffers['atomicSnapshots'], index: number) {
  if (typeof value !== 'object' || value === null) return;
  const snapshot = (snapshots[index] ??= { keys: [], values: [], count: 0 });
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    snapshot.keys[count] = key;
    snapshot.values[count++] = value[key];
  }
  snapshot.count = count;
}

function atomicChanged(value: any, snapshot: IterationBuffers['atomicSnapshots'][number]) {
  if (typeof value !== 'object' || value === null) return false;
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    let index = count++;
    if (snapshot.keys[index] !== key) {
      index = snapshot.keys.indexOf(key);
      if (index === -1 || index >= snapshot.count) return true;
    }
    if (value[key] !== snapshot.values[index]) return true;
  }
  return count !== snapshot.count;
}

/**
 * The each walk when a change observer may have appeared. A walk that finds nothing tracked
 * records the world's tracking revision on the binding, so later walks skip this check until
 * an observer is added. Kept apart so each itself holds no try block.
 */
export function walkDetecting(
  ctx: WorldContext,
  binding: ViewBinding,
  source: EntitySource,
  length: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  const entities = source.dense;
  const { written, stores } = binding;
  const iterators = buffers.iterators!;
  const revision = ctx.trackingRevision;
  if (!trackTraits(written, buffers.tracked)) {
    binding.untracked = ctx.trackingRevision;
    // The untracked walk ends itself when the callback throws.
    iterators.each(ctx, entities, length, callback, buffers, stores, 0);
    endEach(ctx, buffers);
    return;
  }
  let reading: readonly number[] | undefined = entities;
  try {
    const changedCount = iterators.track(ctx, entities, length, callback, buffers, stores, 0, 0);
    notifyWalkChanges(ctx, buffers.changedEntities, buffers.changedTraits, changedCount);
  } finally {
    clearAtomicSnapshots(buffers.atomicSnapshots);
    endEach(ctx, buffers, source, reading);
  }
}

/** A query seeded inside the callback may have read a row before its final writeback. */
export function finishUntrackedWalk(
  ctx: WorldContext,
  buffers: IterationBuffers,
  source: EntitySource,
  entities: readonly number[],
  length: number,
  revision: number
) {
  if (revision === ctx.trackingRevision) return endEach(ctx, buffers, source, entities);
  try {
    batchQueryUpdates(ctx, null, reconcileWalk, buffers, 0, entities, length, revision);
  } finally {
    endEach(ctx, buffers, source, entities);
  }
}

function reconcileWalk(
  ctx: WorldContext,
  _root: null,
  buffers: IterationBuffers,
  changed: number,
  entities: readonly number[],
  length: number,
  revision: number
) {
  const { written } = buffers.binding!;
  for (let i = 0; i < changed; i++) {
    const entity = buffers.changedEntities[i];
    const data = written[buffers.changedSlots[i]];
    const eid = entity & ENTITY_ID_MASK;
    if ((data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag) === 0) {
      buffers.changedSlots[i] = -1;
    } else {
      data.version++;
      data.reconcileWrite?.(ctx, entity, data);
    }
  }
  if (revision !== ctx.trackingRevision)
    recheckNewValueQueries(ctx, written, entities, length, revision);
}

function recheckNewValueQueries(
  ctx: WorldContext,
  instances: TraitInstance[],
  entities: readonly number[],
  length: number,
  revision: number
) {
  for (const data of instances) {
    if (!data.valueQueries) continue;
    for (const query of data.valueQueries) {
      if (query.filters!.valueRevision <= revision) continue;
      for (let i = 0; i < length; i++) {
        const entity = entities[i] as Entity;
        if (query.inputs) queueQueryRecheck(ctx, query.inputs, entity);
        else recheckQuery(query, entity, false);
      }
    }
  }
}

/**
 * The each walk of a sequence that lies in several lists, which its supplier has put in the
 * buffers with the runs of each. One compiled loop goes through them all, and the callback index
 * runs on from one list into the next. Kept small and free of a try block, so a walk of one list
 * is no slower for going through it.
 */
export function walkLists(
  ctx: WorldContext,
  binding: ViewBinding,
  count: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  if (binding.untracked !== ctx.trackingRevision && trackTraits(binding.instances, buffers.tracked)) {
    trackLists(ctx, binding, count, callback, buffers);
    return;
  }
  binding.untracked = ctx.trackingRevision;
  // The untracked walk ends itself when the callback throws.
  buffers.iterators!.lists!(ctx, count, callback, buffers, binding.stores);
  endEach(ctx, buffers);
}

/** The same walk with a change observer. Changes are reported once every list is walked. */
function trackLists(
  ctx: WorldContext,
  binding: ViewBinding,
  count: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  const stores = binding.stores;
  const iterators = buffers.iterators!;
  const { lists, lengths, listRuns } = buffers;
  try {
    let first = 0;
    let changed = 0;
    for (let n = 0; n < count; n++) {
      buffers.runs = listRuns[n];
      changed = iterators.track(ctx, lists[n], lengths[n], callback, buffers, stores, first, changed);
      first += lengths[n];
    }
    notifyWalkChanges(ctx, buffers.changedEntities, buffers.changedTraits, changed);
  } finally {
    clearAtomicSnapshots(buffers.atomicSnapshots);
    endEach(ctx, buffers);
  }
}

/**
 * Ends an each walk and returns its buffers to their pool. The untracked walk calls it when a
 * callback throws, and whoever started that walk calls it when it returns. Changes are reported
 * before the deferred structural changes apply.
 */
export function endEach(
  ctx: WorldContext,
  buffers: IterationBuffers,
  source: EntitySource,
  entities: readonly number[] | undefined
) {
  const { guard, pool } = buffers;
  if (guard) {
    guard.iterating--;
    buffers.guard = null;
  }
  buffers.runs = null;
  bumpVersions(buffers.binding!.instances);
  pool.walkDepth--;
  endDefer(ctx);
}

/**
 * Ends a walk of rows that took no guard. The walk has marked its own traits as written, so the
 * buffers go back to their pool and the scope closes.
 */
export function endRowWalk(ctx: WorldContext, buffers: IterationBuffers) {
  buffers.pool.walkDepth--;
  endDefer(ctx);
}

/**
 * Marks every trait the walk may have written. Version readers have no change events to rely
 * on, and a nested read may cache an order before the walk's last write, so this runs after it.
 */
function bumpVersions(instances: TraitInstance[]) {
  for (let i = 0; i < instances.length; i++) instances[i].version++;
}

function addIterationBuffers(pool: IterationBufferPool): IterationBuffers {
  return (pool.walkBuffers[pool.walkDepth - 1] = {
    binding: undefined,
    built: -1,
    dense: undefined,
    denseTracked: undefined,
    paged: undefined,
    cursors: [],
    targetSnapshots: [],
    globals: [],
    iterators: undefined,
    tracked: [],
    atomicSnapshots: [],
    changedEntities: [],
    changedTraits: [],
    pool,
    guard: null,
    lists: [],
    lengths: [],
    listRuns: [],
    runs: null,
  });
}

/**
 * Each active walk checks out its own buffers, which go back to the pool they came from. A pool
 * that belongs to one binding keeps its prepared cursors. Views that share the world pool may
 * need to rebind its buffers.
 */
export function takeIterationBuffers(
  pool: IterationBufferPool,
  binding: ViewBinding
): IterationBuffers {
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  let buffers = pool.walkBuffers[pool.walkDepth++];
  // A walk nested deeper than any before it gets a new set, which is rare and a call.
  if (buffers === undefined) buffers = addIterationBuffers(pool);
  if (buffers.binding !== binding || buffers.built !== binding.built) {
    prepareIterationBuffers(buffers, binding);
  }
  return buffers;
}

/**
 * Prepares buffers for a projection. Cursors already created for the same trait are kept. A
 * binding that arrives without iterators compiles its own, since every generated function with
 * the same source would otherwise share one feedback vector and its callback site would turn
 * megamorphic across queries. A binding nothing caches was given the shared set for its
 * projection when it was created.
 */
function prepareIterationBuffers(buffers: IterationBuffers, binding: ViewBinding) {
  const { traits, projection } = binding;
  // Buffers prepared for an earlier build of a binding hold cursors and walks for where its
  // traits were stored then. A binding that was not built again keeps the walk it bound, since
  // V8 only treats what a walk closes over as constant while the walk is bound once.
  if (buffers.built !== binding.built) {
    buffers.built = binding.built;
    buffers.binding = undefined;
    buffers.iterators = undefined;
  }
  buffers.dense = undefined;
  buffers.denseTracked = undefined;
  buffers.paged = undefined;
  const cursors = buffers.cursors;
  const prepared = buffers.binding?.traits;
  if (buffers.iterators !== undefined && sameParams(buffers.binding!.projection, projection)) {
    buffers.binding = binding;
    return;
  }
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    if (prepared?.[i] === trait) continue;
    cursors[i] = trait[$internal].cursor?.create();
  }
  cursors.length = traits.length;
  buffers.globals.length = 0;
  for (let i = 0; i < projection.length; i++) {
    const part = projection[i];
    if (typeof part === 'function') continue;
    if (part.mode === 'filter') buffers.targetSnapshots[i] ??= [];
    else if (part.mode === 'global') {
      buffers.globals[i] = part.instance.trait[$internal].cursor?.createFixed();
    } else if (part.mode === 'globalRead') {
      buffers.globals[i] = part.instance.trait[$internal].cursor?.createCopy();
    }
  }
  buffers.binding = binding;
  buffers.iterators = binding.iterators ??= compileViewIterators(
    traits,
    projection,
    binding.chained,
    binding.filter
  );
}

/** Only tracked walks take atomic snapshots, so only they drop the user objects held in them. */
function clearAtomicSnapshots(snapshots: IterationBuffers['atomicSnapshots']) {
  for (let s = 0; s < snapshots.length; s++) {
    const snapshot = snapshots[s];
    if (snapshot === undefined) continue;
    for (let i = 0; i < snapshot.values.length; i++) {
      const value = snapshot.values[i];
      if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
        snapshot.values[i] = undefined;
      }
    }
  }
}

/** Records which traits have a change observer for this walk. */
function trackTraits(instances: TraitInstance[], tracked: boolean[]) {
  let anyTracked = false;
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    tracked[i] = isObserved(instance);
    if (tracked[i]) anyTracked = true;
  }
  return anyTracked;
}

function isObserved(instance: TraitInstance): boolean {
  return (
    instance.valueQueries !== null || hasSubscribers(instance.changeHook) || hasChangedQuery(instance)
  );
}
