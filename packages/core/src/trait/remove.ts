import { assertsEnabled } from '../build-flags';
import { beginRootDefer, deferCommand, endRootDefer } from '../command/buffer';
import { assertAliveOrWorldDestroyed } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { hasIdentifier } from '../identifier/lookup';
import { emitIdentifierRemoval, releaseIdentifierTrait } from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { emitMachineRemoval, removeMachineTrait } from '../machine/transitions';
import {
  emitPairRemoval,
  emitPairRemovals,
  releaseRelationPair,
  releaseRelationTargets,
  removeRelationPair,
} from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { REMOVED_WORD } from './mask-table';
import { getTraitInstance } from './registry';
import type { Trait, TraitInstance } from './types';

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
 * Removes several traits as one change. A removal notifies, writes then reconciles, and the notify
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

/** The write and reconcile phases for one trait named in a removal. The caller has told its subscribers. */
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
  if (kind === 'trait') emit(instance.removeHook, entity);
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
 * three phases run in a row. It notifies, writes then reconciles.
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
  emit(instance.removeHook, entity);
  const remove = traitCtx.remove;
  if (remove !== noop) remove(eid, instance.store);
  page[slot] = mask & ~bitflag;
  page[slot + REMOVED_WORD] |= bitflag;
  instance.version++;
  const reconcile = instance.reconcileMembership;
  if (reconcile !== undefined) reconcile(ctx, entity, instance, 'remove');
}
