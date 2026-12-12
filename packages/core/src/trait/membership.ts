import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { createMaskPage, EMPTY_MASK_PAGE, REMOVED_WORD } from './mask-table';
import { getTraitInstance } from './registry';
import type { Trait, TraitInstance } from './types';

/** Set membership and advance revisions without reconciling queries. */
/** @inline */
export function setTraitMembership(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const eid = getEntityId(entity);
  const generation = instance.masks;
  let page = generation[eid >>> 10];
  if (page === EMPTY_MASK_PAGE) page = createMaskPage(generation, eid >>> 10);
  page[(eid & 1023) << 2] |= instance.bitflag;
  instance.version++;
}

/**
 * The same set for a caller that adds several traits to one entity and already holds its mask
 * page id and slot.
 */
export function setTraitMembershipAt(instance: TraitInstance, pageId: number, slot: number) {
  const generation = instance.masks;
  let page = generation[pageId];
  if (page === EMPTY_MASK_PAGE) page = createMaskPage(generation, pageId);
  page[slot] |= instance.bitflag;
  instance.version++;
}

/** Clear held membership and record the loss without reconciling queries. */
/** @inline */
export function clearTraitMembership(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const eid = getEntityId(entity);
  const page = instance.masks[eid >>> 10];
  const slot = (eid & 1023) << 2;
  const bitflag = instance.bitflag;
  page[slot] &= ~bitflag;
  page[slot + REMOVED_WORD] |= bitflag;
  instance.version++;
}

/** Throws unless the entity holds the trait. */
export /* @inline */ function assertTraitMembership(ctx: WorldContext, entity: Entity, trait: Trait) {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  const eid = getEntityId(entity);
  if (
    instance === undefined ||
    (instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0
  ) {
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
  if (instance === undefined) return false;
  const eid = getEntityId(entity);
  return !!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag);
}
