import { isTraitQuiet } from '../archetype/graph';
import { markRow, unmarkRow } from '../archetype/marks';
import { readArchetypeId } from '../archetype/row-pages';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { listeners } from '../hook/hook';
import { $internal } from '../internal';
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
  const page = instance.masks[eid >>> 10];
  const slot = (eid & 1023) << 2;
  page[slot] &= ~instance.bitflag;
  instance.membership++;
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
 * What a world keeps by entity id, as a quiet destroy of many entities sees it. 0 when no trait is
 * kept that way, 1 when each one is a plain trait nobody listens to and 2 when some trait is not,
 * so that each entity has to be asked what it holds.
 */
export function getMembershipLoudness(ctx: WorldContext): number {
  let loudness = 0;
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    if (instance.splits) continue;
    if (trait[$internal].kind !== 'trait' || !isTraitQuiet(instance)) return 2;
    loudness = 1;
  }
  return loudness;
}

/** Whether every trait an entity holds by entity id is a plain one nobody listens to. */
export function holdsQuietMembership(ctx: WorldContext, pageId: number, slot: number) {
  if (ctx.removalMasksAt !== listeners.revision) collectRemovalMasks(ctx);
  const masks = ctx.removalMasks;
  for (let i = 0; i < masks.length; i += 2) {
    if ((ctx.entityMasks[masks[i]][pageId][slot] & masks[i + 1]) !== 0) return false;
  }
  return true;
}

/** Only sparse memberships set these bits. Include table traits in case their storage changes. */
function collectRemovalMasks(ctx: WorldContext) {
  const masks = ctx.removalMasks;
  let count = 0;
  for (let g = 0; g < ctx.traitsByBit.length; g++) {
    const traits = ctx.traitsByBit[g];
    if (!traits) continue;
    let mask = 0;
    for (let i = 0; i < traits.length; i++) {
      const instance = traits[i];
      if (instance && (instance.trait[$internal].kind !== 'trait' || !isTraitQuiet(instance)))
        mask |= instance.bitflag;
    }
    if (mask) {
      masks[count++] = g;
      masks[count++] = mask;
    }
  }
  while (masks.length > count) masks.pop();
  ctx.removalMasksAt = listeners.revision;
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
      const remove = instance.trait[$internal].remove;
      if (remove !== noop) remove(eid, instance.store);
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
 * when the entity last gained something and when that was last gained or written. A trait keeps
 * stamps while a tracking query names it, and so does each pair such a query tracks. Nothing is
 * recorded for a trait nobody tracks.
 */

export function createStamps(changes = true): Stamps {
  return { added: [], changed: changes ? [] : null };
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

/** Records one event for an entity. A gain also counts as a write and a loss leaves no stamp. */
export function stampEvent(ctx: WorldContext, stamps: Stamps, eid: number, type: EventType) {
  if (type === 'remove') return;
  const now = ctx.reads;
  if (type === 'add') writeStamp(stamps.added, eid, now);
  if (stamps.changed !== null) writeStamp(stamps.changed, eid, now);
}

/**
 * Starts the stamps of a trait a tracking query names. Entities that hold the trait count as
 * having gained it now, which is what a new reader is offered. The stamps end when the last
 * tracking query on the trait goes away.
 */
export function ensureTraitStamps(ctx: WorldContext, instance: TraitInstance, changes = true) {
  if (changes) instance.watched = true;
  if (instance.stamps !== null) {
    // A new reader sees existing holders once. Their additions already record that baseline.
    const stamps = instance.stamps;
    if (changes && stamps.changed === null) stamps.changed = stamps.added.map((page) => page.slice());
    return;
  }
  const stamps = (instance.stamps = createStamps(changes));
  const now = ctx.reads;
  const { dense, aliveCount } = ctx.entityIndex;
  for (let i = 0; i < aliveCount; i++) {
    const eid = getEntityId(dense[i]);
    if (holdsTrait(ctx, eid, instance)) {
      writeStamp(stamps.added, eid, now);
      if (stamps.changed !== null) writeStamp(stamps.changed, eid, now);
    }
  }
}
