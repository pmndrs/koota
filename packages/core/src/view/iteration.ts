import type { SparseSet } from '@koota/collections';
import { endDefer } from '../command/buffer';
import { ENTITY_ID_MASK, getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { sameParams } from '../query/query';
import { batchQueryUpdates, queueQueryRecheck, recheckQuery } from '../query/updates';
import { hasChangedQuery } from '../query/tracking';
import { compilePageLoop } from '../storage/cursors';
import type { CursorKind, CursorSet, CursorSource } from '../storage/types';
import { emit, hasSubscribers, notifyTraitChanged } from '../trait/hooks';
import { hasTraitMembership } from '../trait/membership';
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
 * Unrolls each trait into its own accessor call site. Each site sees one function, so V8 can inline
 * the accessors no matter how many traits the app iterates elsewhere. Storage is only reached
 * through the trait definition. A SoA trait is walked with its cursor, and its cursor compiler
 * writes the source that binds the cursor per page and moves it per entity. An AoS trait is
 * read with get, which returns the stored value. A read trait is handed over the same way and
 * then left alone. Nothing is written back or compared for it, and it has no place among the
 * written traits that tracking and change delivery count by.
 */
function compileViewIterators(traits: Trait[], projection: ViewBinding['projection']): ViewIterators {
  const accessors: unknown[] = [];
  const bind: string[] = [];
  const hoist: string[] = [];
  const plainCursors: string[] = [];
  const tracked: string[] = [];
  const read: string[] = [];
  const rebind: string[] = [];
  const seek: CursorSource['seek'][] = [];
  const write: string[] = [];
  const detect: string[] = [];
  const snapshot: string[] = [];
  const args: string[] = [];
  const globals: string[] = [];
  const globalBind: string[] = [];
  const globalFlush: string[] = [];
  let paged = false;
  let writes = 0;

  // Whether each walked trait is only read, in trait order.
  const reads: boolean[] = [];
  for (const part of projection) {
    if (typeof part === 'function') reads.push(false);
    else if (part.mode === 'read') reads.push(true);
  }

  for (let j = 0; j < traits.length; j++) {
    const traitCtx = traits[j][$internal];
    // The trait's place among the written traits, or -1 for a read trait.
    const w = reads[j] ? -1 : writes++;
    const record = `{ changedEntities[changed] = entity; changedSlots[changed++] = ${w}; }`;
    hoist.push(`var s${j} = stores[${j}];`);
    if (w !== -1) tracked.push(`var observed${j} = buffers.tracked[${w}];`);

    const cursor = traitCtx.cursor;
    if (cursor !== undefined) {
      const c = `c${j}`;
      const source = cursor.compile(c, `s${j}`);
      paged = true;
      args.push(c);
      const pair = `cursors[${j}]`;
      rebind.push(source.bind);
      // A read cursor moves like a plain one in either walk and is never flushed or compared.
      if (w === -1) {
        hoist.push(`var ${c} = ${pair}.read; ${source.init}`);
        seek.push({ plain: source.seek.plain, write: source.seek.plain });
        continue;
      }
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
    bind.push(`const g${j} = a[${accessors.length}];`);
    accessors.push(traitCtx.get);
    args.push(`r${j}`);
    read.push(`var r${j} = g${j}(ctx, eid, s${j});`);
    if (w === -1) continue;
    snapshot.push(`if (observed${j}) snapshotAtomic(r${j}, snapshots, ${j});`);
    detect.push(`if (observed${j} && atomicChanged(r${j}, snapshots[${j}])) ${record}`);
  }

  // Target values are passed as arguments and never enter trait writeback or tracking.
  // Match sets belong to the binding, so shared iterators read them per walk.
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
    ${hoist.join('\n    ')}
    ${globals.join('\n    ')}
    ${kind === 'plain' ? plainCursors.join('\n    ') : ''}`;
  // A world trait the walk wrote is published once, after the last row.
  const finish = globalFlush.join('\n    ');
  // Each trait is passed as its own argument, so the values stay in registers.
  const call = `callback(${[...projectedArgs.filter(Boolean), 'entity', 'i'].join(', ')});`;
  // The step for one entity is the same under every loop.
  const step = (kind: CursorKind, before: string[], after: string[]) => `
      ${seek.map((source) => source[kind]).join('\n      ')}
      ${read.join('\n      ')}
      ${before.join('\n      ')}
      ${call}
      ${after.join('\n      ')}`;
  // The loop comes from the storage the walked traits live in. Every stored trait is kept in
  // sparse pages, so a walk with cursors runs the page loop. Any other binds nothing and steps
  // through the list.
  const loop = (body: string) =>
    paged
      ? compilePageLoop(rebind.join(' '), body)
      : `
    for (var i = 0; i < length; i++) {
      var entity = entities[i], eid = entity & ${ENTITY_ID_MASK};
      ${body}
    }`;
  // A guarded step ends the walk when it throws, so the caller needs no try block. Around the
  // whole walk a try keeps V8 from moving checks and loads out of the loop once the walk is
  // inlined. Around one step it costs nothing.
  const guard = (body: string) => `try {${body}
      } catch (error) { endEach(ctx, buffers, source, entities); throw error; }`;

  return new Function(
    'a',
    'instances',
    'snapshotAtomic',
    'atomicChanged',
    'filterTargetSnapshot',
    'endEach',
    'readGlobal',
    'commitGlobal',
    'commitAtomicGlobal',
    `'use strict';
  // iterators ${iteratorSerial++}
  ${bind.join('\n  ')}
  return {
    each: function each(ctx, source, length, callback, buffers, stores) {${setup('plain')}${loop(guard(step('plain', [], write)))}
    ${finish && guard(finish)}
    },
    track: function track(ctx, source, length, callback, buffers, stores) {${setup('write')}
    ${tracked.join('\n    ')}
    var snapshots = buffers.atomicSnapshots, changedEntities = buffers.changedEntities;
    var changedSlots = buffers.changedSlots, changed = 0;${loop(step('write', snapshot, detect))}
    ${finish}
      return changed;
    },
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
    readGlobal,
    commitGlobal,
    commitAtomicGlobal
  ) as ViewIterators;
}

/**
 * Returns 0 when the world does not hold the trait and 1 when it does. A trait with columns is
 * walked with the cursor the buffers keep and a tag has nothing to read. Any other trait hands
 * over its stored value, and returns 2 when a change observer needs it compared after the walk.
 * A value only read is never compared.
 */
function readGlobal(
  ctx: WorldContext,
  instance: TraitInstance,
  buffers: IterationBuffers,
  slot: number,
  once: boolean
): number {
  const world = ctx.worldEntity;
  const trait = instance.trait;
  if (world === null || !hasTraitMembership(ctx, world, trait)) return 0;
  const { get, cursor, type } = trait[$internal];
  if (type === 'tag' || cursor !== undefined) return 1;
  const value = (buffers.globals[slot] = get(ctx, getEntityId(world), instance.store));
  if (once || !isObserved(instance)) return 1;
  snapshotAtomic(value, buffers.atomicSnapshots, buffers.binding!.traits.length + slot);
  return 2;
}

/** Publishes a world trait a walk wrote through its cursor. */
function commitGlobal(ctx: WorldContext, instance: TraitInstance) {
  notifyTraitChanged(ctx, ctx.worldEntity!, instance);
}

/** Publishes a stored world value a walk mutated in place. */
function commitAtomicGlobal(
  ctx: WorldContext,
  instance: TraitInstance,
  buffers: IterationBuffers,
  slot: number
) {
  const snapshots = buffers.atomicSnapshots;
  const changed = atomicChanged(
    buffers.globals[slot],
    snapshots[buffers.binding!.traits.length + slot]
  );
  clearAtomicSnapshots(snapshots);
  if (changed) notifyTraitChanged(ctx, ctx.worldEntity!, instance);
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
        if (slot >= 0) emit(written[slot].changeSubscriptions, buffers.changedEntities[i]);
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
  const cursors = buffers.cursors;
  const prepared = buffers.binding?.traits;
  if (buffers.iterators !== undefined && sameParams(buffers.binding!.projection, projection)) {
    attachStores(cursors, binding);
    buffers.binding = binding;
    return;
  }
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    if (prepared?.[i] === trait) continue;
    cursors[i] = trait[$internal].cursor?.create();
  }
  cursors.length = traits.length;
  attachStores(cursors, binding);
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

/** Points each cursor's at at the store of this binding's world. */
function attachStores(cursors: (CursorSet | undefined)[], binding: ViewBinding) {
  for (let i = 0; i < cursors.length; i++) cursors[i]?.attach(binding.stores[i]);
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
    instance.valueQueries !== null ||
    hasSubscribers(instance.changeSubscriptions) ||
    hasChangedQuery(instance)
  );
}
