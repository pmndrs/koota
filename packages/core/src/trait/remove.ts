import { isTraitQuiet } from '../archetype/graph';
import { unmarkRow } from '../archetype/marks';
import {
  dropTraits,
  moveArchetypeEntities,
  moveEntity,
  NONE,
  removeEntityTrait,
  removeSparseTraits,
  removeTableTrait,
  removeTraitFromEntity,
} from '../archetype/move';
import { readArchetypeId } from '../archetype/row-pages';
import type { Archetype } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { publishBatch, returnTraitList, startList } from '../command/batch';
import { beginRootDefer, deferCommand, endRootDefer, settleWorld } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { assertAliveOrWorldDestroyed, isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { hasIdentifier } from '../identifier/lookup';
import { emitIdentifierRemoval, releaseIdentifierTrait } from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { reconcileBatch } from '../query/reconciliation';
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
import { dropEntityMembership, holdsTrait } from './membership';
import { getTraitInstance } from './registry';
import type { Trait, TraitInstance } from './types';

export function removeOneTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
) {
  if (assertsEnabled) assertAliveOrWorldDestroyed(ctx, entity);
  if (ctx.deferDepth !== 0) {
    if (typeof trait === 'function' && (trait as Trait)[$internal].kind === 'trait') {
      deferCommand(ctx, applyDetachTrait, entity, trait, undefined);
    } else {
      deferRemoveOneTrait(ctx, entity, trait);
    }
    return;
  }
  if (!ctx.unsettled && typeof trait === 'function') {
    const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
    if (instance === undefined) return;
    if (instance.trait[$internal].kind === 'trait' && isTraitQuiet(instance)) {
      const eid = getEntityId(entity);
      if (instance.splits) {
        if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true) {
          removeTableTrait(ctx, entity, instance);
          if (ctx.unsettled) settleWorld(ctx);
        }
      } else if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) {
        const remove = instance.trait[$internal].remove;
        if (remove !== noop) remove(eid, instance.store);
        dropEntityMembership(eid, instance);
      }
      return;
    }
  }
  beginRootDefer(ctx);
  try {
    applyRemoveOne(ctx, entity, trait);
  } finally {
    endRootDefer(ctx);
  }
}

/**
 * The removal of traits from every entity of some archetypes at once. It applies under the
 * conditions of the quiet removal of one trait, held for all of them: nothing is waiting to
 * settle and each trait is a plain one nobody listens to. Then the entities of each archetype
 * lose the traits in one move. Returns false, having changed nothing, when any of that does not
 * hold.
 */
export function removeTraitsFromArchetypes(
  ctx: WorldContext,
  archetypes: Archetype[],
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
): boolean {
  if (ctx.deferDepth !== 0 || ctx.unsettled || ctx.archetypes.leaving !== undefined) return false;
  const batch = ctx.writeBatch;
  let removed: TraitInstance[] | undefined;
  let quiet = true;
  for (let i = 0; i < traits.length && quiet; i++) {
    const trait = traits[i];
    if (typeof trait !== 'function' || (trait as Trait)[$internal].kind !== 'trait') {
      quiet = false;
      continue;
    }
    // A trait the world has never seen is held by no entity.
    const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
    if (instance === undefined) continue;
    if (!isTraitQuiet(instance)) quiet = false;
    else if (removed === undefined) {
      removed = startList(batch.lentTraits, instance);
      batch.lentTraits = undefined;
    } else if (!removed.includes(instance)) removed.push(instance);
  }
  if (removed === undefined) return quiet;
  if (quiet) moveArchetypeEntities(ctx, archetypes, NONE, NONE, removed);
  returnTraitList(batch, removed);
  // A removal can ask for a review, which waits for the world to be at rest.
  if (ctx.unsettled) settleWorld(ctx);
  return quiet;
}

/** Removes traits from each entity of a list the caller owns, in its order. The list waits as one command. */
export function removeTraitsFromEntities(
  ctx: WorldContext,
  entities: Entity[],
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (entities.length === 0 || traits.length === 0) return;
  deferCommand(ctx, applyRemoveFromEntities, ctx.worldEntity!, entities, traits);
  if (ctx.deferDepth === 0) settleWorld(ctx);
}

/**
 * The removal from a list as a command. It names the world entity, which lives as long as the
 * world. An entity that died while the list waited is passed over. One that throws does not stop
 * the rest and the first error is rethrown at the end.
 */
function applyRemoveFromEntities(
  ctx: WorldContext,
  _world: Entity,
  entities: Entity[],
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  let failure: { error: unknown } | undefined;
  for (let i = 0; i < entities.length; i++) {
    if (!isEntityAlive(ctx.entityIndex, entities[i])) continue;
    try {
      if (traits.length === 1) applyRemoveOne(ctx, entities[i], traits[0]);
      else applyRemoveSeveral(ctx, entities[i], traits);
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

/** Removes several traits from an array already owned by the entry point. */
export function removeManyTraits(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (assertsEnabled) assertAliveOrWorldDestroyed(ctx, entity);
  if (ctx.deferDepth !== 0) {
    if (traits.length !== 0) deferCommand(ctx, applyRemoveSeveral, entity, traits, undefined);
    return;
  }
  beginRootDefer(ctx);
  try {
    applyRemoveSeveral(ctx, entity, traits);
  } finally {
    endRootDefer(ctx);
  }
}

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
 * Removes several traits from a live entity inside the caller's defer scope. Plain traits alone
 * leave in one move, so their remove hooks all run while the entity is whole and the row moves
 * once. A pair, an identifier or a machine is released by its own domain, so the first of them
 * makes the removal a batch.
 */
function applyRemoveSeveral(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const batch = ctx.writeBatch;
  let removed: TraitInstance[] | undefined;
  let hasTable = false;
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    if (typeof trait !== 'function' || (trait as Trait)[$internal].kind !== 'trait') {
      if (removed !== undefined) returnTraitList(batch, removed);
      applyRemoveBatch(ctx, entity, traits);
      return;
    }
    const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
    if (instance === undefined) continue;
    const held = instance.splits
      ? instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true
      : (instance.masks[pageId][slot] & instance.bitflag) !== 0;
    if (!held || (removed !== undefined && removed.includes(instance))) {
      continue;
    }
    if (instance.splits) hasTable = true;
    if (removed === undefined) {
      removed = startList(batch.lentTraits, instance);
      batch.lentTraits = undefined;
    } else {
      removed.push(instance);
    }
  }
  if (removed !== undefined) {
    if (hasTable) moveEntity(ctx, entity, NONE, NONE, removed);
    else removeSparseTraits(ctx, entity, eid, removed);
    returnTraitList(batch, removed);
  }
}

/**
 * A removal that names a pair, an identifier or a machine, each of which removes its own state.
 * It runs as one batch. Every named trait notifies before any is written, and a trait named twice
 * is told once. Each domain then writes its part and takes the batch, the plain traits leave in
 * one move, and the queries are matched once against what the entity keeps.
 */
function applyRemoveBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  // A world that has had no remove subscriber has no one to tell.
  if (ctx.observedRemovals.length !== 0) {
    for (let i = 0; i < traits.length; i++) {
      if (traits.indexOf(traits[i]) === i) emitNamedRemoval(ctx, entity, traits[i]);
    }
  }
  const batch = ctx.writeBatch;
  // A command made inside a hook runs while another batch is still publishing. Each works above
  // the marks it found and returns to them.
  const traitStart = batch.traitCount;
  const flippedStart = batch.flippedCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  const eid = getEntityId(entity);
  let removed: TraitInstance[] | undefined;
  try {
    for (let i = 0; i < traits.length; i++) {
      const trait = traits[i];
      if (typeof trait !== 'function' || (trait as Trait)[$internal].kind !== 'trait') {
        releaseNamedTrait(ctx, entity, trait, batch);
        continue;
      }
      const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
      if (
        instance === undefined ||
        !holdsTrait(ctx, eid, instance) ||
        (removed !== undefined && removed.includes(instance))
      ) {
        continue;
      }
      if (removed === undefined) {
        removed = startList(batch.lentTraits, instance);
        batch.lentTraits = undefined;
      } else {
        removed.push(instance);
      }
    }
    if (removed !== undefined) {
      dropTraits(ctx, entity, removed);
      for (let i = 0; i < removed.length; i++) batch.traits[batch.traitCount++] = removed[i];
    }
  } finally {
    if (removed !== undefined) returnTraitList(batch, removed);
    // An argument that fails leaves the ones before it removed, so they still publish.
    publishBatch(
      ctx,
      entity,
      batch,
      traitStart,
      flippedStart,
      updateStart,
      hookStart,
      reconcileBatch
    );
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

/**
 * The write phase for a pair, an identifier or a machine named in a removal of several. The
 * caller has told its subscribers.
 */
function releaseNamedTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair,
  batch: WriteBatch
) {
  if (typeof trait !== 'function') {
    if (isRelationPair(trait)) releaseRelationPair(ctx, entity, trait, batch);
    else if (hasIdentifier(ctx, entity, trait)) {
      const instance = getTraitInstance(ctx.traitInstances, trait.identifier[$internal].trait);
      if (instance !== undefined) releaseIdentifierTrait(ctx, entity, instance, batch);
    }
    return;
  }
  // An identifier shares the id of its trait, so it finds that trait's instance.
  const instance = getTraitInstance(ctx.traitInstances, trait as Trait);
  if (instance === undefined || !holdsTrait(ctx, getEntityId(entity), instance)) return;
  releaseSpecialTrait(ctx, entity, instance, batch);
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
 * subscribers. Part of a removal of several, each takes that batch.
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
    releaseSpecialTrait(ctx, entity, instance, undefined);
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
  const pageIndex = eid >>> 10;
  const ctx = sharedPageOwners[pageIndex];
  // A released page has no owner. Its world was destroyed, so nothing is left to remove.
  if (ctx === null) return;
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyDetachTrait, entity, trait, undefined);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  const page = instance.masks[pageIndex];
  const slot = (eid << 22) >>> 20;
  const mask = page[slot];
  const bit = instance.bitflag;
  if ((mask & bit) === 0) return;
  if (!ctx.unsettled && instance.quiet) {
    const remove = trait[$internal].remove;
    if (remove !== noop) remove(eid, instance.store);
    page[slot] = mask & ~bit;
    instance.membership++;
    const marks = instance.marks;
    if (marks !== null) unmarkRow(marks, eid);
    instance.version++;
    return;
  }
  detachEntityTraitSlow(ctx, entity, instance);
}

function detachEntityTraitSlow(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  beginRootDefer(ctx);
  try {
    emit(instance.removeHook, entity);
    removeEntityTrait(ctx, entity, instance);
  } finally {
    endRootDefer(ctx);
  }
}

/**
 * Deferred single-trait removal shared by both storages so settleWorld sees one call target
 * before and after promotion. The quiet sparse path clears masks and marks inline so settleWorld
 * never pays an out-of-line call even if pre-promotion table removes filled its inlining budget.
 */
function applyDetachTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (instance.splits) {
    applyDetachTableSlow(ctx, entity, eid, instance);
    return;
  }
  const pageIndex = eid >>> 10;
  const page = instance.masks[pageIndex];
  const maskSlot = (eid << 22) >>> 20;
  const mask = page[maskSlot];
  const bit = instance.bitflag;
  if ((mask & bit) === 0) return;
  if (instance.quiet) {
    const remove = trait[$internal].remove;
    if (remove !== noop) remove(eid, instance.store);
    page[maskSlot] = mask & ~bit;
    instance.membership++;
    const marks = instance.marks;
    if (marks !== null) {
      const ids = marks.rows[pageIndex];
      const slot = (eid << 22) >>> 21;
      const archetype = marks.byId[ids[slot]];
      const markSlot = marks.slot;
      const row = ids[slot + 1];
      const column = archetype.marks[markSlot];
      const w = row >>> 5;
      const word = column[w] & ~(1 << row);
      column[w] = word;
      if (word === 0) archetype.markHeads[markSlot][w >>> 5] &= ~(1 << w);
      archetype.markCounts[markSlot]--;
      archetype.markCount--;
    }
    instance.version++;
    return;
  }
  applyDetachEntitySlow(ctx, entity, instance);
}

function applyDetachEntitySlow(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  emit(instance.removeHook, entity);
  removeEntityTrait(ctx, entity, instance);
}

function applyDetachTableSlow(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  instance: TraitInstance
) {
  if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] !== true) return;
  emit(instance.removeHook, entity);
  removeTableTrait(ctx, entity, instance);
}
