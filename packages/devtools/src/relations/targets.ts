import { $internal, type Trait, type World } from '@koota/core';
import { NO_TARGET } from '@koota/core/src/relation/target-pages';

/** Whether an entity can have several targets of a relation at once. */
export function hasManyTargets(trait: Trait): boolean {
  return trait[$internal].relation?.[$internal].exclusive === false;
}

/** How many targets the entities of the world have together. */
export function readLinkCount(world: World, trait: Trait): number {
  const { traitInstances, entityIndex } = world[$internal];
  const pages = traitInstances[trait.id]?.relationTargets;
  let count = 0;
  for (const page of entityIndex.ownedPages) {
    for (const targets of pages?.[page] ?? []) {
      if (targets === undefined || targets === NO_TARGET) continue;
      count += Array.isArray(targets) ? targets.length : 1;
    }
  }
  return count;
}
