import { ensureTraitTable, sharedSpace } from '../archetype/space';
import { beginDefer, endDefer } from '../command/buffer';
import { createPageTable } from '../entity/page-table';
import { createHook } from '../hook/hook';
import { $internal } from '../internal';
import type { World, WorldContext } from '../world/types';
import { claimMaskSlot, EMPTY_MASK_PAGE } from './mask-table';
import { ensureSharedStore } from './shared-records';
import { isMovable, type WritableContext } from './trait';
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

/**
 * A world chooses the storage of each trait left to the trait domain, so it keeps its own choice,
 * accessors and evidence for the trait. The trait starts in tables with no evidence, also after
 * a reset.
 */
function worldContext(trait: Trait): WritableContext {
  return { ...trait[$internal], review: undefined };
}

export function registerTrait(ctx: WorldContext, trait: Trait): TraitInstance {
  const definition = trait[$internal];
  definition.registered = true;

  let slot: number;
  let generationId: number;
  const shared = ctx.archetypes.space === sharedSpace;
  const traitCtx = isMovable(definition) ? worldContext(trait) : definition;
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
    own: undefined,
    ownAt: -1,
    removes: 0,
    reviewAt: 1,
    held: 0,
    removesWindow: ctx.round >> 6,
    removesMark: 0,
    addedStamps: null,
    changedStamps: null,
    loss: undefined,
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
    set: traitCtx.set,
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
    subscribedShapes: [],
    schema: trait.schema,
    changeHook: createHook(),
    addHook: createHook(),
    removeHook: createHook(),
    relationFilterHooks: null,
    // Declared up front so relation and plain trait instances share one hidden class.
    relationTargets: undefined,
    relationSlots: undefined,
    relationSourcesByTarget: trait[$internal].relation?.[$internal].ordersSources ? [] : undefined,
    lastFlaggedId: -1,
    activePairs: 0,
    exitedAt: 0,
    orderedTraits: undefined,
    machine: undefined,
    identifier: undefined,
  };

  if (shared && data.splits) traitCtx.sharedMask.tables++;
  setTraitInstance(ctx.traitInstances, trait, data);
  (ctx.traitsByBit[generationId] ??= [])[slot % 31] = data;
  ctx.traits.add(trait);
  ctx.removalWordsAt = -1;
  if (definition.lossOf !== undefined) ensureTraitInstance(ctx, definition.lossOf).loss = data;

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
  const instance = getTraitInstance(ctx.traitInstances, trait);
  // A trait the world has not used yet is where its definition says.
  if ((instance?.context ?? trait[$internal]).storage === 'table') {
    throw new Error('Koota: getStore cannot index a table trait by entity. Use each or tables.');
  }
  return instance!.store as ExtractStore<C>;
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

/** Drops the world's trait instances. */
export function clearTraitInstances(ctx: WorldContext): void {
  ctx.traitInstances.length = 0;
}
