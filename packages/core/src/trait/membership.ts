import { isTraitQuiet } from '../archetype/graph';
import { markRow, unmarkRow } from '../archetype/marks';
import { readArchetypeId } from '../archetype/row-pages';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { EventType } from '../query/types';
import type { WorldContext } from '../world/types';
import { createMaskPage, EMPTY_MASK_PAGE, REMOVED_WORD } from './mask-table';
import { getTraitInstance } from './registry';
import type { Stamps, Trait, TraitInstance } from './types';

/**
 * Whether an entity holds a trait is recorded once. For a table trait the record is the entity's
 * row, whose archetype holds the trait or does not. For a trait stored by entity id it is a bit
 * in the entity's mask words. The words beside it mark removals for both kinds.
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
  page[(eid & 1023) << 2] |= instance.bitflag;
  instance.membership++;
  if (instance.marks !== null) markRow(instance.marks, eid);
  instance.version++;
}

/**
 * Records that an entity lost a trait and marks the removal. A table trait is recorded by the row
 * the move has already taken away, and its mark is only made when a tracker will read it.
 */
/** @inline */
export function dropTraitMembership(eid: number, instance: TraitInstance) {
  if (instance.splits) dropTableMembership(eid, instance);
  else dropEntityMembership(eid, instance);
}

/** @inline */
export function dropTableMembership(eid: number, instance: TraitInstance) {
  if (instance.trackingQueries.length !== 0) markRemoval(eid, instance);
  instance.version++;
}

/** @inline */
export function dropEntityMembership(eid: number, instance: TraitInstance) {
  const page = instance.masks[eid >>> 10];
  const slot = (eid & 1023) << 2;
  page[slot] &= ~instance.bitflag;
  page[slot + REMOVED_WORD] |= instance.bitflag;
  instance.membership++;
  if (instance.marks !== null) unmarkRow(instance.marks, eid);
  instance.version++;
}

/** Marks a trait as one the entity used to hold, on a page that may not have been written yet. */
export function markRemoval(eid: number, instance: TraitInstance) {
  const generation = instance.masks;
  let page = generation[eid >>> 10];
  if (page === EMPTY_MASK_PAGE) page = createMaskPage(generation, eid >>> 10);
  page[((eid & 1023) << 2) + REMOVED_WORD] |= instance.bitflag;
}

/**
 * Settles a removal once the trait's queries have let the entity go. The mark a removal leaves
 * is only kept for a trait with trackers, which read it. For any other trait it is dropped and a
 * value kept by entity id is released, so nothing about the removal outlives it.
 */
/** @inline */
export function settleRemoval(eid: number, instance: TraitInstance) {
  if (instance.trackingQueries.length !== 0) return;
  const page = instance.masks[eid >>> 10];
  if (page !== EMPTY_MASK_PAGE) page[((eid & 1023) << 2) + REMOVED_WORD] &= ~instance.bitflag;
  if (!instance.splits) instance.trait[$internal].clear?.(eid, instance.store);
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
    page[slot + REMOVED_WORD] |= instance.bitflag;
    instance.membership++;
  } else if (instance.trackingQueries.length !== 0) {
    markRemoval(eid, instance);
  }
  instance.version++;
}

/**
 * Finishes the membership of traits whose removal declined while their entity was destroyed.
 * The destroy clears their bits itself. They are given as the bits of one mask generation.
 */
export function dropDeclinedMembership(ctx: WorldContext, generation: number, bits: number) {
  const traits = ctx.traitsByBit[generation];
  while (bits !== 0) {
    const low = bits & -bits;
    bits &= ~low;
    const instance = traits[31 - Math.clz32(low)];
    instance.membership++;
  }
}

/**
 * Whether every trait an entity holds by entity id is a plain one nobody listens to, with no
 * removal left to settle.
 */
export function holdsQuietMembership(ctx: WorldContext, pageId: number, slot: number) {
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    if (page === EMPTY_MASK_PAGE) continue;
    if (page[slot + REMOVED_WORD] !== 0) return false;
    let bits = page[slot];
    const traits = ctx.traitsByBit[g];
    while (bits !== 0) {
      const low = bits & -bits;
      bits &= ~low;
      const instance = traits[31 - Math.clz32(low)];
      if (instance.trait[$internal].kind !== 'trait' || !isTraitQuiet(instance)) return false;
    }
  }
  return true;
}

/**
 * Lets go of the traits a quietly destroyed entity holds by entity id: the record of holding
 * them and any value they keep. The row that goes with the entity takes its marks.
 */
export function dropQuietMembership(ctx: WorldContext, eid: number, pageId: number, slot: number) {
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    let bits = page[slot];
    if (bits === 0) continue;
    page[slot] = 0;
    const traits = ctx.traitsByBit[g];
    while (bits !== 0) {
      const low = bits & -bits;
      bits &= ~low;
      const instance = traits[31 - Math.clz32(low)];
      instance.membership++;
      instance.version++;
      instance.trait[$internal].clear?.(eid, instance.store);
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
 * Stamps are the record change detection reads. For each entity they hold the world's read count
 * when the entity last gained something, when that was last gained or written, and when the
 * entity last lost it. A trait keeps stamps while a tracking query names it, and so does each
 * pair such a query tracks. Nothing is recorded for a trait nobody tracks.
 */

export function createStamps(): Stamps {
  return { added: [], changed: [], lost: [] };
}

/**
 * Writes one stamp. After its 1024 stamps a page holds the newest stamp of each block of
 * sixteen entities, and after those the newest of each group of eight blocks. A reader passes
 * over the groups and blocks nothing has happened in.
 */
export /* @inline */ function writeStamp(pages: Float64Array[], eid: number, value: number) {
  const page = (pages[eid >>> 10] ??= new Float64Array(1096));
  page[eid & 1023] = value;
  page[1024 + ((eid & 1023) >> 4)] = value;
  page[1088 + ((eid & 1023) >> 7)] = value;
}

/**
 * Writes one stamp and leaves its block as it is. For a table nobody reads by block, and for a
 * caller that touches the block itself once for several entities.
 */
export /* @inline */ function setStamp(pages: Float64Array[], eid: number, value: number) {
  (pages[eid >>> 10] ??= new Float64Array(1096))[eid & 1023] = value;
}

/**
 * Marks the block of an entity as new without a stamp. A reader then looks at the entity again,
 * which it must after the entity comes to pass the reader's other terms.
 */
export /* @inline */ function touchStampBlock(pages: Float64Array[], eid: number, value: number) {
  const page = pages[eid >>> 10];
  if (page === undefined) return;
  page[1024 + ((eid & 1023) >> 4)] = value;
  page[1088 + ((eid & 1023) >> 7)] = value;
}

/** Zero for an entity nothing was recorded for. */
export /* @inline @pure */ function readStamp(pages: Float64Array[], eid: number): number {
  const page = pages[eid >>> 10];
  return page === undefined ? 0 : page[eid & 1023];
}

/** Records one event for an entity. A gain also counts as a write. */
export function stampEvent(ctx: WorldContext, stamps: Stamps, eid: number, type: EventType) {
  const now = ctx.reads;
  if (type === 'remove') setStamp(stamps.lost, eid, now);
  else {
    if (type === 'add') writeStamp(stamps.added, eid, now);
    writeStamp(stamps.changed, eid, now);
  }
}

/** Forgets what a destroyed entity lost, so the next entity with its id has lost nothing. */
export function clearLostStamp(stamps: Stamps, eid: number) {
  const page = stamps.lost[eid >>> 10];
  if (page !== undefined) page[eid & 1023] = 0;
}

/**
 * Starts the stamps of a trait a tracking query names. Entities that hold the trait count as
 * having gained it now, and those that lost it and have not regained it as having lost it now,
 * which is what a new reader is offered. The stamps end when the last tracking query on the
 * trait goes away.
 */
export function ensureTraitStamps(ctx: WorldContext, instance: TraitInstance) {
  if (instance.stamps !== null) return;
  const stamps = (instance.stamps = createStamps());
  const now = ctx.reads;
  const { dense, aliveCount } = ctx.entityIndex;
  for (let i = 0; i < aliveCount; i++) {
    const eid = getEntityId(dense[i]);
    if (holdsTrait(ctx, eid, instance)) {
      writeStamp(stamps.added, eid, now);
      writeStamp(stamps.changed, eid, now);
    } else if (
      (instance.masks[eid >>> 10][((eid & 1023) << 2) + REMOVED_WORD] & instance.bitflag) !==
      0
    ) {
      setStamp(stamps.lost, eid, now);
    }
  }
}
