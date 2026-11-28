import type { SparseSet } from '@koota/collections';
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
import { compileEntityRunLoop } from '../storage/runs';
import {
  compileTableCursor,
  compileTableLoop,
  compileTableRunLoop,
} from '../storage/table-iteration';
import type { CursorKind, CursorSource, TableCursor } from '../storage/types';
import { hasSubscribers, notifyChanged } from '../trait/hooks';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type {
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
    const key = projection[i];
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
function compileViewIterators(traits: Trait[], projection: ViewBinding['projection']): ViewIterators {
  const accessors: unknown[] = [];
  const bind: string[] = [];
  const hoist: string[] = [];
  const tracked: string[] = [];
  const read: string[] = [];
  const rebind: string[] = [];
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
      else rebind.push(source.bind);
      args.push(c);
      hoist.push(`var ${c} = cursors[${j}].__KIND__; ${source.init}`);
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
    if (paged) rebind.push(`rp${j} = rt${j}[pg];`);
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
    ${hoist.join('\n    ').replace(/__KIND__/g, kind)}`;
  // Each trait is passed as its own argument, so the values stay in registers.
  const call = `callback(${[...projectedArgs.filter(Boolean), 'entity', 'i'].join(', ')});`;
  // The step for one entity is the same under every loop.
  const step = (kind: CursorKind, before: string[], after: string[]) => `
      ${seek.map((source) => source[kind]).join('\n      ')}
      ${read.join('\n      ')}
      ${before.join('\n      ')}
      ${call}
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

  const plain = step('plain', [], write);
  const observed = step('write', snapshot, detect);
  const tracking = `${tracked.join(' ')}
    var snapshots = buffers.atomicSnapshots, changedEntities = buffers.changedEntities;
    var changedTraits = buffers.changedTraits, changed = 0;`;
  // A walk of rows needs every projected trait in one placement. Its supplier says whether the
  // sequence lies in runs, and the walk by entity above serves every other case.
  const allTable = table.length > 0 && table.length === projection.length;
  const ranged = allTable || (paged && table.length === 0);
  const runLoop = (body: string) =>
    allTable
      ? compileTableRunLoop(table, body)
      : compileEntityRunLoop(rebind.join(' '), accessors.length > 0, body);
  const rangeSetup = `var runs = length >= 64 ? resolveRuns(entities, buffers) : null;`;
  const dense = (kind: CursorKind, body: string) => `function bind_${kind}(buffers, stores) {
    ${setup(kind)}
    return function dense(ctx, entities, callback, runs) {
      ${kind === 'write' ? tracking : ''}
      ${runLoop(body)}
      ${kind === 'write' ? 'return changed;' : ''}
    }
  }`;
  const walk = (kind: CursorKind) =>
    `return (buffers.${kind === 'plain' ? 'dense' : 'denseTracked'} ??= bind_${kind}(buffers, stores))(ctx, entities, callback, runs);`;
  const each =
    (ranged ? `${rangeSetup} if (runs) { ${guard(walk('plain'))} }` : '') +
    setup('plain') +
    loop(guard(plain));
  const track =
    (ranged ? `${rangeSetup} if (runs) { ${walk('write')} }` : '') +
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
    'resolveRuns',
    `'use strict';
  // iterators ${iteratorSerial++}
  ${bind.join('\n  ')}
  ${ranged ? dense('plain', plain) + dense('write', observed) : ''}
  return {
    each: function each(ctx, entities, length, callback, buffers, stores) {${each}},
    track: function track(ctx, entities, length, callback, buffers, stores) {${track}},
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
    resolveRuns
  ) as ViewIterators;
}

/** A walk of a supplier's own live sequence can follow the runs of rows the supplier reports. */
function resolveRuns(entities: Entity[], buffers: IterationBuffers): number[] | null {
  const view = buffers.binding!.view;
  return view !== null && view.source.dense === entities ? view.getRuns() : null;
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
    iterators.each(ctx, source, length, callback, buffers, stores);
    finishUntrackedWalk(ctx, buffers, source, entities, length, revision);
    return;
  }
  let reading: readonly number[] | undefined = entities;
  try {
    const changedCount = iterators.track(ctx, source, length, callback, buffers, stores);
    if (changedCount || revision !== ctx.trackingRevision) {
      // The loop has read its last row, so a row that leaves now can edit the array in place. A
      // query registered during the walk still rechecks the walked rows and keeps the array.
      const guard = buffers.guard;
      if (guard && revision === ctx.trackingRevision && source.dense === entities) {
        guard.readers--;
        reading = undefined;
      }
      batchQueryUpdates(ctx, null, reconcileWalk, buffers, changedCount, entities, length, revision);
      for (let i = 0; i < changedCount; i++) {
        const slot = buffers.changedSlots[i];
        if (slot >= 0) emit(written[slot].changeHook, buffers.changedEntities[i]);
      }
    }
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
 * Return the walk's buffers and let deferred structural changes apply. The array is the one the
 * walk still reads, or undefined when it already stopped reading.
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
    if (source.dense === entities) guard.readers--;
  }
  bumpVersions(buffers.binding!.written);
  buffers.next = pool.iterationBuffers;
  pool.iterationBuffers = buffers;
  endDefer(ctx);
}

/**
 * Marks every trait the walk may have written. Version readers have no change events to rely
 * on, and a nested read may cache an order before the walk's last write, so this runs after it.
 */
function bumpVersions(instances: TraitInstance[]) {
  for (let i = 0; i < instances.length; i++) instances[i].version++;
}

function createIterationBuffers(pool: IterationBufferPool): IterationBuffers {
  return {
    binding: undefined,
    dense: undefined,
    denseTracked: undefined,
    cursors: [],
    targetSnapshots: [],
    globals: [],
    iterators: undefined,
    tracked: [],
    atomicSnapshots: [],
    changedEntities: [],
    changedSlots: [],
    next: undefined,
    pool,
    guard: null,
  };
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
  let buffers = pool.iterationBuffers;
  if (buffers === undefined) buffers = createIterationBuffers(pool);
  else pool.iterationBuffers = buffers.next;
  if (buffers.binding !== binding) prepareIterationBuffers(buffers, binding);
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
  buffers.dense = undefined;
  buffers.denseTracked = undefined;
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
  buffers.iterators = binding.iterators ??= compileViewIterators(traits, projection);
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
