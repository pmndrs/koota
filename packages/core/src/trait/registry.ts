import { ensureTraitTable, sharedSpace } from '../archetype/space';
import { beginDefer, endDefer } from '../command/buffer';
import { createPageTable } from '../entity/page-table';
import { createHook } from '../hook/hook';
import { $internal } from '../internal';
import type { World, WorldContext } from '../world/types';
import { claimMaskSlot, EMPTY_MASK_PAGE } from './mask-table';
import { ensureSharedStore } from './shared-records';
import { applyStorage, isMovable, type WritableContext } from './trait';
import type { ExtractStore, Trait, TraitInstance, TraitInstanceArray } from './types';

/** Insert into the ordered prefix of a table or a world's reusable trait list. */
export function insertTrait(
  instances: TraitInstance[],
  instance: TraitInstance,
  at = instances.length
) {
  const id = instance.trait.id;
  while (at > 0 && instances[at - 1].trait.id > id) {
    instances[at] = instances[at - 1];
    at--;
  }
  instances[at] = instance;
}

/** An isolated world starts with fresh evidence, even after a reset or a move in another space. */
function isolatedContext(trait: Trait) {
  const context: WritableContext = {
    ...trait[$internal],
    sharedStore: undefined,
    worlds: [],
    moves: 0,
    saved: 0,
    cost: 0,
    removes: 0,
    review: undefined,
  };
  if (context.storage !== 'table') {
    applyStorage(trait, context, 'table');
    context.storageKey = {};
  }
  return context;
}

export function registerTrait(ctx: WorldContext, trait: Trait): TraitInstance {
  const definition = trait[$internal];
  definition.registered = true;

  let slot: number;
  let generationId: number;
  const shared = ctx.archetypes.space === sharedSpace;
  const traitCtx = !shared && isMovable(definition) ? isolatedContext(trait) : definition;
  if (isMovable(traitCtx)) traitCtx.worlds.push((ctx.ref ??= new WeakRef(ctx)));
  if (shared) {
    slot = claimMaskSlot(traitCtx.sharedMask);
    // Each world walks only the shared tables its own traits use.
    const table = traitCtx.sharedMask.table;
    generationId = (slot / 31) | 0;
    if (ctx.entityMasks[generationId] !== table) {
      generationId = ctx.entityMasks.indexOf(table);
      if (generationId === -1) generationId = ctx.entityMasks.push(table) - 1;
    }
  } else {
    slot = ctx.traits.size;
    generationId = (slot / 31) | 0;
    ctx.entityMasks[generationId] ??= createPageTable(ctx.pageLimit, EMPTY_MASK_PAGE);
  }

  // A table trait keeps its membership list and its store in the world's space.
  const table =
    traitCtx.storage === 'table' ? ensureTraitTable(ctx.archetypes.space, trait) : undefined;
  const data: TraitInstance = {
    version: 0,
    removes: 0,
    reviewAt: 64,
    movedAt: 0,
    addedStamps: null,
    changedStamps: null,
    generationId,
    edge: generationId * 31 + (slot % 31),
    quiet: true,
    watched: false,
    sorted: false,
    splits: table !== undefined,
    inArchetype: table === undefined ? [] : table.inArchetype,
    masks: ctx.entityMasks[generationId],
    membership: 0,
    marks: null,
    bitflag: 1 << (slot % 31),
    trait,
    context: traitCtx,
    // Worlds that share entity ids share the store of a plain trait kept by entity id. Other
    // kinds keep more than records, per world.
    store:
      table !== undefined
        ? (table.store as never)
        : shared && traitCtx.kind === 'trait'
          ? (ensureSharedStore(trait) as never)
          : traitCtx.createStore(),
    subscribedQueryCount: 0,
    queries: [],
    keptQueryCount: 0,
    trackingQueries: [],
    changeWatchers: [],
    valueQueries: null,
    relationQueries: [],
    relationQueryIdentifiers: undefined,
    anchorRelations: [],
    schema: trait.schema,
    changeHook: createHook(),
    addHook: createHook(),
    removeHook: createHook(),
    relationFilterHooks: null,
    // Declared up front so relation and plain trait instances share one hidden class.
    relationTargets: undefined,
    relationSlots: undefined,
    relationSourcesByTarget: undefined,
    orderedTraits: undefined,
    machine: undefined,
    identifier: undefined,
  };

  setTraitInstance(ctx.traitInstances, trait, data);
  (ctx.traitsByBit[generationId] ??= [])[slot % 31] = data;
  ctx.traits.add(trait);
  ctx.removalWordsAt = -1;

  traitCtx.onRegister?.(ctx, data);

  if (ctx.traitRegisteredSubscriptions.size > 0) {
    beginDefer(ctx);
    try {
      for (const sub of ctx.traitRegisteredSubscriptions) sub(trait);
    } finally {
      endDefer(ctx);
    }
  }

  return data;
}

/**
 * The store of a trait whose rows are entity ids. Raw writes bypass accessors.
 * @deprecated Walk a query with each, or read whole columns through its tables.
 */
export /* @pure */ function getStore<C extends Trait = Trait>(
  ctxOrWorld: WorldContext | World,
  trait: C
): ExtractStore<C> {
  const ctx =
    'traitInstances' in ctxOrWorld ? (ctxOrWorld as WorldContext) : (ctxOrWorld as World)[$internal];
  if (getStorage(ctx, trait) === 'table') {
    throw new Error('Koota: getStore cannot index a table trait by entity. Use each or tables.');
  }
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  return instance.store as ExtractStore<C>;
}

// Inspecting storage must not register a trait or decide its placement.
export function getStorage(ctx: WorldContext, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance) return instance.context.storage;
  const definition = trait[$internal];
  return ctx.archetypes.space !== sharedSpace && isMovable(definition) ? 'table' : definition.storage;
}

export function ensureTraitInstance(ctx: WorldContext, trait: Trait): TraitInstance {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance !== undefined) return instance;
  registerTrait(ctx, trait);
  // Registration hooks can replace the world's instances.
  return getTraitInstance(ctx.traitInstances, trait)!;
}

/**
 * Get TraitInstance by trait ID
 */
export /* @inline @pure */ function getTraitInstance<T extends Trait>(
  traitData: TraitInstanceArray,
  trait: T
): TraitInstance<T> | undefined {
  return traitData[trait.id] as TraitInstance<T> | undefined;
}

/**
 * Set TraitInstance by trait ID
 */
function setTraitInstance(traitData: TraitInstanceArray, trait: Trait, data: TraitInstance): void {
  const traitId = trait.id;
  // Ensure array is large enough
  if (traitId >= traitData.length) {
    traitData.length = traitId + 1;
  }
  traitData[traitId] = data;
}

/**
 * Check if trait is registered
 */
export /* @inline @pure */ function hasTraitInstance(
  traitData: TraitInstanceArray,
  trait: Trait
): boolean {
  const traitId = trait.id;
  return traitId < traitData.length && traitData[traitId] !== undefined;
}

/**
 * Drops the world's trait instances and takes the world off each trait's list of worlds.
 */
export function clearTraitInstances(ctx: WorldContext): void {
  for (const trait of ctx.traits) {
    const traitCtx = getTraitInstance(ctx.traitInstances, trait)!.context;
    if (!isMovable(traitCtx)) continue;
    const worlds = traitCtx.worlds;
    const at = worlds.indexOf(ctx.ref!);
    if (at !== -1) {
      const last = worlds.length - 1;
      if (at !== last) worlds[at] = worlds[last];
      worlds.pop();
    }
  }
  ctx.traitInstances.length = 0;
}
