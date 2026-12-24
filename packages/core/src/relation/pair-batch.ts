import type { Archetype } from '../archetype/types';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { dropEntityMembership, holdEntityMembership } from '../trait/membership';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { hasRelationQueries, removeRelationTarget, removeTargetAt } from './pairs';
import { initPairRecord } from './records';
import { createTargetPage } from './target-pages';
import {
  addRelationSource,
  isLiveRelationTarget,
  openRelationSources,
  removeFromRelationSources,
} from './targets';
import type { RelationPair } from './types';

/**
 * Whole archetypes can gain or lose a pair together when nobody is told about the relation: no
 * hook, no query that reads its pairs, no ordered list and no key it scopes.
 */
function isRelationQuiet(instance: TraitInstance): boolean {
  return (
    instance.quiet &&
    !hasRelationQueries(instance) &&
    instance.orderedTraits === undefined &&
    instance.trait[$internal].relation![$internal].scopedIdentifiers === undefined
  );
}

/**
 * Whether every entity of whole archetypes can take a pair without telling anyone or running user
 * code. Values given with the pair can have getters, which run once for each entity in view order.
 */
export function canBatchAddPair(ctx: WorldContext, pair: RelationPair): boolean {
  if (pair.params !== undefined || !isLiveRelationTarget(ctx, pair.target)) return false;
  const { trait } = pair.relation[$internal];
  let instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) {
    // Registration callbacks can install hooks.
    if (ctx.traitRegisteredSubscriptions.size !== 0) return false;
    instance = ensureTraitInstance(ctx, trait);
  }
  return isRelationQuiet(instance) && pair.relation[$internal].records?.direct !== false;
}

/** Adds a pair to every entity of the archetypes that lacks it. An exclusive one moves its target. */
export function addPairToArchetypes(ctx: WorldContext, archetypes: Archetype[], pair: RelationPair) {
  const { trait, exclusive, records } = pair.relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  const target = pair.target as Entity;
  const sources = openRelationSources(ctx, instance, target);
  for (let n = 0; n < archetypes.length; n++) {
    const { entities } = archetypes[n];
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      const eid = getEntityId(entity);
      const p = eid >>> 10;
      const o = eid & 1023;
      const page = instance.relationTargets?.[p] ?? createTargetPage(ctx, instance, p);
      const held = page[o];
      let index = 0;
      if (exclusive) {
        if (held === target) continue;
        if (held !== undefined) removeFromRelationSources(instance, entity, held as Entity, 0);
      } else if (held !== undefined) {
        if ((held as Entity[]).includes(target)) continue;
        index = (held as Entity[]).length;
      }
      if (records !== undefined) initPairRecord(entity, instance, index, undefined);
      if (exclusive) page[o] = target;
      else if (held !== undefined) (held as Entity[]).push(target);
      else page[o] = [target];
      if (held === undefined || (!exclusive && index === 0)) holdEntityMembership(eid, instance);
      else instance.version++;
      addRelationSource(instance, sources, entity, target);
    }
  }
}

/** Whether every entity of whole archetypes can lose a pair without telling anyone. */
export function canBatchRemovePair(ctx: WorldContext, { relation, target }: RelationPair): boolean {
  if (target === undefined) return false;
  const instance = getTraitInstance(ctx.traitInstances, relation[$internal].trait);
  return instance === undefined || isRelationQuiet(instance);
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
  const { trait } = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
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
          remaining = removeRelationTarget(instance, relation, entity, held as Entity);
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
