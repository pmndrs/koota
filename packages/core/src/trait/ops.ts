import { assertsEnabled } from '../build-flags';
import { beginRootDefer, deferCommand, endRootDefer, runCommand } from '../command/buffer';
import { assertAliveOrWorldDestroyed, assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import {
  addIdentifierPair,
  emitIdentifierRemoval,
  getIdentifierTarget,
  hasIdentifier,
  releaseIdentifierTrait,
} from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { addMachineTrait, emitMachineRemoval, removeMachineTrait } from '../machine/transitions';
import { resolveTargetQuery } from '../query/query';
import { reconcileGainedTraits } from '../query/reconciliation';
import { ensureQueryInstance } from '../query/registry';
import { batchQueryUpdates } from '../query/updates';
import {
  addRelationPair,
  emitPairRemoval,
  emitPairRemovals,
  getRelationPairRecord,
  releaseRelationPair,
  releaseRelationTargets,
  removeRelationPair,
  setRelationPairRecord,
} from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import {
  getFirstRelationTarget,
  getRelationTargets,
  hasRelationPair,
  hasRelationTargetInSet,
  hasRelationToTarget,
} from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { holdTraitAdded } from './add-batch';
import {
  emit,
  emitTraitAdded,
  notifyChanged,
  notifyChangeSubscribers,
  notifyTraitChanged,
} from './hooks';
import { createMaskPage, EMPTY_MASK_PAGE, REMOVED_WORD } from './mask-table';
import {
  assertTraitMembership,
  createTraitMembershipError,
  hasTraitMembership,
  setTraitMembershipAt,
} from './membership';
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
 * the batch and leaves its later phases to it. Settle then matches queries against the final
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

/** Settle queries, then deliver hooks in argument order. A hook that throws ends the delivery. */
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
        batchQueryUpdates(ctx, entity, settleQueries, batch, gainedStart, updateStart);
      } else settleQueries(ctx, entity, batch, gainedStart, updateStart);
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
function settleQueries(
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
  // One trait has no query to share, so it settles as a single add does.
  if (gainedEnd - gainedStart === 1) {
    gained[gainedStart].reconcileMembership!(ctx, entity, gained[gainedStart], 'add');
  } else if (gainedEnd !== gainedStart) {
    reconcileGainedTraits(ctx, entity, gained, gainedStart, gainedEnd);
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
 * phases run back to back, write, settle, notify. It takes the trait itself, so the common add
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

export /* @inline */ function removeTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  /* @cold */ if (assertsEnabled) {
    assertAliveOrWorldDestroyed(ctx, entity);
  }
  if (ctx.deferDepth !== 0) {
    // One trait is logged as it is. More are spread again so the caller's rest array never escapes.
    if (traits.length === 1) deferRemoveOneTrait(ctx, entity, traits[0]);
    else if (traits.length !== 0) deferRemoveTrait(ctx, entity, ...traits);
  } else {
    beginRootDefer(ctx);
    try {
      // The rest array is handed to no call, so a remove of one trait never allocates it.
      if (traits.length === 1) applyRemoveOne(ctx, entity, traits[0]);
      else applyRemoveRest(ctx, entity, ...traits);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/**
 * Removes several traits as one change. A removal notifies, writes then settles, and the notify
 * phase covers every trait named before the first is written, so each hook sees the entity
 * whole. A world that has had no remove subscriber has no one to tell, so there each trait
 * leaves on its own. The rest parameter keeps the caller's array local.
 */
export function applyRemoveRest(
  ctx: WorldContext,
  entity: Entity,
  ...traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (ctx.observedRemovals.length === 0) {
    for (let i = 0; i < traits.length; i++) applyRemoveOne(ctx, entity, traits[i]);
    return;
  }
  applyRemoveObserved(ctx, entity, traits);
}

/** Logs the removal of one trait, the common case, with no argument array. */
export function deferRemoveOneTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  deferCommand(ctx, applyRemoveOne, entity, trait, undefined);
}

/** Logs the removal of several traits. The rest parameter is the array the command keeps. */
export function deferRemoveTrait(
  ctx: WorldContext,
  entity: Entity,
  ...traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  deferCommand(ctx, applyRemoveBatch, entity, traits, undefined);
}

/** The deferred removal of several traits, from the array its command kept. */
function applyRemoveBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (ctx.observedRemovals.length === 0) {
    for (let i = 0; i < traits.length; i++) applyRemoveOne(ctx, entity, traits[i]);
    return;
  }
  applyRemoveObserved(ctx, entity, traits);
}

/** Notifies every named trait before writing any of them. A trait named twice is told once. */
function applyRemoveObserved(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    let seen = false;
    for (let j = 0; j < i; j++) {
      if (traits[j] === trait) {
        seen = true;
        break;
      }
    }
    if (!seen) emitNamedRemoval(ctx, entity, trait);
  }
  for (let i = 0; i < traits.length; i++) releaseNamedTrait(ctx, entity, traits[i]);
}

/** The notify phase for one trait named in a removal of several. */
function emitNamedRemoval(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (typeof trait !== 'function') {
    emitNamedPair(ctx, entity, trait);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag)) return;
  emitTraitRemoval(ctx, entity, instance);
}

function emitNamedPair(ctx: WorldContext, entity: Entity, pair: RelationPair | IdentifierPair) {
  if (isRelationPair(pair)) {
    emitPairRemoval(ctx, entity, pair);
  } else if (hasIdentifier(ctx, entity, pair)) {
    const instance = getTraitInstance(ctx.traitInstances, pair.identifier[$internal].trait);
    if (instance !== undefined) emitIdentifierRemoval(instance, entity);
  }
}

/** The write and settle phases for one trait named in a removal. The caller has told its subscribers. */
function releaseNamedTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (typeof trait !== 'function') {
    releaseNamedPair(ctx, entity, trait);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  const page = instance.masks[eid >>> 10];
  const slot = (eid & 1023) << 2;
  const mask = page[slot];
  const bitflag = instance.bitflag;
  if (!(mask & bitflag)) return;

  const traitCtx = (trait as Trait)[$internal];
  if (traitCtx.kind !== 'trait') {
    releaseSpecialTrait(ctx, entity, instance);
    return;
  }
  const remove = traitCtx.remove;
  if (remove !== noop) remove(eid, instance.store);
  page[slot] = mask & ~bitflag;
  page[slot + REMOVED_WORD] |= bitflag;
  instance.version++;
  const reconcile = instance.reconcileMembership;
  if (reconcile !== undefined) reconcile(ctx, entity, instance, 'remove');
}

function releaseNamedPair(ctx: WorldContext, entity: Entity, pair: RelationPair | IdentifierPair) {
  if (isRelationPair(pair)) {
    releaseRelationPair(ctx, entity, pair);
  } else if (hasIdentifier(ctx, entity, pair)) {
    const instance = getTraitInstance(ctx.traitInstances, pair.identifier[$internal].trait);
    if (instance !== undefined) releaseIdentifierTrait(ctx, entity, instance);
  }
}

/**
 * The notify phase of one trait leaving an entity that holds it, by remove or by destroy. A
 * relation tells of every pair and an identifier of its key.
 */
export function emitTraitRemoval(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const kind = instance.trait[$internal].kind;
  if (kind === 'trait') emit(instance.removeSubscriptions, entity);
  else if (kind === 'machine') emitMachineRemoval(ctx, entity, instance.trait);
  else if (kind === 'identifier') emitIdentifierRemoval(instance, entity);
  else emitPairRemovals(instance, entity);
}

/** A machine, an identifier and a relation each remove their own trait. The caller has told the subscribers. */
function releaseSpecialTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const trait = instance.trait;
  const traitCtx = trait[$internal];
  if (traitCtx.kind === 'machine') removeMachineTrait(ctx, entity, trait);
  else if (traitCtx.kind === 'identifier') releaseIdentifierTrait(ctx, entity, instance);
  else releaseRelationTargets(ctx, entity, trait, traitCtx.relation!);
}

function removeSpecialTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  emitTraitRemoval(ctx, entity, instance);
  releaseSpecialTrait(ctx, entity, instance);
}

function removePair(ctx: WorldContext, entity: Entity, pair: RelationPair | IdentifierPair) {
  if (isRelationPair(pair)) {
    removeRelationPair(ctx, entity, pair);
  } else if (hasIdentifier(ctx, entity, pair)) {
    applyRemoveOne(ctx, entity, pair.identifier[$internal].trait);
  }
}

/**
 * Removes one trait, identifier, or pair from a live entity inside the caller's defer scope. Its
 * three phases run in a row. It notifies, writes then settles.
 */
export function applyRemoveOne(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (typeof trait !== 'function') {
    removePair(ctx, entity, trait);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  const page = instance.masks[eid >>> 10];
  const slot = (eid & 1023) << 2;
  const mask = page[slot];
  const bitflag = instance.bitflag;
  if (!(mask & bitflag)) return;

  const traitCtx = (trait as Trait)[$internal];
  if (traitCtx.kind !== 'trait') {
    removeSpecialTrait(ctx, entity, instance);
    return;
  }
  emit(instance.removeSubscriptions, entity);
  const remove = traitCtx.remove;
  if (remove !== noop) remove(eid, instance.store);
  page[slot] = mask & ~bitflag;
  page[slot + REMOVED_WORD] |= bitflag;
  instance.version++;
  const reconcile = instance.reconcileMembership;
  if (reconcile !== undefined) reconcile(ctx, entity, instance, 'remove');
}

/** Validates entity liveness and trait membership before a plain trait write. */
export function assertSetTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  assertEntityAlive(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  const eid = getEntityId(entity);
  if (data === undefined || !(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) {
    throw createTraitMembershipError(entity, trait, true);
  }
}

export /* @inline */ function setTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any,
  triggerChanged?: boolean
) {
  if (typeof trait !== 'function') {
    return setRelationPairRecord(ctx, entity, trait, value, triggerChanged);
  }
  return setTraitRecord(ctx, entity, trait, value, triggerChanged);
}

export /* @inline */ function getTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  out?: Record<string, unknown>
) {
  if (typeof trait !== 'function') {
    return getRelationPairRecord(ctx, entity, trait, out);
  }
  return getTraitRecord(ctx, entity, trait, out);
}

export /* @inline */ function getTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  out: Record<string, unknown> | undefined
) {
  /* @cold */ if (assertsEnabled) assertEntityAlive(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return undefined;
  const eid = getEntityId(entity);
  if (!(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) return undefined;
  const traitCtx = trait[$internal];
  return out === undefined ? traitCtx.get(eid, data.store) : traitCtx.getInto(eid, data.store, out);
}

export /* @inline */ function setTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  value: any,
  triggerChanged?: boolean
) {
  /* @cold */ if (assertsEnabled) assertSetTrait(ctx, entity, trait);
  const data = getTraitInstance(ctx.traitInstances, trait)!;
  const eid = getEntityId(entity);
  if (typeof value === 'function') {
    value = resolveSetTraitCallback(ctx, entity, trait, value, data, eid);
  }
  trait[$internal].set(eid, data.store, value);
  data.version++;
  if (
    triggerChanged !== false &&
    (data.reconcileWrite !== undefined || data.changeSubscriptions.count)
  ) {
    notifyChangeSubscribers(ctx, entity, data);
  }
}

/**
 * The callback holds no defer scope, so a structural change it makes applies before the write.
 * Assertions validate the entity and its membership again. Keep callback work separate so
 * ordinary value writes can inline.
 */
export function resolveSetTraitCallback(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  callback: (previous: any) => any,
  data: TraitInstance,
  index: number
) {
  const value = callback(trait[$internal].get(index, data.store));
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
    // Trait removal retains the instance, so membership is read from the mask.
    if ((data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) {
      throw new Error(
        `Koota: [TRAIT_PRESENT] The trait was removed during its set callback. Wrap the set in world.defer to apply the removal after the write. Entity ${entity}, trait ${trait.id}.`
      );
    }
  }
  return value;
}

/** Publishes a change to a trait whose value was written in place, outside set. */
export function setTraitChanged(ctx: WorldContext, entity: Entity, trait: Trait) {
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
    assertTraitMembership(ctx, entity, trait);
  }
  notifyChanged(ctx, entity, trait);
}

export /* @inline */ function hasTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
): boolean {
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  if (typeof trait !== 'function') /* @cold */ {
    if (isIdentifierPair(trait)) return hasIdentifier(ctx, entity, trait);
    return hasEntityRelationPair(ctx, entity, trait);
  }
  // An identifier shares the id of its backing trait, so presence reads it directly.
  return hasTraitMembership(ctx, entity, trait as Trait);
}

/** The key an identifier gives the entity, or the first target of a relation. */
export /* @inline */ function getTraitTarget(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<any> | Identifier
) {
  if (isIdentifier(relation)) return getIdentifierTarget(ctx, entity, relation);
  return getFirstRelationTarget(ctx, relation, entity);
}

/** Every target of a relation, or the one key of an identifier as a list. */
export /* @inline */ function getTraitTargets(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<any> | Identifier
) {
  if (isIdentifier(relation)) {
    const target = getIdentifierTarget(ctx, entity, relation);
    return target === undefined ? [] : [target];
  }
  return getRelationTargets(ctx, relation, entity);
}

/**
 * Relation pairs including target queries. Kept out of line so the plain trait path
 * stays small, and kept thin so the optimizer can still inline the whole check.
 */
export function hasEntityRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair
): boolean {
  /* @cold */ if (pair.targetQuery) {
    if (!hasTraitMembership(ctx, entity, pair.relation[$internal].trait)) return false;
    const targetQuery = resolveTargetQuery(pair.targetQuery);
    // The entity's own targets are checked against the filter's members, so the cost follows
    // the targets of one entity and not every match of the filter.
    return hasRelationTargetInSet(
      ctx,
      pair.relation,
      entity,
      ensureQueryInstance(ctx, targetQuery).entities
    );
  }
  return hasRelationPair(ctx, entity, pair);
}
