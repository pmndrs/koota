import { assertsEnabled } from '../build-flags';
import { assertEntityAlive } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Store } from '../storage/types';
import type { World, WorldContext } from '../world/types';
import { notifyTraitChanged } from './hooks';
import { createTraitMembershipError, hasTraitMembership } from './membership';
import { storageHook } from './storage-hook';
import type { Trait, TraitAccess, TraitInstance } from './types';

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
 * Compiles a trait's access again after its storage changed. The functions are written onto the
 * access the trait already handed out, so code that holds it reads the new storage.
 */
function rebuildAccess(trait: Trait) {
  const ctx = trait[$internal];
  if (ctx.access === undefined) return;
  Object.assign(ctx.access, createAccess(trait, (ctx.accessCache = new AccessCache())));
}

storageHook.access = rebuildAccess;

/** Lets go of the world an access remembers, so its next call looks again. */
export function releaseAccessCache(cache: AccessCache) {
  cache.world = cache.ctx = cache.instance = cache.store = cache.masks = undefined;
  if (cache.settled) cache.settled = false;
}

/**
 * The world an access last served and where its trait lives there. It is settled while that
 * world is the only one that holds the trait, and a read or write then takes its world as given.
 * Fields are added on first use, so V8 treats them as constants until they are written again
 * and a settled read goes straight to the store. A second world, a reset or a destroy ends
 * that, and each call then compares its world with the last one.
 */
export class AccessCache {
  declare world: World | undefined;
  declare ctx: WorldContext | undefined;
  declare instance: TraitInstance | undefined;
  declare store: Store | undefined;
  declare masks: Uint32Array[] | undefined;
  declare bitflag: number | undefined;
  declare settled: boolean | undefined;
}

function createAccess(trait: Trait, cache: AccessCache): TraitAccess {
  const traitCtx = trait[$internal];
  const { id, get, getInto, set } = traitCtx;
  const check = (writing: boolean) => (assertsEnabled ? `check(world, entity, ${writing});` : '');
  // A table trait is held when the archetype of the entity's row holds it, and the shifts find
  // that row's archetype id straight from the handle. A trait stored by entity id has a bit in
  // the entity's mask.
  const held =
    traitCtx.storage === 'table'
      ? 'c.instance.inArchetype[c.ctx.archetypes.rows[(entity << 8) >>> 18][(entity << 22) >>> 21]] === true'
      : '!!(c.masks[(entity << 8) >>> 18][(entity << 22) >>> 20] & c.bitflag)';
  return new Function(
    'internal',
    'trait',
    'cache',
    'get',
    'getInto',
    'set',
    'notify',
    'check',
    'assertAlive',
    `function bind(world) {
      const c = cache;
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
      // Decided once. The registry ends it when another world takes the trait.
      if (c.settled === undefined) c.settled = trait.worlds.length === 1;
      return true;
    }
    return {
      read(world, entity) {
        ${check(false)}
        // The cache is held in a local, which is shorter than reaching for it each time.
        const c = cache;
        if (!c.settled) bind(world);
        // The shifts keep the 24 bit id in two short instructions where a mask needs a wide one.
        return get(c.ctx, (entity << 8) >>> 8, c.store);
      },
      // Its own function, so a call site inlines one copy and not both.
      readInto(world, entity, out) {
        ${check(false)}
        const c = cache;
        if (!c.settled) bind(world);
        return getInto(c.ctx, (entity << 8) >>> 8, c.store, out);
      },
      write(world, entity, value) {
        ${check(true)}
        const c = cache;
        if (!c.settled) bind(world);
        set(c.ctx, (entity << 8) >>> 8, c.store, value);
        return notify(c.ctx, entity, c.instance);
      },
      has(world, entity) {
        ${assertsEnabled ? 'assertAlive(world[internal], entity);' : ''}
        const c = cache;
        if (world !== c.world && !bind(world)) return false;
        return ${held};
      },
    };`
  )(
    $internal,
    traitCtx,
    cache,
    get,
    getInto,
    set,
    notifyTraitChanged,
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
