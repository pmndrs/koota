import { removeEntityTrait, removeTableTrait, removeTraitFromEntity } from '../archetype/move';
import { assertsEnabled } from '../build-flags';
import { publishBatch } from '../command/batch';
import { beginRootDefer, deferCommand, endRootDefer } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { assertAliveOrWorldDestroyed } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { hasIdentifier } from '../identifier/lookup';
import { emitIdentifierRemoval, releaseIdentifierTrait } from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { emitMachineRemoval, removeMachineTrait } from '../machine/transitions';
import { reconcileBatch } from '../query/reconciliation';
import {
  emitPairRemoval,
  emitPairRemovals,
  releaseRelationPair,
  releaseRelationTargets,
  removeRelationPair,
} from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import type { WorldContext } from '../world/types';
import { holdsTrait } from './membership';
import { getTraitInstance } from './registry';
import { storageHook } from './storage-hook';
import type { Trait, TraitInstance } from './types';

export /* @inline */ function removeTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (assertsEnabled) {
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
 * Removes several traits as one change. A removal notifies, writes then reconciles, and the notify
 * phase covers every trait named before the first is written, so each hook sees the entity
 * whole. The rest parameter keeps the caller's array local.
 */
export function applyRemoveRest(
  ctx: WorldContext,
  entity: Entity,
  ...traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  applyRemoveSeveral(ctx, entity, traits);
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
  deferCommand(ctx, applyRemoveSeveral, entity, traits, undefined);
}

/**
 * Removes several traits from a live entity inside the caller's defer scope. A world that has had
 * no remove subscriber has no one to tell, so there each trait leaves on its own. Otherwise every
 * named trait notifies before any is written, and a trait named twice is told once.
 */
function applyRemoveSeveral(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (ctx.observedRemovals.length === 0) {
    for (let i = 0; i < traits.length; i++) applyRemoveOne(ctx, entity, traits[i]);
    return;
  }
  for (let i = 0; i < traits.length; i++) {
    if (traits.indexOf(traits[i]) === i) emitNamedRemoval(ctx, entity, traits[i]);
  }
  const batch = ctx.writeBatch;
  const traitStart = batch.traitCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  try {
    for (let i = 0; i < traits.length; i++) releaseNamedTrait(ctx, entity, traits[i], batch);
  } finally {
    // An argument that fails leaves the ones before it removed, so they still publish.
    publishBatch(ctx, entity, batch, traitStart, updateStart, hookStart, reconcileBatch);
  }
}

/** The notify phase for one trait named in a removal of several. */
function emitNamedRemoval(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (typeof trait !== 'function') {
    if (isRelationPair(trait)) emitPairRemoval(ctx, entity, trait);
    else if (hasIdentifier(ctx, entity, trait)) {
      const instance = getTraitInstance(ctx.traitInstances, trait.identifier[$internal].trait);
      if (instance !== undefined) emitIdentifierRemoval(instance, entity);
    }
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined || !holdsTrait(ctx, getEntityId(entity), instance)) return;
  emitTraitRemoval(ctx, entity, instance);
}

/** The write and reconcile phases for one trait named in a removal. The caller has told its subscribers. */
function releaseNamedTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair,
  batch: WriteBatch
) {
  if (typeof trait !== 'function') {
    if (isRelationPair(trait)) releaseRelationPair(ctx, entity, trait);
    else if (hasIdentifier(ctx, entity, trait)) {
      const instance = getTraitInstance(ctx.traitInstances, trait.identifier[$internal].trait);
      if (instance !== undefined) releaseIdentifierTrait(ctx, entity, instance);
    }
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined || !holdsTrait(ctx, getEntityId(entity), instance)) return;
  if (instance.trait[$internal].kind !== 'trait') releaseSpecialTrait(ctx, entity, instance);
  else if (instance.splits) removeTableTrait(ctx, entity, instance);
  else removeEntityTrait(ctx, entity, instance);
}

/**
 * The notify phase of one trait leaving an entity that holds it, by remove or by destroy. A
 * relation tells of every pair and an identifier of its key.
 */
export function emitTraitRemoval(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const kind = instance.trait[$internal].kind;
  if (kind === 'trait') emit(instance.removeHook, entity);
  else if (kind === 'machine') emitMachineRemoval(ctx, entity, instance.trait);
  else if (kind === 'identifier') emitIdentifierRemoval(instance, entity);
  else emitPairRemovals(instance, entity);
}

/**
 * A machine, an identifier and a relation each remove their own trait. The caller has told the
 * subscribers. Each takes the batch of a removal of several, or none for a removal on its own.
 */
function releaseSpecialTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  batch: WriteBatch | undefined
) {
  const trait = instance.trait;
  const traitCtx = trait[$internal];
  if (traitCtx.kind === 'machine') removeMachineTrait(ctx, entity, trait, false, batch);
  else if (traitCtx.kind === 'identifier') releaseIdentifierTrait(ctx, entity, instance, batch);
  else releaseRelationTargets(ctx, entity, trait, traitCtx.relation!, batch);
}

/**
 * Removes one trait, identifier, or pair from a live entity inside the caller's defer scope. Its
 * three phases run in a row. It notifies, writes then reconciles.
 */
export function applyRemoveOne(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (typeof trait !== 'function') /* @cold */ {
    if (isRelationPair(trait)) removeRelationPair(ctx, entity, trait);
    else if (hasIdentifier(ctx, entity, trait)) {
      applyRemoveOne(ctx, entity, trait.identifier[$internal].trait);
    }
    return;
  }
  // One instance load serves the membership check and the removal. An identifier shares the id
  // of its trait, so it finds that trait's instance.
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined || !holdsTrait(ctx, getEntityId(entity), instance)) return;
  if (instance.trait[$internal].kind !== 'trait') /* @cold */ {
    emitTraitRemoval(ctx, entity, instance);
    releaseSpecialTrait(ctx, entity, instance);
    return;
  }
  removeTraitFromEntity(ctx, entity, instance);
}

/**
 * The whole remove of one plain trait from an entity, written once for each storage. An entity
 * method calls the one its trait carries with nothing decided before, as it does for an add.
 */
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
    emit(instance.removeHook, entity);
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
    emit(instance.removeHook, entity);
    removeTableTrait(ctx, entity, instance);
  } finally {
    endRootDefer(ctx);
  }
}

/**
 * The same remove as a command, which is what an entity method logs inside a defer scope. If its
 * trait has left the storage by the time it applies, or stopped being a plain trait, the shared
 * remove applies it.
 */
function applyDetachEntityTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  if (trait[$internal].detach !== detachEntityTrait) {
    applyRemoveOne(ctx, entity, trait);
    return;
  }
  const eid = getEntityId(entity);
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) return;
  emit(instance.removeHook, entity);
  removeEntityTrait(ctx, entity, instance);
}

function applyDetachTableTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  if (trait[$internal].detach !== detachTableTrait) {
    applyRemoveOne(ctx, entity, trait);
    return;
  }
  if (!holdsTrait(ctx, getEntityId(entity), instance)) return;
  emit(instance.removeHook, entity);
  removeTableTrait(ctx, entity, instance);
}

storageHook.table.detach = detachTableTrait;
storageHook.entity.detach = detachEntityTrait;
