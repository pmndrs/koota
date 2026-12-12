import { assertsEnabled } from '../build-flags';
import { assertEntityAlive } from '../entity/entity-index';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  compileSoAFill,
  compileSoASetBody,
  compileSoASnapshot,
  writeAoS,
} from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { World } from '../world/types';
import { AccessCache } from './access-cache';
import { notifyChangeSubscribers } from './hooks';
import { createTraitMembershipError, hasTraitMembership } from './membership';
import { storageHook } from './storage-hook';
import type { Trait, TraitAccess } from './types';

/**
 * Reads, writes and checks one trait of any entity by its handle. The functions are compiled for
 * the trait and its storage, so each call site sees one function and V8 can inline the copy. The
 * world is passed on every call, so one access serves every world. It remembers where the trait
 * lives in the last world it served, and a reset or destroy of that world makes it look again.
 * Production reads and writes go straight to storage, so has answers first when the entity may
 * lack the trait. Development builds check that the entity is alive in the world and that a read
 * or write finds the trait.
 */
export function access<T extends Trait>(trait: T): TraitAccess<T> {
  const ctx = trait[$internal];
  if (ctx.type !== 'soa' && ctx.type !== 'aos') {
    throw new Error(
      'Koota: access takes a trait with data. A tag has none and relation data is read through a pair.'
    );
  }
  return (ctx.access ??= createAccess(
    trait,
    (ctx.accessCache = new AccessCache())
  )) as TraitAccess<T>;
}

/**
 * Switches a trait's access after its storage changed. An unpinned table access adds a moved
 * cache once (M1 -> M2) instead of mutating the access object or existing M1 caches, preserving
 * V8 constant-field tracking for all callers and keeping destructured functions valid.
 */
function rebuildAccess(trait: Trait) {
  const ctx = trait[$internal];
  if (ctx.access === undefined) return;
  if (ctx.storage === 'sparse' && !ctx.pinned && ctx.accessCache !== undefined) {
    ctx.accessCache = ctx.accessCache.moved = new AccessCache();
    return;
  }
  Object.assign(ctx.access, createAccess(trait, (ctx.accessCache = new AccessCache())));
}

storageHook.access = rebuildAccess;

function createAccess(trait: Trait, cache: AccessCache): TraitAccess {
  const traitCtx = trait[$internal];
  const { id, storage, type, pinned } = traitCtx;
  const schema = trait.schema as Schema;
  const check = (writing: boolean) => (assertsEnabled ? `check(world, entity, ${writing});` : '');
  const table = storage === 'table';
  const dynamic = table && !pinned;
  // Shifts extract page and slot straight from the handle without wide masks.
  const tableLocate =
    'var w = c.rows[(entity << 8) >>> 18], s = (entity << 22) >>> 21, p = w[s], o = w[s + 1], store = c.store;';
  const sparseLocate = 'var p = (entity << 8) >>> 18, o = entity & 1023, store = c.store;';
  const readBody = type === 'soa' ? compileSoASnapshot(schema) : 'return store[p][o];';
  const readIntoBody = type === 'soa' ? compileSoAFill(schema) : 'return store[p][o];';
  const customWrite = type !== 'soa' && !table && traitCtx.set !== writeAoS;
  const writeStep =
    type === 'soa'
      ? `${compileSoASetBody(schema)}
        var inst = c.instance;
        inst.version++;
        if (inst.watched) notify(c.ctx, entity, inst, undefined);`
      : !customWrite
        ? `store[p][o] = value;
        var inst = c.instance;
        inst.version++;
        if (inst.watched) notify(c.ctx, entity, inst, undefined);`
        : `trait.set(c.ctx, entity & ${ENTITY_ID_MASK}, c.store, value);
        var inst = c.instance;
        inst.version++;
        if (inst.watched) notify(c.ctx, entity, inst, undefined);`;
  const tableHas = 'c.inArchetype[c.rows[(entity << 8) >>> 18][(entity << 22) >>> 21]] === true';
  const sparseHas = '!!(c.masks[(entity << 8) >>> 18][(entity << 22) >>> 20] & c.bitflag)';
  // Unpinned table traits keep table and sparse bodies in separate inner helpers so each call site
  // only spends TurboFan inlining budget on the active storage, even for wide schemas.
  const methodsSource = dynamic
    ? `function readTable(c, world, entity) {
      if (!c.settled) bind(c, world);
      ${tableLocate}
      ${readBody}
    }
    function readSparse(c, world, entity) {
      if (!c.settled) bind(c, world);
      ${sparseLocate}
      ${readBody}
    }
    function readIntoTable(c, world, entity, out) {
      if (!c.settled) bind(c, world);
      ${tableLocate}
      ${readIntoBody}
    }
    function readIntoSparse(c, world, entity, out) {
      if (!c.settled) bind(c, world);
      ${sparseLocate}
      ${readIntoBody}
    }
    function writeTable(c, world, entity, value) {
      if (!c.settled) bind(c, world);
      ${tableLocate}
      ${writeStep}
    }
    function writeSparse(c, world, entity, value) {
      if (!c.settled) bind(c, world);
      ${sparseLocate}
      ${writeStep}
    }
    function hasTable(c, world, entity) {
      if (world !== c.world && !bind(c, world)) return false;
      return ${tableHas};
    }
    function hasSparse(c, world, entity) {
      if (world !== c.world && !bind(c, world)) return false;
      return ${sparseHas};
    }
    return {
      read(world, entity) {
        ${check(false)}
        const m = cache.moved;
        if (m !== undefined) return readSparse(m, world, entity);
        return readTable(cache, world, entity);
      },
      readInto(world, entity, out) {
        ${check(false)}
        const m = cache.moved;
        if (m !== undefined) return readIntoSparse(m, world, entity, out);
        return readIntoTable(cache, world, entity, out);
      },
      write(world, entity, value) {
        ${check(true)}
        const m = cache.moved;
        if (m !== undefined) writeSparse(m, world, entity, value);
        else writeTable(cache, world, entity, value);
      },
      has(world, entity) {
        ${assertsEnabled ? 'assertAlive(world[internal], entity);' : ''}
        const m = cache.moved;
        if (m !== undefined) return hasSparse(m, world, entity);
        return hasTable(cache, world, entity);
      },
    };`
    : `return {
      read(world, entity) {
        ${check(false)}
        const c = cache;
        if (!c.settled) bind(c, world);
        ${table ? tableLocate : sparseLocate}
        ${readBody}
      },
      // Its own function, so a call site inlines one copy and not both.
      readInto(world, entity, out) {
        ${check(false)}
        const c = cache;
        if (!c.settled) bind(c, world);
        ${table ? tableLocate : sparseLocate}
        ${readIntoBody}
      },
      write(world, entity, value) {
        ${check(true)}
        const c = cache;
        if (!c.settled) bind(c, world);
        ${customWrite ? '' : table ? tableLocate : sparseLocate}
        ${writeStep}
      },
      has(world, entity) {
        ${assertsEnabled ? 'assertAlive(world[internal], entity);' : ''}
        const c = cache;
        if (world !== c.world && !bind(c, world)) return false;
        return ${table ? tableHas : sparseHas};
      },
    };`;
  return new Function(
    'internal',
    'trait',
    'cache',
    'notify',
    'check',
    'assertAlive',
    `function bind(c, world) {
      if (world === c.world) return true;
      const ctx = world[internal];
      const instance = ctx.traitInstances[${id}];
      // A world that has never held the trait has no instance to remember.
      if (instance === undefined) return false;
      c.world = world;
      c.ctx = ctx;
      c.instance = instance;
      c.store = instance.store;
      c.masks = instance.masks;
      c.bitflag = instance.bitflag;
      c.rows = ctx.archetypes.rows;
      c.inArchetype = instance.inArchetype;
      // Decided once. The registry ends it when another world takes the trait.
      if (c.settled === undefined) c.settled = trait.worlds.length === 1;
      return true;
    }
    ${methodsSource}`
  )(
    $internal,
    traitCtx,
    cache,
    notifyChangeSubscribers,
    (world: World, entity: Entity, writing: boolean) => {
      const ctx = world[$internal];
      assertEntityAlive(ctx, entity);
      if (hasTraitMembership(ctx, entity, trait)) return;
      throw writing
        ? createTraitMembershipError(entity, trait, true)
        : new Error(
            `Koota: [TRAIT_PRESENT] Add the trait before reading it. Entity ${entity}, trait ${trait.id}.`
          );
    },
    assertEntityAlive
  );
}
