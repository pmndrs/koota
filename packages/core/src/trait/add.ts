import { assertsEnabled } from '../build-flags';
import { beginRootDefer, deferCommand, endRootDefer, runCommand } from '../command/buffer';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { addIdentifierPair } from '../identifier/ownership';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { addMachineTrait } from '../machine/transitions';
import { reconcileSeveralTraits } from '../query/reconciliation';
import { batchQueryUpdates } from '../query/updates';
import { addRelationPair, setRelationPairRecord } from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import { hasRelationToTarget } from '../relation/targets';
import type { RelationPair } from '../relation/types';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { holdTraitAdded } from './add-batch';
import { emitTraitAdded, notifyTraitChanged } from './hooks';
import { createMaskPage, EMPTY_MASK_PAGE } from './mask-table';
import { setTraitMembershipAt } from './membership';
import { getTraitInstance, registerTrait } from './registry';
import type { AddBatch, ConfigurableTrait, Trait, TraitInstance } from './types';

export /* @inline */ function addTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly ConfigurableTrait[]
) {
  /* @cold */ if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }
  if (ctx.deferDepth !== 0) {
    // One trait is logged as it is. More are spread again instead of handing over the rest array,
    // which would make every immediate add allocate it once this branch has run.
    if (traits.length === 1) deferAddOneTrait(ctx, entity, traits[0]);
    else deferAddTrait(ctx, entity, ...traits);
  } else {
    beginRootDefer(ctx);
    try {
      // The rest array is handed to no call, so an add of one trait never allocates it.
      if (traits.length === 1) applyAddOne(ctx, entity, traits[0]);
      else applyAddRest(ctx, entity, ...traits);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/**
 * Adds several traits as one change. The rest parameter is an array of its own, so the caller's
 * rest array is never handed over.
 */
export function applyAddRest(
  ctx: WorldContext,
  entity: Entity,
  ...traits: readonly ConfigurableTrait[]
) {
  if (traits.length !== 0) applyAddBatch(ctx, entity, traits);
}

/** Logs the add of one trait, the common case, with no argument array. */
export function deferAddOneTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  deferCommand(ctx, applyAddOneTrait, entity, config, undefined);
}

/** Logs the add of several traits. The rest parameter is the array the command keeps. */
export function deferAddTrait(
  ctx: WorldContext,
  entity: Entity,
  ...traits: readonly ConfigurableTrait[]
) {
  deferCommand(ctx, applyAddBatch, entity, traits, undefined);
}

/**
 * Add several traits as one change, in three phases. Write puts every argument in place. A plain
 * trait is written here, and a pair, an identifier or a machine by its own domain, which takes
 * the batch and leaves its later phases to it. Reconcile then matches queries against the final
 * state, and notify runs hooks in argument order.
 */
export function applyAddBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly ConfigurableTrait[]
) {
  const batch = ctx.addBatch;
  // A spawn inside a hook adds while another add is still publishing. Each add works above the
  // marks it found and returns to them.
  const gainedStart = batch.gainedCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  try {
    for (let i = 0; i < traits.length; i++) {
      const config = traits[i];
      let trait: Trait;
      let params: Record<string, any> | undefined;
      if (typeof config === 'function') {
        trait = config as Trait;
      } else if (Array.isArray(config)) {
        trait = config[0];
        params = config[1];
      } else {
        addPair(ctx, entity, config, traits, i, batch);
        continue;
      }

      let instance = getTraitInstance(ctx.traitInstances, trait);
      if (instance !== undefined && instance.masks[pageId][slot] & instance.bitflag) continue;
      const definition = trait[$internal];
      if (definition.kind === 'machine') {
        addMachineTrait(ctx, entity, trait, params, traits, batch);
        continue;
      }
      if (instance === undefined) instance = registerTrait(ctx, trait);
      // Tags need only membership. Keep their no-op out of the storage initializer call site.
      if (definition.add !== noop) definition.add(ctx, eid, instance.store, params);
      setTraitMembershipAt(instance, pageId, slot);
      if (instance.reconcileMembership !== undefined) batch.gained[batch.gainedCount++] = instance;
      holdTraitAdded(batch, instance, undefined);
    }
  } finally {
    // An argument that fails leaves the ones before it added, so they still publish.
    publishAddBatch(ctx, entity, batch, gainedStart, updateStart, hookStart);
  }
}

/** Reconcile queries, then deliver hooks in argument order. A hook that throws ends the delivery. */
function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  updateStart: number,
  hookStart: number
) {
  try {
    if (batch.gainedCount !== gainedStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, reconcileBatch, batch, gainedStart, updateStart);
      } else reconcileBatch(ctx, entity, batch, gainedStart, updateStart);
    }
    if (batch.hookCount !== hookStart) {
      runHeldCalls(ctx, entity, batch.hooks, hookStart, batch.hookCount);
    }
  } finally {
    batch.gainedCount = gainedStart;
    batch.updateCount = updateStart;
    batch.hookCount = hookStart;
  }
}

/** Membership is final here, so nothing can match a query that the whole add does not. */
function reconcileBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  updateStart: number
) {
  if (batch.updateCount !== updateStart) {
    runHeldCalls(ctx, entity, batch.updates, updateStart, batch.updateCount);
  }
  const gained = batch.gained;
  const gainedEnd = batch.gainedCount;
  // One trait has no query to share, so it reconciles as a single add does.
  if (gainedEnd - gainedStart === 1) {
    gained[gainedStart].reconcileMembership!(ctx, entity, gained[gainedStart], 'add');
  } else if (gainedEnd !== gainedStart) {
    reconcileSeveralTraits(ctx, entity, gained, gainedStart, gainedEnd, 'add');
  }
}

function runHeldCalls(
  ctx: WorldContext,
  entity: Entity,
  calls: unknown[],
  start: number,
  end: number
) {
  for (let i = start; i < end; i += 6) {
    const call = calls[i];
    if (typeof call !== 'function') {
      emitTraitAdded(entity, call as TraitInstance, calls[i + 1] as string | number);
    } else {
      call(ctx, entity, calls[i + 1], calls[i + 2], calls[i + 3], calls[i + 4], calls[i + 5]);
    }
  }
}

/** The add of one trait as a command, the common case, which keeps argument arrays out of the log. */
function applyAddOneTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  applyAddOne(ctx, entity, config);
}

/**
 * Adds one trait to a live entity inside the caller's defer scope. It is in no batch, so its
 * phases run back to back, write, reconcile, notify. It takes the trait itself, so the common add
 * needs no argument array.
 */
export function applyAddOne(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  let trait: Trait;
  let params: Record<string, any> | undefined;
  if (typeof config === 'function') {
    trait = config as Trait;
  } else if (Array.isArray(config)) {
    trait = config[0];
    params = config[1];
  } else {
    addPair(ctx, entity, config, undefined, 0, undefined);
    return;
  }
  // One instance load serves the membership check, registration and the add.
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  let instance = getTraitInstance(ctx.traitInstances, trait);
  let page: Uint32Array | undefined;
  if (instance !== undefined && (page = instance.masks[pageId])[slot] & instance.bitflag) return;
  const definition = trait[$internal];
  if (definition.kind === 'machine') {
    addMachineTrait(ctx, entity, trait, params, [config], undefined);
    return;
  }
  if (instance === undefined) {
    instance = registerTrait(ctx, trait);
    page = instance.masks[pageId];
  }
  // Initialize before membership. Accessors own rollback of their storage and auxiliary state.
  if (definition.add !== noop) definition.add(ctx, eid, instance.store, params);
  if (page === EMPTY_MASK_PAGE) page = createMaskPage(instance.masks, pageId);
  page![slot] |= instance.bitflag;
  instance.version++;
  instance.reconcileMembership?.(ctx, entity, instance, 'add');
  emitTraitAdded(entity, instance, undefined);
}

/** Pairs are the only configs that are neither a trait nor a tuple. Kept out of line as the rare case. */
export function addPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair,
  traits: readonly ConfigurableTrait[] | undefined,
  offset: number,
  batch: AddBatch | undefined
) {
  if (isRelationPair(pair)) addRelationPair(ctx, entity, pair, batch);
  else if (traits !== undefined && pair.identifier[$internal].scope !== undefined) {
    addScopedIdentifierPair(ctx, entity, pair, traits, offset, batch);
  } else addIdentifierPair(ctx, entity, pair, batch);
}

/**
 * Apply a following parent pair before a name can claim a temporary root key. The name then
 * resolves in whatever scope the entity holds, even when the parent pair was skipped.
 */
function addScopedIdentifierPair(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair,
  traits: readonly ConfigurableTrait[],
  offset: number,
  batch: AddBatch | undefined
) {
  const scope = pair.identifier[$internal].scope!;
  for (let i = offset + 1; i < traits.length; i++) {
    const next = traits[i];
    if (isRelationPair(next) && next.relation === scope) {
      addRelationPair(ctx, entity, next, batch);
      break;
    }
  }
  addIdentifierPair(ctx, entity, pair, batch);
}

/** Set the value where the trait or pair is present and add it with the value where it is absent. */
export /* @inline */ function upsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  /* @cold */ if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  let instance: TraitInstance | undefined;
  const eid = getEntityId(entity);
  if (
    ctx.deferDepth === 0 &&
    typeof trait === 'function' &&
    (instance = getTraitInstance(ctx.traitInstances, trait)) !== undefined &&
    instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag
  ) {
    // Upsert takes no callback, so the value is written as given.
    trait[$internal].set(eid, instance.store, value);
    notifyTraitChanged(ctx, entity, instance);
  } else /* @cold */ {
    // Pairs and additions run out of line so the present trait write stays small enough to inline.
    // Inside a scope the whole upsert waits, since whether the trait is present is decided then.
    runCommand(ctx, applyUpsertTrait, entity, trait, value);
  }
}

/** The upsert as a command. Presence is checked when it applies, so the last upsert wins. */
export function applyUpsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  if (typeof trait === 'function') {
    const eid = getEntityId(entity);
    const pageId = eid >>> 10;
    const slot = (eid & 1023) << 2;
    let instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined && instance.masks[pageId][slot] & instance.bitflag) {
      trait[$internal].set(eid, instance.store, value);
      notifyTraitChanged(ctx, entity, instance);
    } else {
      const definition = trait[$internal];
      if (definition.kind === 'machine') /* @cold */ {
        addMachineTrait(ctx, entity, trait, value, [[trait, value]], undefined);
      } else {
        if (instance === undefined) instance = registerTrait(ctx, trait);
        if (definition.add !== noop) definition.add(ctx, eid, instance.store, value);
        setTraitMembershipAt(instance, pageId, slot);
        instance.reconcileMembership?.(ctx, entity, instance, 'add');
        emitTraitAdded(entity, instance, undefined);
      }
    }
  } else if (
    typeof trait.target === 'number' &&
    hasRelationToTarget(ctx, trait.relation, entity, trait.target)
  ) {
    setRelationPairRecord(ctx, entity, trait, value, true);
  } else {
    // The relation call validates the target and builds the pair that carries the value.
    addRelationPair(ctx, entity, trait.relation(trait.target!, value), undefined);
  }
}
