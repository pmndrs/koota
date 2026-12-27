import { assertsEnabled } from '../build-flags';
import { deferCommand, runRootCommand } from '../command/buffer';
import { ADD_PAIR, REMOVE_PAIR } from '../command/ops';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { reserveIdentifier } from '../identifier/reservation';
import { $internal } from '../internal';
import { EMPTY_MASK_PAGE } from '../trait/mask-table';
import { clearMembershipBit, dropEntityMembership, setMembershipBit } from '../trait/membership';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  addPair,
  canPairsChangeQuietly,
  removePair,
  removeRelationTarget,
  removeTargetAt,
  writeRelationPair,
} from './pairs';
import { initPairRecord } from './records';
import {
  clearTarget,
  createTargetPage,
  NO_TARGET,
  putTarget,
  readTarget,
  readTargetList,
} from './target-pages';
import { openRelationSources, removeFromRelationSources } from './targets';
import type { Relation } from './types';

/**
 * The code the Vite plugin puts in place of entity.add(Relation(target)) and
 * entity.remove(Relation(target)). It is no public API.
 *
 * A call is answered in one of three ways. The slot of an exclusive relation without records is
 * written right in the function the plugin calls, when pairs change quietly and no sources are
 * listed. Any other pair of an entity is changed by its parts, so no pair is made. A receiver or
 * a target that is no entity goes to the code as it was written, and so does every call while
 * assertions are on.
 *
 * The world and what it holds for the relation are read on each call, so nothing here outlives a
 * reset or a destroyed world.
 */
type PairCall = (entity: Entity, target: Entity | '*') => unknown;

/** A logged add applies as an add outside a scope does, so a quiet pair is written right here. */
export function applyAddPair(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity
) {
  if (!addPairQuietly(ctx, entity, relation, target)) addPairLoudly(ctx, entity, relation, target);
}

/** Kept apart so the quiet write above has the whole of its function's room to inline. */
function addPairLoudly(ctx: WorldContext, entity: Entity, relation: Relation<Trait>, target: Entity) {
  addPair(ctx, entity, relation, target, undefined, undefined);
}

/** The same for a logged removal. */
export function applyRemovePair(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity | '*'
) {
  if (!removePairQuietly(ctx, entity, relation, target)) removePair(ctx, entity, relation, target);
}

/** The write of a pair without given values where pairs change quietly. */
/* @inline */ function addQuietPair(
  ctx: WorldContext,
  instance: TraitInstance,
  relationCtx: Relation<Trait>[typeof $internal],
  entity: Entity,
  target: Entity
) {
  const eid = getEntityId(entity);
  const p = eid >>> 10;
  const page = instance.relationTargets?.[p] ?? createTargetPage(ctx, instance, p);
  const { exclusive } = relationCtx;
  let index = 0;
  if (exclusive) {
    const held = (page as Int32Array)[eid & 1023] as Entity;
    if (held === target) return;
    if (held !== NO_TARGET) removeFromRelationSources(instance, entity, held, 0);
  } else {
    const targets = (page as (Entity[] | undefined)[])[eid & 1023];
    if (targets !== undefined) {
      if (targets.includes(target)) return;
      index = targets.length;
    }
  }
  if (relationCtx.records !== undefined) initPairRecord(entity, instance, index, undefined);
  const sources = openRelationSources(ctx, instance, target);
  writeRelationPair(instance, entity, target, exclusive, false, page, sources);
}

/** Adds a pair named by its parts, as entity.add(Relation(target)) does. */
function addEntityPair(ctx: WorldContext, entity: Entity, relation: Relation<Trait>, target: Entity) {
  const relationCtx = relation[$internal];
  if (ctx.deferDepth !== 0) {
    if (relationCtx.scopedIdentifiers !== undefined) reserveIdentifier(ctx, entity, relation(target));
    deferCommand(ctx, ADD_PAIR, entity, relation, target);
    return;
  }
  if (!ctx.unsettled && addPairQuietly(ctx, entity, relation, target)) return;
  runRootCommand(ctx, applyAddPair, entity, relation, target);
}

/** Writes the pair when it can change quietly and says whether it did. */
/* @inline */ function addPairQuietly(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity
): boolean {
  const relationCtx = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  if (
    instance === undefined ||
    !canPairsChangeQuietly(instance, relationCtx) ||
    relationCtx.records?.direct === false ||
    !isEntityAlive(ctx.entityIndex, target)
  ) {
    return false;
  }
  addQuietPair(ctx, instance, relationCtx, entity, target);
  return true;
}

/** Takes a pair, or for the wildcard every pair of the relation, where pairs change quietly. */
/* @inline */ function removeQuietPair(
  instance: TraitInstance,
  relation: Relation<Trait>,
  entity: Entity,
  target: Entity | '*'
) {
  const eid = getEntityId(entity);
  let remaining = -1;
  if (target !== '*') remaining = removeRelationTarget(instance, relation, entity, target);
  else if (relation[$internal].exclusive) {
    const held = readTarget(instance.relationTargets, entity);
    if (held !== NO_TARGET) remaining = removeRelationTarget(instance, relation, entity, held);
  } else {
    const targets = readTargetList(instance.relationTargets, entity);
    if (targets !== undefined && targets.length !== 0) {
      for (let t = targets.length - 1; t >= 0; t--) removeTargetAt(instance, entity, eid, targets, t);
      remaining = 0;
    }
  }
  if (remaining === 0) dropEntityMembership(eid, instance);
  else if (remaining !== -1) instance.version++;
}

/** Removes a pair named by its parts, as entity.remove(Relation(target)) does. */
function removeEntityPair(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity | '*'
) {
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, REMOVE_PAIR, entity, relation, target);
    return;
  }
  if (!ctx.unsettled && removePairQuietly(ctx, entity, relation, target)) return;
  runRootCommand(ctx, applyRemovePair, entity, relation, target);
}

/** Takes the pair when it can change quietly and says whether there was nothing left to do. */
/* @inline */ function removePairQuietly(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity | '*'
): boolean {
  const relationCtx = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  if (instance === undefined) return true;
  if (!canPairsChangeQuietly(instance, relationCtx)) return false;
  removeQuietPair(instance, relation, entity, target);
  return true;
}

/** Whether a value has the form of an entity. Anything else is left to the written code. */
function isEntityNumber(value: unknown): value is Entity {
  return typeof value === 'number' && (value | 0) === value;
}

/** An add the function below does not write itself. Kept apart so that function stays small. */
function addPairSlowly(
  relation: Relation<Trait>,
  written: PairCall,
  entity: Entity,
  target: Entity | '*'
) {
  const ctx = isEntityNumber(entity) ? sharedPageOwners[(entity << 8) >>> 18] : undefined;
  if (ctx == null || !isEntityNumber(target)) return written(entity, target);
  addEntityPair(ctx, entity, relation, target);
}

function removePairSlowly(
  relation: Relation<Trait>,
  written: PairCall,
  entity: Entity,
  target: Entity | '*'
) {
  const ctx = isEntityNumber(entity) ? sharedPageOwners[(entity << 8) >>> 18] : undefined;
  if (ctx == null || (!isEntityNumber(target) && target !== '*')) return written(entity, target);
  removeEntityPair(ctx, entity, relation, target);
}

export function createPairAdder(relation: Relation<Trait>, written: PairCall): PairCall {
  const def = relation[$internal];
  if (assertsEnabled) return written;
  const slow: PairCall = (entity, target) => addPairSlowly(relation, written, entity, target);
  if (!def.exclusive || def.records !== undefined) return slow;
  const traitId = def.trait.id;
  return (entity, target) => {
    // A number is an entity to the written code too, which is a method of every number
    if (typeof entity === 'number' && typeof target === 'number') {
      const p = (entity << 8) >>> 18;
      const ctx = sharedPageOwners[p];
      if (ctx != null && ctx.deferDepth === 0 && !ctx.unsettled) {
        const instance = ctx.traitInstances[traitId];
        if (
          instance !== undefined &&
          instance.relationSourcesByTarget === undefined &&
          instance.marks === null &&
          canPairsChangeQuietly(instance, def) &&
          isEntityAlive(ctx.entityIndex, target)
        ) {
          const page = def.sharedTargets?.[p] as Int32Array | undefined;
          if (page !== undefined) {
            const o = entity & 1023;
            const held = page[o];
            if (held === target) return;
            // What writeRelationPair does for a slot, with the calls it would make left out.
            if (held === NO_TARGET) {
              const masks = instance.masks[p];
              if (masks === EMPTY_MASK_PAGE) return slow(entity, target);
              setMembershipBit(masks, o, instance);
            }
            instance.version++;
            putTarget(instance, page, o, target);
            if (instance.lastFlaggedId !== getEntityId(target)) {
              openRelationSources(ctx, instance, target);
            }
            return;
          }
        }
      }
    }
    return slow(entity, target);
  };
}

/** The same for a removal, where the target can be the wildcard. */
export function createPairRemover(relation: Relation<Trait>, written: PairCall): PairCall {
  const def = relation[$internal];
  if (assertsEnabled) return written;
  const slow: PairCall = (entity, target) => removePairSlowly(relation, written, entity, target);
  if (!def.exclusive || def.records !== undefined) return slow;
  const traitId = def.trait.id;
  return (entity, target) => {
    if (typeof entity === 'number') {
      const p = (entity << 8) >>> 18;
      const ctx = sharedPageOwners[p];
      if (ctx != null && ctx.deferDepth === 0 && !ctx.unsettled) {
        const instance = ctx.traitInstances[traitId];
        if (
          instance !== undefined &&
          instance.relationSourcesByTarget === undefined &&
          instance.marks === null &&
          canPairsChangeQuietly(instance, def)
        ) {
          const page = def.sharedTargets?.[p] as Int32Array | undefined;
          // The kind of target is told first, so a number is only compared with a number
          const named = typeof target === 'number';
          if (page !== undefined && (named || target === '*')) {
            const o = entity & 1023;
            const held = page[o];
            if (held !== NO_TARGET && (!named || held === target)) {
              // What dropEntityMembership does for an entity whose rows nobody marks.
              clearTarget(instance, page, o);
              clearMembershipBit(instance.masks[p], o, instance);
              instance.version++;
            }
            return;
          }
        }
      }
    }
    return slow(entity, target);
  };
}
