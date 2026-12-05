import {
  addEntityTrait,
  addTableTrait,
  addTraitToEntity,
  dropRegainedRemnant,
  moveEntity,
  placeTraits,
  NONE,
  removeEntityTrait,
  removeTableTrait,
  removeTraitFromEntity,
} from '../archetype/move';
import { assertsEnabled } from '../build-flags';
import { beginRootDefer, deferCommand, endRootDefer, runCommand } from '../command/buffer';
import { assertAliveOrWorldDestroyed, assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import {
  addIdentifierPair,
  getIdentifierTarget,
  hasIdentifier,
  releaseIdentifierTrait,
} from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { addMachineTrait, removeMachineTrait } from '../machine/transitions';
import { resolveTargetQuery } from '../query/query';
import { reconcileGainedTraits } from '../query/reconciliation';
import { ensureQueryInstance } from '../query/registry';
import { holdsEntity } from '../query/sources';
import { batchQueryUpdates } from '../query/updates';
import {
  addRelationPair,
  getRelationPairRecord,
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
import type { WorldContext } from '../world/types';
import { getEntityContext, sharedPageOwners } from '../entity/page-allocator';
import { holdTraitAdded, returnLists, startList } from './add-batch';
import { emit, emitTraitAdded, notifyChanged, notifyTraitChanged } from './hooks';
import { storageHook } from './storage-hook';
import {
  assertTraitMembership,
  createTraitMembershipError,
  hasTraitMembership,
  holdsTrait,
} from './membership';
import { getTraitInstance, registerTrait } from './registry';
import type { AddBatch, ConfigurableTrait, Trait, TraitInstance } from './types';

export /* @inline */ function addTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
) {
  if (assertsEnabled) {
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
  deferCommand(ctx, applyAddOne, entity, config, undefined);
}

/** Logs the add of several traits. The rest parameter is the array the command keeps. */
export function deferAddTrait(ctx: WorldContext, entity: Entity, ...traits: ConfigurableTrait[]) {
  deferCommand(ctx, applyAddTrait, entity, traits, undefined);
}

/**
 * Adds several traits. The rest parameter is an array of its own, so the caller's rest array is
 * never handed over.
 */
export function applyAddRest(ctx: WorldContext, entity: Entity, ...traits: ConfigurableTrait[]) {
  applyAddSeveral(ctx, entity, traits);
}

/** Adds traits to a live entity inside the caller's defer scope. */
export function applyAddTrait(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  if (traits.length === 1) applyAddOne(ctx, entity, traits[0]);
  else applyAddSeveral(ctx, entity, traits);
}

/**
 * One trait is one edge of the entity's archetype. It takes the trait itself, so the common add
 * needs no argument array, and it is the command a deferred add of one trait logs.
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
    addPair(ctx, entity, config, [config], 0, undefined);
    return;
  }
  // One instance load serves the membership check, registration and the add.
  const eid = getEntityId(entity);
  let instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance !== undefined && holdsTrait(ctx, eid, instance)) return;
  if (trait[$internal].kind === 'machine') {
    addMachineTrait(ctx, entity, trait, params, [config], undefined);
    return;
  }
  if (instance === undefined) instance = registerTrait(ctx, trait);
  addTraitToEntity(ctx, entity, instance, params);
}

/**
 * Adds several traits as one change. Plain traits alone are one move, which places them, tells
 * the queries once and then runs the hooks. A pair, an identifier or a machine state is written
 * by its own domain, so the first of them makes the rest of the add a batch.
 */
function applyAddSeveral(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  const eid = getEntityId(entity);
  const batch = ctx.addBatch;
  // A row moves once, so every value is gathered before anything is stored.
  let added: TraitInstance[] | undefined;
  let values: unknown[] | undefined;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait | undefined;
    let params: Record<string, any> | undefined;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      trait = config[0];
      params = config[1];
    }
    if (trait === undefined || trait[$internal].kind === 'machine') {
      applyAddBatch(ctx, entity, traits, i, added, values);
      return;
    }
    const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
    // A trait the entity holds or an earlier config adds is skipped.
    if (holdsTrait(ctx, eid, instance) || (added !== undefined && added.includes(instance))) {
      continue;
    }
    if (added === undefined) {
      added = startList(batch.traits, instance);
      values = startList(batch.values, params);
      batch.traits = batch.values = undefined;
    } else {
      added.push(instance);
      values!.push(params);
    }
  }
  if (added !== undefined) {
    moveEntity(ctx, entity, added, values!, NONE);
    returnLists(batch, added, values!);
  }
}

/**
 * The rest of an add from its first pair, identifier or machine state on, in three phases. Write
 * puts every argument in place. Plain traits that follow one another are placed in one move, and
 * the others are written by their own domains, which take the batch and leave their later phases
 * to it. Settle then matches queries against the final state, and notify runs hooks in argument
 * order. The plain traits gathered before the first of the others come along.
 */
function applyAddBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  from: number,
  added: TraitInstance[] | undefined,
  values: unknown[] | undefined
) {
  const batch = ctx.addBatch;
  // A spawn inside a hook adds while another add is still publishing. Each add works above the
  // marks it found and returns to them.
  const gainedStart = batch.gainedCount;
  const flippedStart = batch.flippedCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  const eid = getEntityId(entity);
  try {
    for (let i = from; i < traits.length; i++) {
      const config = traits[i];
      let trait: Trait | undefined;
      let params: Record<string, any> | undefined;
      if (typeof config === 'function') trait = config as Trait;
      else if (Array.isArray(config)) {
        trait = config[0];
        params = config[1];
      }
      if (trait === undefined || trait[$internal].kind === 'machine') {
        if (added !== undefined) {
          placeGained(ctx, entity, batch, added, values!);
          added = values = undefined;
        }
        if (trait === undefined) {
          addPair(ctx, entity, config as RelationPair | IdentifierPair, traits, i, batch);
        } else if (!hasTraitMembership(ctx, entity, trait)) {
          addMachineTrait(ctx, entity, trait, params, traits, batch);
        }
        continue;
      }
      const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
      if (holdsTrait(ctx, eid, instance) || (added !== undefined && added.includes(instance))) {
        continue;
      }
      if (added === undefined) {
        added = startList(batch.traits, instance);
        values = startList(batch.values, params);
        batch.traits = batch.values = undefined;
      } else {
        added.push(instance);
        values!.push(params);
      }
    }
    if (added !== undefined) placeGained(ctx, entity, batch, added, values!);
  } finally {
    // An argument that fails leaves the ones before it added, so they still publish.
    publishAddBatch(ctx, entity, batch, gainedStart, flippedStart, updateStart, hookStart);
  }
}

/** The write phase of plain traits in a batch. They settle and notify with the rest of it. */
function placeGained(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  added: TraitInstance[],
  values: unknown[]
) {
  placeTraits(ctx, entity, added, values);
  for (let i = 0; i < added.length; i++) {
    batch.gained[batch.gainedCount++] = added[i];
    holdTraitAdded(batch, added[i], undefined);
  }
  returnLists(batch, added, values);
}

/** Settle queries, then deliver hooks in argument order. A hook that throws ends the delivery. */
function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  flippedStart: number,
  updateStart: number,
  hookStart: number
) {
  try {
    if (batch.gainedCount !== gainedStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, settleQueries, batch, gainedStart, flippedStart, updateStart);
      } else settleQueries(ctx, entity, batch, gainedStart, flippedStart, updateStart);
    }
    if (ctx.remnantTraits.length !== 0) /* @cold */ {
      for (let i = gainedStart; i < batch.gainedCount; i++) {
        dropRegainedRemnant(ctx, entity, batch.gained[i]);
      }
    }
    runHeldCalls(ctx, entity, batch.hooks, hookStart, batch.hookCount);
  } finally {
    batch.gainedCount = gainedStart;
    batch.flippedCount = flippedStart;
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
  flippedStart: number,
  updateStart: number
) {
  runHeldCalls(ctx, entity, batch.updates, updateStart, batch.updateCount);
  reconcileGainedTraits(ctx, entity, batch, gainedStart, flippedStart);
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

/**
 * The whole add of one plain trait to an entity, written once for each storage. An entity method
 * calls the one its trait carries with nothing decided before. The steps a trait stored by
 * entity id takes are then compiled from what such traits have done and never from what table
 * traits did, whatever else the program has run and whichever storage the trait was in before.
 */
export function attachEntityTrait(entity: Entity, config: ConfigurableTrait) {
  const ctx = getEntityContext(entity);
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyAttachEntityTrait, entity, config, undefined);
    return;
  }
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  const eid = getEntityId(entity);
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) return;
  beginRootDefer(ctx);
  try {
    addEntityTrait(ctx, entity, instance, bare ? undefined : (config as [Trait, unknown])[1]);
  } finally {
    endRootDefer(ctx);
  }
}

export function attachTableTrait(entity: Entity, config: ConfigurableTrait) {
  const ctx = getEntityContext(entity);
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyAttachTableTrait, entity, config, undefined);
    return;
  }
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  if (holdsTrait(ctx, getEntityId(entity), instance)) return;
  beginRootDefer(ctx);
  try {
    addTableTrait(ctx, entity, instance, bare ? undefined : (config as [Trait, unknown])[1]);
  } finally {
    endRootDefer(ctx);
  }
}

/** The whole remove of one plain trait, for each storage, as above. */
export function detachEntityTrait(entity: Entity, trait: Trait) {
  const eid = getEntityId(entity);
  const ctx = sharedPageOwners[eid >>> 10];
  // A released page has no owner. Its world was destroyed, so nothing is left to remove.
  if (ctx === null) return;
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyDetachEntityTrait, entity, trait, undefined);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) return;
  beginRootDefer(ctx);
  try {
    emit(instance.removeSubscriptions, entity);
    removeEntityTrait(ctx, entity, instance);
  } finally {
    endRootDefer(ctx);
  }
}

export function detachTableTrait(entity: Entity, trait: Trait) {
  const eid = getEntityId(entity);
  const ctx = sharedPageOwners[eid >>> 10];
  if (ctx === null) return;
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyDetachTableTrait, entity, trait, undefined);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined || !holdsTrait(ctx, eid, instance)) return;
  beginRootDefer(ctx);
  try {
    emit(instance.removeSubscriptions, entity);
    removeTableTrait(ctx, entity, instance);
  } finally {
    endRootDefer(ctx);
  }
}

/**
 * The same add and remove as commands, which is what an entity method logs inside a defer scope.
 * Each storage has its own here too, so a deferred change to a trait stored by entity id is
 * compiled from what such traits have done. A command applies after it was logged. If its trait
 * has left the storage by then, or stopped being a plain trait, the shared add or remove
 * applies it.
 */
function applyAttachEntityTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  if (trait[$internal].attach !== attachEntityTrait) {
    applyAddOne(ctx, entity, config);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  const eid = getEntityId(entity);
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) return;
  addEntityTrait(ctx, entity, instance, bare ? undefined : (config as [Trait, unknown])[1]);
}

function applyAttachTableTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  if (trait[$internal].attach !== attachTableTrait) {
    applyAddOne(ctx, entity, config);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  if (holdsTrait(ctx, getEntityId(entity), instance)) return;
  addTableTrait(ctx, entity, instance, bare ? undefined : (config as [Trait, unknown])[1]);
}

function applyDetachEntityTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  if (trait[$internal].detach !== detachEntityTrait) {
    removeOneTrait(ctx, entity, trait);
    return;
  }
  const eid = getEntityId(entity);
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) return;
  emit(instance.removeSubscriptions, entity);
  removeEntityTrait(ctx, entity, instance);
}

function applyDetachTableTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  if (trait[$internal].detach !== detachTableTrait) {
    removeOneTrait(ctx, entity, trait);
    return;
  }
  if (!holdsTrait(ctx, getEntityId(entity), instance)) return;
  emit(instance.removeSubscriptions, entity);
  removeTableTrait(ctx, entity, instance);
}

storageHook.table = { attach: attachTableTrait, detach: detachTableTrait };
storageHook.entity = { attach: attachEntityTrait, detach: detachEntityTrait };

/** Pairs are the only configs that are neither a trait nor a tuple. Kept out of line as the rare case. */
export function addPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair,
  traits: ConfigurableTrait[],
  offset: number,
  batch: AddBatch | undefined
) {
  if (isRelationPair(pair)) addRelationPair(ctx, entity, pair, batch);
  else if (pair.identifier[$internal].scope !== undefined) {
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
  traits: ConfigurableTrait[],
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
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  if (ctx.deferDepth === 0 && typeof trait === 'function' && hasTraitMembership(ctx, entity, trait)) {
    // Upsert takes no callback, so the value is written as given.
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    trait[$internal].set(ctx, getEntityId(entity), instance.store, value);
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
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined && hasTraitMembership(ctx, entity, trait)) {
      trait[$internal].set(ctx, getEntityId(entity), instance.store, value);
      notifyTraitChanged(ctx, entity, instance);
    } else {
      applyAddOne(ctx, entity, [trait, value]);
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

export function removeTrait(
  ctx: WorldContext,
  entity: Entity,
  ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (assertsEnabled) {
    assertAliveOrWorldDestroyed(ctx, entity);
  }
  if (ctx.deferDepth !== 0) {
    // Spread again so the command gets an array of its own and the rest array never escapes. A
    // single trait path like the one in addTrait does not fit the inline budget of this function.
    deferRemoveTrait(ctx, entity, ...traits);
  } else {
    beginRootDefer(ctx);
    try {
      applyRemoveTrait(ctx, entity, traits);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/** Logs the removal. The rest parameter is the array the command keeps. */
function deferRemoveTrait(
  ctx: WorldContext,
  entity: Entity,
  ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  deferCommand(ctx, applyRemoveTrait, entity, traits, undefined);
}

/** Removes traits from a live entity inside the caller's defer scope. */
/* @inline */ function applyRemoveTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];

    if (typeof trait !== 'function') /* @cold */ {
      if (isRelationPair(trait)) {
        removeRelationPair(ctx, entity, trait);
      } else if (hasIdentifier(ctx, entity, trait)) {
        removeOneTrait(ctx, entity, trait.identifier[$internal].trait);
      }
    } else if (isIdentifier(trait)) /* @cold */ {
      removeOneTrait(ctx, entity, trait[$internal].trait);
    } else {
      removeOneTrait(ctx, entity, trait);
    }
  }
}

/** The caller must establish entity liveness before removing a trait. */
export function removeOneTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  // One instance load serves the membership check and the removal.
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (!holdsTrait(ctx, eid, instance)) return;

  const traitCtx = trait[$internal];
  if (traitCtx.kind !== 'trait') /* @cold */ {
    if (traitCtx.kind === 'machine') {
      removeMachineTrait(ctx, entity, trait);
    } else if (traitCtx.kind === 'identifier') {
      releaseIdentifierTrait(ctx, entity, instance);
    } else {
      releaseRelationTargets(ctx, entity, trait, traitCtx.relation!);
    }
    return;
  }
  removeTraitFromEntity(ctx, entity, instance);
}

export /* @inline */ function setTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any,
  triggerChanged: boolean
) {
  /* @cold */ if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  if (isRelationPair(trait)) /* @cold */ {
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
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  /* @cold */ if (isRelationPair(trait)) {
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
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return undefined;
  const index = getEntityId(entity);
  // A table trait's accessor finds the row and answers undefined when the entity lacks the trait.
  if (!data.splits && (data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) {
    return undefined;
  }
  const traitCtx = trait[$internal];
  return out === undefined
    ? traitCtx.get(ctx, index, data.store)
    : traitCtx.getInto(ctx, index, data.store, out);
}

export /* @inline */ function setTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  value: any,
  triggerChanged: boolean
) {
  const data = getTraitInstance(ctx.traitInstances, trait)!;
  const index = getEntityId(entity);

  if (assertsEnabled && (data === undefined || !holdsTrait(ctx, index, data))) {
    throw createTraitMembershipError(entity, trait, true);
  }

  const traitCtx = trait[$internal];
  const store = data.store;

  if (typeof value === 'function') {
    value = resolveSetTraitCallback(ctx, entity, trait, value, data, index);
  }

  traitCtx.set(ctx, index, store, value);
  if (triggerChanged) {
    notifyTraitChanged(ctx, entity, data);
  } else data.version++;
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
  const value = callback(trait[$internal].get(ctx, index, data.store));
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
    // Trait removal retains the instance, so membership is read again.
    if (!holdsTrait(ctx, index, data)) {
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
    const members = ensureQueryInstance(ctx, targetQuery);
    return hasRelationTargetInSet(ctx, pair.relation, entity, {
      has: (target) => holdsEntity(ctx, members, target as Entity),
    });
  }
  return hasRelationPair(ctx, entity, pair);
}
