import { stepArchetype } from '../archetype/graph';
import { dropRemnant, writeRemnant } from '../archetype/move';
import { readArchetypeId } from '../archetype/row-pages';
import { getArchetype, moveRow, moveRowCarrying, releaseRow, releaseRows } from '../archetype/rows';
import type { Archetype, ArchetypeKeep } from '../archetype/types';
import { $internal } from '../internal';
import { evictEntityFromQuery } from '../query/membership';
import { Destroyed } from '../query/terms';
import { awaitsRemnant, testDyingArchetype, testDyingEntity } from '../query/tracking';
import type { QueryInstance } from '../query/types';
import type { ColumnCarry } from '../storage/types';
import { listeners } from '../trait/hooks';
import {
  holdEntityMembership,
  holdsTrait,
  holdTraitMembership,
  readStamp,
} from '../trait/membership';
import { getTraitInstance } from '../trait/registry';
import {
  ensureRemnantCarry,
  isRemnant,
  readLostValue,
  recordRemnant,
  stopRemnant,
} from '../trait/remnant';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { freeKeptEntity, isEntityAlive, isKept, keepEntity, readKept } from './entity-index';
import { getEntityId } from './handle';
import type { Entity, KeepPlan } from './types';

/**
 * A destroyed entity that a Removed reader will report is kept. Its row moves to an archetype
 * marked Destroyed, which every other query excludes, with the remnants it needs, and its id is
 * kept so no new entity takes the row. It leaves every query as any destroyed entity does, then
 * holds again what it held by entity id, so a reader tests it as it was when it died. Once no
 * reader has it left to report, its row and id are released.
 *
 * A reader reports a kept entity by its terms, and the table traits it died with are those of its
 * archetype. So the archetype answers for every entity that dies in it, and one that no reader
 * would report is let go as if there were no reader.
 *
 * Letting go is one pass for the living and the dead. A read says which readers are done, and
 * what every reader of a remnant is done with goes: a living entity drops the remnant and a kept
 * one gives up its row and id.
 */

/**
 * What an archetype answers for the entities that die in it. The answer is kept and only worked
 * out again after a listener came or went.
 */
function readKeep(ctx: WorldContext, archetype: Archetype): ArchetypeKeep {
  const keep = archetype.keep;
  if (keep !== null && keep.at === listeners.revision) return keep;
  let reports = 0;
  const sources = ctx.remnantTraits;
  for (let i = 0; i < sources.length && reports !== 2; i++) {
    const readers = sources[i].remnant!.trackingQueries;
    for (let r = 0; r < readers.length && reports !== 2; r++) {
      const answer = testDyingArchetype(ctx, readers[r], archetype);
      if (answer > reports) reports = answer;
    }
  }
  const route = reports === 0 ? null : findRoute(ctx, archetype);
  return (archetype.keep = { at: listeners.revision, reports, route });
}

/**
 * The plan every entity that dies in an archetype shares: the archetype that adds Destroyed and
 * the remnants of the traits it holds, and the copies of their values into it. Null when an
 * entity may differ from the next, by a trait or a remnant kept by entity id or a remnant it
 * holds already.
 */
function findRoute(ctx: WorldContext, archetype: Archetype): KeepPlan | null {
  const graph = ctx.archetypes;
  const sources = ctx.remnantTraits;
  const remnants: TraitInstance[] = [];
  const carries: ColumnCarry[] = [];
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const remnant = source.remnant!;
    if (!source.splits || !remnant.splits || remnant.inArchetype[archetype.id] === true) return null;
    if (source.inArchetype[archetype.id] !== true) continue;
    remnants.push(remnant);
    carries.push(...ensureRemnantCarry(source, remnant));
  }
  if (remnants.length === 0) return null;
  let to = stepArchetype(graph, archetype, getTraitInstance(ctx.traitInstances, Destroyed)!);
  for (let i = 0; i < remnants.length; i++) to = stepArchetype(graph, to, remnants[i]);
  return {
    count: remnants.length,
    remnants,
    values: [],
    held: 0,
    sure: false,
    words: undefined,
    to,
    carries,
  };
}

/**
 * What a destroy keeps of an entity, read while it still holds everything: a remnant for each
 * trait it holds that a reader names, and the remnants it holds already. Undefined when no reader
 * would report it or it needs none, and then its row and id go as usual. The plan is the one its
 * archetype shares or else the world's own, since a destroy is done with it before the next
 * destroy in that world starts.
 */
export function planKeep(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  archetype: Archetype
): KeepPlan | undefined {
  const keep = readKeep(ctx, archetype);
  let reports = keep.reports;
  // The archetype could not say, so the entity is asked.
  if (reports === 1) reports = testDying(ctx, entity, eid, archetype.words);
  if (reports === 0) return undefined;
  const plan = keep.route ?? ctx.keeping;
  plan.sure = reports === 2;
  plan.words = undefined;
  if (plan.to !== undefined) return plan;
  plan.count = 0;
  plan.held = 0;
  const remnantTraits = ctx.remnantTraits;
  for (let i = 0; i < remnantTraits.length; i++) {
    const instance = remnantTraits[i];
    const remnant = instance.remnant!;
    if (holdsTrait(ctx, eid, instance)) {
      const index = plan.count++;
      plan.remnants[index] = remnant;
      // No user code runs before the value is written, so it may sit in the trait's scratch record.
      if (!isCarried(remnant)) plan.values[index] = readLostValue(ctx, eid, instance);
    } else if (holdsTrait(ctx, eid, remnant)) {
      plan.held++;
      // Its entry was that of a living entity, which a pass may be stepping over.
      remnant.remnantLog!.pinned = 0;
    }
  }
  return plan.count + plan.held === 0 ? undefined : plan;
}

/** The most a reader of a remnant the entity gains or holds says of it, as its archetype would. */
function testDying(ctx: WorldContext, entity: Entity, eid: number, words: number[]): number {
  let keep = 0;
  const sources = ctx.remnantTraits;
  for (let i = 0; i < sources.length && keep !== 2; i++) {
    const remnant = sources[i].remnant!;
    if (!holdsTrait(ctx, eid, sources[i]) && !holdsTrait(ctx, eid, remnant)) continue;
    const readers = remnant.trackingQueries;
    for (let r = 0; r < readers.length && keep !== 2; r++) {
      const answer = testDyingEntity(ctx, readers[r], entity, eid, words);
      if (answer > keep) keep = answer;
    }
  }
  return keep;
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
  if (plan.to !== undefined) {
    moveRowCarrying(graph, entity, eid, plan.to, from, plan.carries);
    for (let i = 0; i < count; i++) remnants[i].version++;
    keepEntity(ctx.entityIndex, entity, count);
    return;
  }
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
 * id and the remnants it gained are recorded, so its readers find it. What only the entity could
 * decide is known then, and one that no reader will report goes at once.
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
  if (plan.sure || isAwaited(ctx, entity, eid, null)) return;
  for (let i = 0; i < plan.count; i++) {
    const { entities, stamps } = remnants[i].remnantLog!;
    if (entities[entities.length - 1] !== entity) continue;
    entities.pop();
    stamps.pop();
  }
  freeKept(ctx, entity, eid);
  releaseRow(ctx.archetypes, eid);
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
  const plan = planKeep(ctx, entity, eid, archetype);
  if (plan === undefined) return false;
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  keepRow(ctx, entity, eid, plan);
  regrantKept(ctx, entity, plan);
  return true;
}

/**
 * Lets go of what the readers of these remnants are done with. A living entity keeps a remnant
 * until every reader has reported it since it was gained and is done with that batch, since a
 * reader holds a removal until the entity matches the rest of its query. A destroyed entity can
 * no longer change, so it waits only on the readers that have it left to report. A reader made
 * after the removal never needs it. A remnant left with no reader lets go of everything and
 * stops. Nothing moves inside a defer scope.
 *
 * Entries come in the order they were gained. One gained after every reader last ran is as it was
 * when it was recorded, and so is every entry after it. The entries a reader that ran long ago
 * has yet to report are as they were until it runs, so a pass steps over the run of them at the
 * front and its cost is that of what changed.
 */
export function releaseRemnants(ctx: WorldContext, remnants: TraitInstance[]) {
  if (ctx.deferDepth !== 0) return;
  // Kept entities that wait on nothing more give up their rows together once every log is read.
  const released: number[] = [];
  for (let s = 0; s < remnants.length; s++) {
    const remnant = remnants[s];
    const log = remnant.remnantLog;
    // A remnant that was stopped since has nothing left.
    if (log === null) continue;
    const { entities, stamps } = log;
    const readers = remnant.trackingQueries;
    // The count the reader that ran last ran at, and the reader that ran longest ago.
    let latest = readers.length === 0 ? Infinity : 0;
    let earliest = Infinity;
    let pinner: QueryInstance | null = null;
    for (let r = 0; r < readers.length; r++) {
      const { born, last } = readers[r].reader!;
      const ran = last > born ? last : born;
      if (ran > latest) latest = ran;
      if (ran < earliest) {
        earliest = ran;
        pinner = readers[r];
      }
    }
    const progress = pinner === null ? 0 : pinner.reader!.last + pinner.reader!.done;
    let kept = log.pinner === pinner && log.pinnedAt === progress ? log.pinned : 0;
    let pinned = kept;
    let i = kept;
    for (; i < entities.length && stamps[i] <= latest; i++) {
      const entity = entities[i];
      const stamp = stamps[i];
      const waits = settleEntry(ctx, remnant, readers, pinner, entity, stamp, released);
      if (waits === 0) continue;
      if (waits === 2 && pinned === kept) pinned++;
      entities[kept] = entity;
      stamps[kept++] = stamp;
    }
    if (kept !== i) {
      for (; i < entities.length; i++) {
        entities[kept] = entities[i];
        stamps[kept++] = stamps[i];
      }
      entities.length = kept;
      stamps.length = kept;
    }
    log.pinned = pinned;
    log.pinner = pinner;
    log.pinnedAt = progress;
    if (readers.length === 0) stopRemnant(ctx, remnant);
  }
  if (released.length !== 0) releaseRows(ctx.archetypes, released);
}

/**
 * Lets go of one entry when no reader waits on it. Returns 0 when it went, 2 when the reader that
 * ran longest ago waits on it and 1 when another does. An entry whose entity has let go of the
 * remnant since, or gained it again, is done already.
 */
function settleEntry(
  ctx: WorldContext,
  remnant: TraitInstance,
  readers: QueryInstance[],
  pinner: QueryInstance | null,
  entity: Entity,
  stamp: number,
  released: number[]
): number {
  const eid = getEntityId(entity);
  if (!holdsTrait(ctx, eid, remnant) || readStamp(remnant.stamps!.added, eid) !== stamp) return 0;
  const alive = isEntityAlive(ctx.entityIndex, entity);
  // A stale handle on an id that is not kept has nothing left here.
  if (!alive && !isKept(ctx.entityIndex, entity)) return 0;
  if (pinner !== null && awaitsRemnant(ctx, pinner, entity, eid, stamp, alive)) return 2;
  for (let r = 0; r < readers.length; r++) {
    if (readers[r] !== pinner && awaitsRemnant(ctx, readers[r], entity, eid, stamp, alive)) {
      return 1;
    }
  }
  if (alive) dropRemnant(ctx, entity, remnant);
  // The readers of this remnant are done with the entity. It goes once those of the others are.
  else if (readKept(ctx.entityIndex, entity) || !isAwaited(ctx, entity, eid, remnant)) {
    freeKept(ctx, entity, eid);
    released.push(eid);
  }
  return 0;
}

/** Whether a reader of a remnant a kept entity holds, other than the one given, waits on it. */
function isAwaited(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  except: TraitInstance | null
): boolean {
  const graph = ctx.archetypes;
  const instances = graph.byId[readArchetypeId(graph.rows, eid)].instances;
  for (let i = 0; i < instances.length; i++) {
    if (instances[i] !== except && awaitsAny(ctx, entity, eid, instances[i])) return true;
  }
  const slot = (eid & 1023) << 2;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    const traits = ctx.traitsByBit[g];
    for (let word = ctx.entityMasks[g][eid >>> 10][slot]; word !== 0; word &= word - 1) {
      const instance = traits[31 - Math.clz32(word & -word)];
      if (instance !== except && awaitsAny(ctx, entity, eid, instance)) return true;
    }
  }
  return false;
}

/** Whether the trait is a remnant with a reader that waits on a kept entity. */
function awaitsAny(ctx: WorldContext, entity: Entity, eid: number, remnant: TraitInstance) {
  if (!isRemnant(remnant)) return false;
  const stamp = readStamp(remnant.stamps!.added, eid);
  const readers = remnant.trackingQueries;
  for (let r = 0; r < readers.length; r++) {
    if (awaitsRemnant(ctx, readers[r], entity, eid, stamp, false)) return true;
  }
  return false;
}

/**
 * A kept entity that no reader has left to report lets go of what it held by entity id and of its
 * place with readers that keep a set, and its id is freed. Its row is the caller's to release.
 */
function freeKept(ctx: WorldContext, entity: Entity, eid: number) {
  const graph = ctx.archetypes;
  const instances = graph.byId[readArchetypeId(graph.rows, eid)].instances;
  for (let i = 0; i < instances.length; i++) {
    if (isRemnant(instances[i])) evictFromWatchingReaders(entity, instances[i]);
  }
  clearHeldWords(ctx, entity, eid);
  freeKeptEntity(ctx.entityIndex, entity);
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
