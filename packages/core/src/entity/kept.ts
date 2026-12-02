import { stepArchetype } from '../archetype/graph';
import { writeRemnant } from '../archetype/move';
import { readArchetypeId } from '../archetype/row-pages';
import { getArchetype, moveRow, moveRowCarrying } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { $internal } from '../internal';
import { evictEntityFromQuery } from '../query/membership';
import { Destroyed } from '../query/terms';
import type { ColumnCarry } from '../storage/types';
import { holdEntityMembership, holdsTrait, holdTraitMembership } from '../trait/membership';
import { getTraitInstance } from '../trait/registry';
import { ensureRemnantCarry, isRemnant, readLostValue, recordRemnant } from '../trait/remnant';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { freeKeptEntity, keepEntity, readKept } from './entity-index';
import { getEntityId } from './handle';
import type { Entity, KeepPlan } from './types';

/**
 * A destroyed entity that a Removed reader still needs is kept. Its row moves to an archetype
 * marked Destroyed, which every other query excludes, with the remnants it needs, and its id is
 * kept so no new entity takes the row. It leaves every query as any destroyed entity does, then
 * holds again what it held by entity id, so a reader tests it as it was when it died. Once every
 * remnant it holds has been read, its row and id are released.
 */

/**
 * What a destroy keeps of an entity, read while it still holds everything: a remnant for each
 * trait it holds that a reader names, and the remnants it holds already. Undefined when it needs
 * none, and then its row and id go as usual. The plan is the world's own, since a destroy is done
 * with it before the next destroy in that world starts.
 */
export function planKeep(ctx: WorldContext, eid: number): KeepPlan | undefined {
  const plan = ctx.keeping;
  plan.count = 0;
  plan.held = 0;
  plan.words = undefined;
  const remnantTraits = ctx.remnantTraits;
  for (let i = 0; i < remnantTraits.length; i++) {
    const instance = remnantTraits[i];
    const remnant = instance.remnant!;
    if (holdsTrait(ctx, eid, instance)) {
      const index = plan.count++;
      plan.remnants[index] = remnant;
      // No user code runs before the value is written, so it may sit in the trait's scratch record.
      if (!isCarried(remnant)) plan.values[index] = readLostValue(ctx, eid, instance);
    } else if (holdsTrait(ctx, eid, remnant)) plan.held++;
  }
  return plan.count + plan.held === 0 ? undefined : plan;
}

/**
 * Keeps the row of an entity being destroyed. It moves to the archetype that adds Destroyed and
 * the table remnants it gains, which take their values, and its id is kept.
 */
export function keepRow(ctx: WorldContext, entity: Entity, eid: number, plan: KeepPlan) {
  const graph = ctx.archetypes;
  graph.leaving = undefined;
  graph.leavingId = -1;
  const { count, remnants, values } = plan;
  const from = getArchetype(graph, entity);
  let to = stepArchetype(graph, from, getTraitInstance(ctx.traitInstances, Destroyed)!);
  let carries: readonly ColumnCarry[] | undefined;
  for (let i = 0; i < count; i++) {
    const remnant = remnants[i];
    if (!remnant.splits) continue;
    to = stepArchetype(graph, to, remnant);
    if (!isCarried(remnant)) continue;
    // One carried value uses its remnant's own list. Several are gathered into one.
    const own = ensureRemnantCarry(remnant.remnantLog!.source, remnant);
    carries = carries === undefined ? own : [...carries, ...own];
  }
  const row =
    carries === undefined
      ? moveRow(graph, entity, eid, to, from, false)
      : moveRowCarrying(graph, entity, eid, to, from, carries);
  for (let i = 0; i < count; i++) {
    const remnant = remnants[i];
    // A remnant kept by entity id takes its value now and its bit once the destroy is done.
    if (!remnant.splits) remnant.trait[$internal].add(ctx, eid, remnant.store, values[i] as never);
    else {
      if (!isCarried(remnant)) writeRemnant(remnant, to.id, row, values[i]);
      holdTraitMembership(eid, remnant);
    }
    // The plan is used again, so it holds on to no value.
    values[i] = undefined;
  }
  keepEntity(ctx.entityIndex, entity, count + plan.held);
}

/** Whether a lost value goes with the row, as it does between a table trait and a table remnant. */
function isCarried(remnant: TraitInstance): boolean {
  return remnant.splits && remnant.remnantLog!.source.splits;
}

/**
 * Once the destroy has let the entity go everywhere else, it holds again what it held by entity
 * id and the remnants it gained are recorded, so its readers find it.
 */
export function regrantKept(ctx: WorldContext, entity: Entity, plan: KeepPlan) {
  const eid = getEntityId(entity);
  const slot = (eid & 1023) << 2;
  const words = plan.words;
  for (let g = 0; words !== undefined && g < words.length; g++) {
    if (words[g] !== 0) ctx.entityMasks[g][eid >>> 10][slot] = words[g];
  }
  const remnants = plan.remnants;
  for (let i = 0; i < plan.count; i++) {
    if (!remnants[i].splits) holdEntityMembership(eid, remnants[i]);
    recordRemnant(ctx, entity, remnants[i]);
  }
}

/** The traits a dying entity holds by entity id, as its mask words. Undefined for none. */
export function readHeldWords(ctx: WorldContext, eid: number): number[] | undefined {
  let words: number[] | undefined;
  const slot = (eid & 1023) << 2;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    const word = ctx.entityMasks[g][eid >>> 10][slot];
    if (word !== 0) (words ??= new Array<number>(ctx.entityMasks.length).fill(0))[g] = word;
  }
  return words;
}

/**
 * Keeps a quiet entity a Removed reader needs: nobody else listens, so no hook runs and no query
 * is told, and the destroy is the move of its row and the keeping of its id. What it holds by
 * entity id stays where it is. Returns false, having changed nothing, when no reader needs it.
 */
export function keepQuietEntity(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  archetype: Archetype
): boolean {
  const plan = planKeep(ctx, eid);
  if (plan === undefined) return false;
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  keepRow(ctx, entity, eid, plan);
  regrantKept(ctx, entity, plan);
  return true;
}

/**
 * A kept entity's remnant has been read. Once it waits on no more, it lets go of what it held by
 * entity id and of its place with readers that keep a set, its id is freed, and true says its
 * row is to be released.
 */
export function releaseKeptEntity(ctx: WorldContext, entity: Entity): boolean {
  if (!readKept(ctx.entityIndex, entity)) return false;
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;
  const instances = graph.byId[readArchetypeId(graph.rows, eid)].instances;
  for (let i = 0; i < instances.length; i++) {
    if (isRemnant(instances[i])) evictFromWatchingReaders(entity, instances[i]);
  }
  clearHeldWords(ctx, entity, eid);
  freeKeptEntity(ctx.entityIndex, entity);
  return true;
}

/** Lets go of a released kept entity's values, bits and readers for what it held by entity id. */
function clearHeldWords(ctx: WorldContext, entity: Entity, eid: number) {
  const slot = (eid & 1023) << 2;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    const page = ctx.entityMasks[g][eid >>> 10];
    const traits = ctx.traitsByBit[g];
    for (let word = page[slot]; word !== 0; word &= word - 1) {
      const instance = traits[31 - Math.clz32(word & -word)];
      if (instance.trait[$internal].kind === 'trait') {
        instance.trait[$internal].clear?.(eid, instance.store);
      }
      if (isRemnant(instance)) evictFromWatchingReaders(entity, instance);
    }
    page[slot] = 0;
  }
}

/** Readers with listeners keep a set, which lets the entity go. Others have read their batch. */
function evictFromWatchingReaders(entity: Entity, remnant: TraitInstance) {
  const readers = remnant.trackingQueries;
  for (let q = 0; q < readers.length; q++) {
    if (readers[q].watched) evictEntityFromQuery(readers[q], entity);
  }
}
