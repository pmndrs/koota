import { isTraitQuiet } from '../archetype/graph';
import { markRow, unmarkRow } from '../archetype/marks';
import { readArchetypeId } from '../archetype/entity-rows';
import { getEntityId } from '../entity/handle';
import { setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { listeners } from '../hook/hook';
import { noop } from '../storage/accessors';
import type { EventType } from '../query/types';
import type { WorldContext } from '../world/types';
import { createMaskPage, EMPTY_MASK_PAGE } from './mask-table';
import { getTraitInstance } from './registry';
import type { Stamps, Trait, TraitInstance } from './types';

/**
 * Whether an entity holds a trait is recorded once. For a table trait the record is the entity's
 * row, whose archetype holds the trait or does not. For a trait stored by entity id it is a bit
 * in the entity's mask words.
 */

/**
 * Whether an entity holds a trait. A table trait is held when the archetype of the entity's row
 * holds it. An entity without a row is in the first archetype, which holds none. The row of a
 * dying entity still answers.
 */
export /* @inline @pure */ function holdsTrait(
  ctx: WorldContext,
  eid: number,
  instance: TraitInstance
): boolean {
  return instance.splits
    ? instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true
    : (instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0;
}

/**
 * Source for compiled code that asks the same of the trait instance an expression names. A table
 * trait is asked by the id of the entity's archetype. Any other is asked by the page and the
 * offset of the entity's id.
 */
export function compileHoldsTrait(
  instance: string,
  splits: boolean,
  archetype: string,
  page: string,
  offset: string
): string {
  return splits
    ? `${instance}.inArchetype[${archetype}] === true`
    : `(${instance}.masks[${page}][${offset} << 2] & ${instance}.bitflag) !== 0`;
}

/**
 * Records that an entity gained a trait and advances the trait's revision. A table trait is
 * recorded by the row the move has already placed.
 */
/** @inline */
export function holdTraitMembership(eid: number, instance: TraitInstance) {
  if (instance.splits) instance.version++;
  else holdEntityMembership(eid, instance);
}

/** The same for a trait stored by entity id, whose record of being held is the entity's mask. */
/** @inline */
export function holdEntityMembership(eid: number, instance: TraitInstance) {
  const generation = instance.masks;
  let page = generation[eid >>> 10];
  if (page === EMPTY_MASK_PAGE) page = createMaskPage(generation, eid >>> 10);
  setMembershipBit(page, eid & 1023, instance);
  if (instance.marks !== null) markRow(instance.marks, eid);
  instance.version++;
}

/**
 * Sets the bit of a trait in the mask of an entity. The caller brings the entity's page of masks,
 * and marks the row and advances the revision where the trait needs it.
 */
/** @inline */
export function setMembershipBit(page: Uint32Array, offset: number, instance: TraitInstance) {
  page[offset << 2] |= instance.bitflag;
  instance.membership++;
}

/** Clears the bit of a trait in the mask of an entity, under the same terms. */
/** @inline */
export function clearMembershipBit(page: Uint32Array, offset: number, instance: TraitInstance) {
  page[offset << 2] &= ~instance.bitflag;
  instance.membership++;
}

/**
 * Records that an entity lost a trait. A table trait is recorded by the row the move has already
 * taken away.
 */
/** @inline */
export function dropTraitMembership(eid: number, instance: TraitInstance) {
  if (instance.splits) dropTableMembership(instance);
  else dropEntityMembership(eid, instance);
}

/** @inline */
export function dropTableMembership(instance: TraitInstance) {
  instance.version++;
}

/** @inline */
export function dropEntityMembership(eid: number, instance: TraitInstance) {
  clearMembershipBit(instance.masks[eid >>> 10], eid & 1023, instance);
  if (instance.marks !== null) unmarkRow(instance.marks, eid);
  instance.version++;
}

/**
 * The same drop for the destroy walk, which brings a different instance for each trait of the
 * entity. There the table is reached through the world, since the read through the instance
 * is slower in that loop.
 */
/** @inline */
export function clearDyingTraitMembership(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance
) {
  const eid = getEntityId(entity);
  if (!instance.splits) {
    const page = ctx.entityMasks[instance.generationId][eid >>> 10];
    const slot = (eid & 1023) << 2;
    page[slot] &= ~instance.bitflag;
    instance.membership++;
  }
  instance.version++;
}

/**
 * What the loss of each trait owes beyond the write, as four words for each mask generation that
 * owes anything. The first is the generation. The second has the traits kept by entity id that
 * take the full destroy, since someone is told of them or other entities go with them. The third
 * has the traits kept by entity id that a quiet destroy finishes one by one: a value, a key or the
 * targets of a relation to release, or a view sorted by the trait. The fourth has the traits with
 * remove subscribers, wherever they are stored. A trait kept by entity id that is in none of them
 * owes nothing, so its bit is cleared with the rest of its word. A world that keeps nothing by
 * entity id and has no remove subscriber has no words. Whoever starts to listen advances
 * listeners.revision, and the words are worked out again when next read.
 */
export /* @inline */ function getRemovalWords(ctx: WorldContext): number[] {
  return ctx.removalWordsAt === listeners.revision ? ctx.removalWords : collectRemovalWords(ctx);
}

function collectRemovalWords(ctx: WorldContext): number[] {
  const words = ctx.removalWords;
  let count = 0;
  for (let g = 0; g < ctx.traitsByBit.length; g++) {
    const traits = ctx.traitsByBit[g];
    if (traits === undefined) continue;
    let kept = false;
    let loud = 0;
    let finished = 0;
    let observed = 0;
    for (let i = 0; i < traits.length; i++) {
      const instance = traits[i];
      if (instance === undefined) continue;
      const { context } = instance;
      if (!instance.splits) {
        kept = true;
        if (!isTraitQuiet(instance) || context.isQuiet?.(instance) === false) {
          loud |= instance.bitflag;
        }
        if (context.release !== undefined || context.remove !== noop || instance.sorted) {
          finished |= instance.bitflag;
        }
      }
      if (instance.removeHook.count !== 0) observed |= instance.bitflag;
    }
    if (!kept && observed === 0) continue;
    words[count++] = g;
    words[count++] = loud;
    words[count++] = finished;
    words[count++] = observed;
  }
  while (words.length > count) words.pop();
  ctx.removalWordsAt = listeners.revision;
  return words;
}

/** Every bit set in one of the words, by its position. It is zero when no trait owes that work. */
export function joinRemovalWords(ctx: WorldContext, position: 1 | 2 | 3): number {
  const words = getRemovalWords(ctx);
  let joined = 0;
  for (let i = position; i < words.length; i += 4) joined |= words[i];
  return joined;
}

/** Whether nobody follows the loss of any trait an entity holds by entity id. */
export function holdsQuietMembership(
  ctx: WorldContext,
  words: number[],
  pageId: number,
  slot: number
) {
  for (let i = 0; i < words.length; i += 4) {
    const loud = words[i + 1];
    if (loud !== 0 && (ctx.entityMasks[words[i]][pageId][slot] & loud) !== 0) return false;
  }
  return true;
}

/**
 * Lets go of what a quietly destroyed entity holds by entity id: the record of holding each trait,
 * and whatever its domain keeps for it. The row that goes with the entity takes its marks and
 * tells the queries that could have matched it. The caller has just read the words, so they are
 * current.
 */
export function dropQuietMembership(ctx: WorldContext, entity: Entity, pageId: number, slot: number) {
  const words = ctx.removalWords;
  for (let i = 0; i < words.length; i += 4) {
    const page = ctx.entityMasks[words[i]][pageId];
    const held = page[slot];
    if (held === 0) continue;
    page[slot] = 0;
    let finished = held & words[i + 2];
    if (finished === 0) continue;
    const traits = ctx.traitsByBit[words[i]];
    for (; finished !== 0; finished &= finished - 1) {
      const instance = traits[31 - Math.clz32(finished & -finished)];
      instance.membership++;
      instance.version++;
      const { release, remove } = instance.context;
      if (release !== undefined) release(entity, instance);
      else if (remove !== noop) remove(getEntityId(entity), instance.store);
    }
  }
}

/** Throws unless the entity holds the trait. */
export /* @inline */ function assertTraitMembership(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined || !holdsTrait(ctx, getEntityId(entity), instance)) {
    throw createTraitMembershipError(entity, trait);
  }
}

export const createTraitMembershipError = (entity: Entity, trait: Trait, setting = false): Error => {
  return new Error(
    `Koota: [TRAIT_PRESENT] Add the trait before ${setting ? 'setting it' : 'changing or writing it'}. Entity ${entity}, trait ${trait.id}.`
  );
};

export /* @inline @pure */ function hasTraitMembership(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait
): boolean {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (!instance) return false;
  return holdsTrait(ctx, getEntityId(entity), instance);
}

/**
 * Stamps are the record change detection reads. An Added query reads when an entity last gained a
 * trait or pair, and a Changed query reads when it last gained or wrote it. A trait keeps a table
 * for each of the two only while a tracking query reads it. Each tracked pair keeps the one table
 * its query reads. Nothing is recorded that nobody reads.
 */

/**
 * Writes one stamp. After its 1024 stamps a page holds the newest stamp of each block of
 * sixteen entities, and after those the newest of each group of eight blocks. A reader passes
 * over the groups and blocks nothing has happened in.
 */
export /* @inline */ function writeStamp(pages: Stamps, eid: number, value: number) {
  writePageStamp(readStampPage(pages, eid), eid, value);
}

/** A table of stamps that holds no page yet. */
export function createStamps(): Stamps {
  const pages = [] as unknown as Stamps;
  pages.held = [];
  return pages;
}

/**
 * Makes a page of stamps and lists its id among the pages the table holds, lowest first. A
 * reader walks that list, so finding what is new costs the same wherever the ids start.
 */
export function openStampPage(pages: Stamps, pageId: number): Float64Array {
  const held = pages.held;
  let at = held.length;
  held.push(pageId);
  for (; at > 0 && held[at - 1] > pageId; at--) held[at] = held[at - 1];
  held[at] = pageId;
  return setPage(pages, pageId, new Float64Array(1096));
}

/** The page of an entity's stamp, made when it is not there. */
export /* @inline */ function readStampPage(pages: Stamps, eid: number): Float64Array {
  return pages[eid >>> 10] ?? openStampPage(pages, eid >>> 10);
}

/** Writes one stamp into its page, for a caller that stamps many entities of one page. */
export /* @inline */ function writePageStamp(page: Float64Array, eid: number, value: number) {
  const slot = eid & 1023;
  page[slot] = value;
  page[1024 + (slot >> 4)] = value;
  page[1088 + (slot >> 7)] = value;
}

/** Writes one stamp and leaves its block as it is, for a table nobody reads by block. */
export /* @inline */ function setStamp(pages: Stamps, eid: number, value: number) {
  (pages[eid >>> 10] ?? openStampPage(pages, eid >>> 10))[eid & 1023] = value;
}

/** Zero for an entity nothing was recorded for. */
export /* @inline @pure */ function readStamp(pages: Stamps, eid: number): number {
  const page = pages[eid >>> 10];
  return page === undefined ? 0 : page[eid & 1023];
}

/**
 * Marks each entity with a stamp later than a count, in the pages of marks a tracking reader keeps.
 * Returns how many it marked that were not marked before, and stops at the end of the block that
 * reaches a limit.
 */
export function markNewStamps(
  pages: Stamps,
  since: number,
  marks: Uint32Array[],
  limit: number
): number {
  const held = pages.held;
  let count = 0;
  for (let h = 0; h < held.length; h++) {
    const p = held[h];
    const page = pages[p];
    for (let group = 0; group < 8; group++) {
      if (page[1088 + group] <= since) continue;
      for (let block = group << 3, end = block + 8; block < end; block++) {
        if (page[1024 + block] <= since) continue;
        const marked = marks[p] ?? setPage(marks, p, new Uint32Array(33));
        const word = block >> 1;
        let bits = marked[word] | 0;
        for (let i = block << 4, last = i + 16; i < last; i++) {
          const bit = 1 << (i & 31);
          if (page[i] <= since || (bits & bit) !== 0) continue;
          bits |= bit;
          count++;
        }
        marked[word] = bits;
        marked[32] |= 1 << word;
        if (count >= limit) return count;
      }
    }
  }
  return count;
}

/**
 * Records an event in the tables the trait keeps. A gain also counts as a write, a loss as neither.
 * Readers are told of each gain, so only the table of writes keeps its blocks.
 */
export function stampTrait(ctx: WorldContext, instance: TraitInstance, eid: number, type: EventType) {
  if (instance.loss !== undefined) stampLoss(ctx, instance.loss, eid, type);
  if (type === 'remove') return;
  const { addedStamps, changedStamps } = instance;
  if (type === 'add' && addedStamps !== null) setStamp(addedStamps, eid, ctx.reads);
  if (changedStamps !== null) writeStamp(changedStamps, eid, ctx.reads);
}

/**
 * Has a living entity gain the loss tag of a trait it lost and give it up when it gains the trait
 * back. Destroy records no event, so it leaves no tag.
 */
function stampLoss(ctx: WorldContext, loss: TraitInstance, eid: number, type: EventType) {
  if (type === 'remove') {
    holdEntityMembership(eid, loss);
    if (loss.addedStamps !== null) setStamp(loss.addedStamps, eid, ctx.reads);
  } else if (holdsTrait(ctx, eid, loss)) dropEntityMembership(eid, loss);
}

/**
 * Starts the table a new tracking query reads, unless another query already reads it. Entities that
 * hold the trait count as having gained it now, which is what a new reader is offered.
 */
export function startStamps(
  ctx: WorldContext,
  instance: TraitInstance,
  type: 'add' | 'change'
): Stamps {
  const key = type === 'add' ? 'addedStamps' : 'changedStamps';
  const kept = instance[key];
  if (kept !== null) return kept;
  const stamps = (instance[key] = createStamps());
  const { dense, aliveCount } = ctx.entityIndex;
  for (let i = 0; i < aliveCount; i++) {
    const eid = getEntityId(dense[i]);
    if (holdsTrait(ctx, eid, instance)) setStamp(stamps, eid, ctx.reads);
  }
  if (type === 'change') watchWrites(ctx, instance);
  return stamps;
}

/** Ends a table no query reads any more. syncTraitQuiet stops the watching of writes after it. */
export function endStamps(instance: TraitInstance, type: 'add' | 'change') {
  if (type === 'add') instance.addedStamps = null;
  else instance.changedStamps = null;
}

/**
 * Has writes to the trait reported from here on. A walk that found nothing watched looks again when
 * the tracking revision moves. The last reader to leave ends it through syncTraitQuiet.
 */
export function watchWrites(ctx: WorldContext, instance: TraitInstance) {
  if (instance.watched) return;
  instance.watched = true;
  ctx.trackingRevision++;
}
