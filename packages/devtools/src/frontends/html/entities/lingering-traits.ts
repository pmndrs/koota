import type { Entity, Trait } from '@koota/core';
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
