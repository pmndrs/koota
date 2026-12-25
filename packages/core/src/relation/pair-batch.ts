import type { Archetype } from '../archetype/types';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { dropEntityMembership } from '../trait/membership';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { WorldContext } from '../world/types';
import {
  canPairsChangeQuietly,
  removeRelationTarget,
  removeTargetAt,
  writeRelationPair,
} from './pairs';
import { initPairRecord } from './records';
import { createTargetPage, NO_TARGET } from './target-pages';
import {
  flagTarget,
  isLiveRelationTarget,
  openRelationSources,
  removeFromRelationSources,
} from './targets';
import type { RelationPair } from './types';

/**
 * Registers the relation of a pair and answers whether every entity of whole archetypes can take
 * the pair without telling anyone or running user code. Values given with the pair can have
 * getters, which run once for each entity in view order.
 */
export function preparePairBatch(ctx: WorldContext, pair: RelationPair): boolean {
  if (pair.params !== undefined || !isLiveRelationTarget(ctx, pair.target)) return false;
  const { trait } = pair.relation[$internal];
  let instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) {
    // Registration callbacks can install hooks on a trait that was found quiet before this pair.
    if (ctx.traitRegisteredSubscriptions.size !== 0) return false;
    instance = ensureTraitInstance(ctx, trait);
  }
  return canPairsChangeQuietly(instance) && pair.relation[$internal].records?.direct !== false;
}

/** Adds a pair to every entity of the archetypes that lacks it. An exclusive one moves its target. */
export function addPairToArchetypes(ctx: WorldContext, archetypes: Archetype[], pair: RelationPair) {
  const { trait, exclusive, records } = pair.relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  const target = pair.target as Entity;
  const sources =
    instance.relationSourcesByTarget !== undefined
      ? openRelationSources(ctx, instance, target)
      : undefined;
  if (sources === undefined && instance.lastFlaggedTarget !== target) {
    flagTarget(ctx, getEntityId(target));
    instance.lastFlaggedTarget = target;
  }
  for (let n = 0; n < archetypes.length; n++) {
    const { entities } = archetypes[n];
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      const eid = getEntityId(entity);
      const p = eid >>> 10;
      const page = instance.relationTargets?.[p] ?? createTargetPage(ctx, instance, p);
      const rawHeld = page[eid & 1023];
      const held = (exclusive && rawHeld === NO_TARGET ? undefined : rawHeld) as
        Entity | Entity[] | undefined;
      let index = 0;
      if (exclusive) {
        if (held === target) continue;
        if (held !== undefined) removeFromRelationSources(instance, entity, held as Entity, 0);
      } else if (held !== undefined) {
        if ((held as Entity[]).includes(target)) continue;
        index = (held as Entity[]).length;
      }
      if (records !== undefined) initPairRecord(entity, instance, index, undefined);
      writeRelationPair(ctx, instance, entity, target, exclusive, held, page, sources);
    }
  }
}

/** Whether every entity of whole archetypes can lose a pair without telling anyone. */
export function canBatchRemovePair(ctx: WorldContext, { relation, target }: RelationPair): boolean {
  if (target === undefined) return false;
  const instance = getTraitInstance(ctx.traitInstances, relation[$internal].trait);
  return instance === undefined || canPairsChangeQuietly(instance);
}

/**
 * Takes a pair, or for a wildcard every pair of the relation, from the entities of the archetypes.
 * The last entity goes first, since a source is found at the end of its target's list right away.
 */
export function removePairFromArchetypes(
  ctx: WorldContext,
  archetypes: Archetype[],
  { relation, target }: RelationPair
) {
  const { trait, exclusive, records } = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined || instance.relationTargets === undefined) return;
  if (exclusive && instance.activePairs === 0) return;
  if (
    exclusive &&
    records === undefined &&
    instance.relationSourcesByTarget === undefined &&
    instance.marks === null
  ) {
    const pages = instance.relationTargets;
    const masks = instance.masks;
    const clearBit = ~instance.bitflag;
    let removed = 0;
    for (let n = archetypes.length - 1; n >= 0; n--) {
      const { entities } = archetypes[n];
      for (let i = entities.length - 1; i >= 0; i--) {
        const eid = getEntityId(entities[i]);
        const p = eid >>> 10;
        const page = pages[p] as Int32Array | undefined;
        if (page === undefined) continue;
        const o = eid & 1023;
        const held = page[o];
        if (held === NO_TARGET || (target !== '*' && held !== target)) continue;
        page[o] = NO_TARGET;
        masks[p][o << 2] &= clearBit;
        removed++;
      }
    }
    if (removed !== 0) {
      instance.activePairs -= removed;
      instance.membership += removed;
      instance.version += removed;
    }
    return;
  }
  for (let n = archetypes.length - 1; n >= 0; n--) {
    const { entities } = archetypes[n];
    for (let i = entities.length - 1; i >= 0; i--) {
      const entity = entities[i];
      const eid = getEntityId(entity);
      let remaining = -1;
      if (target !== '*') {
        remaining = removeRelationTarget(instance, relation, entity, target as Entity);
      } else {
        const held = instance.relationTargets?.[eid >>> 10]?.[eid & 1023];
        if (typeof held === 'number') {
          if (held !== NO_TARGET) {
            remaining = removeRelationTarget(instance, relation, entity, held as Entity);
          }
        } else if (held !== undefined && held.length !== 0) {
          for (let t = held.length - 1; t >= 0; t--) {
            removeTargetAt(instance, entity, eid, held as Entity[], t);
          }
          remaining = 0;
        }
      }
      if (remaining === 0) dropEntityMembership(eid, instance);
      else if (remaining !== -1) instance.version++;
    }
  }
}
