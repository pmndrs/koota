import type { Entity, Trait, World } from '@koota/core';
import { followEntityTraits, followList } from '../app-data';
import { getAppWorld } from '../app-world';

export interface LingeringTraits {
  /** The traits on the entity and those that have only just gone. */
  list: () => Trait[];
  isGone: (trait: Trait) => boolean;
  /** Lets go of a trait right away. */
  drop: (trait: Trait) => void;
}

/**
 * Reads something of a trait on an entity, and gives what it last was once the trait is gone. An
 * input in a row that lingers can still ask for it.
 */
export function readLast<T>(world: World, entity: Entity, trait: Trait, read: () => T): () => T {
  let last: { value: T } | undefined;
  return () => {
    if (!last || (world.has(entity) && world.has(entity, trait))) last = { value: read() };
    return last.value;
  };
}

/**
 * Follows the traits on an entity. One that goes away is kept for two seconds, so a trait that
 * comes and goes all the time does not move the others.
 */
export function followLingeringTraits(entity: Entity): LingeringTraits {
  const traits = followEntityTraits(getAppWorld(), entity);
  /** When each trait was found gone, or null while it is there. */
  const goneSince = new Map<Trait, number | null>();

  const list = followList(() => {
    const now = performance.now();
    for (const [trait, since] of goneSince) {
      if (since === null) goneSince.set(trait, now);
      else if (now - since > 2000) goneSince.delete(trait);
    }
    for (const trait of traits()) goneSince.set(trait, null);
    return [...goneSince.keys()];
  });

  return {
    list,
    isGone: (trait) => goneSince.get(trait) !== null,
    drop: (trait) => goneSince.delete(trait),
  };
}
