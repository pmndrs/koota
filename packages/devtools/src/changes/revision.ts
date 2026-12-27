import { $internal, isOrderedTrait, type Trait, type World } from '@koota/core';
import { devtoolsTraits } from '../tags/traits';

/**
 * A number that moves when the part of a world a view shows may have changed.
 *
 * Koota keeps these counters for itself, so reading one costs the app nothing. A hook would. A
 * trait with a hook on it is no longer quiet, and every spawn, destroy, add and remove that
 * touches it takes the slower path that publishes the change.
 */
export type Revision = (world: World) => number | string;

/** Moves when an entity is spawned, destroyed or changes archetype. */
export const rowRevision = (world: World): number => world[$internal].archetypes.revision;

/** Whether a new target, key or order is a write to a trait that the entity already holds. */
function isLink(trait: Trait): boolean {
  const { kind } = trait[$internal];
  return kind === 'relation' || kind === 'identifier' || isOrderedTrait(trait);
}

/**
 * Moves when an entity gains or loses a trait, a relation target, an identifier key or a state, and
 * when a hot update changes the fields of a trait.
 */
export const membershipRevision = (world: World): number => {
  let revision = rowRevision(world);
  for (const trait of world.traits) {
    if (devtoolsTraits.has(trait)) continue;
    const instance = world[$internal].traitInstances[trait.id]!;
    const { schemaId = 0 } = instance.context;
    revision += schemaId + (isLink(trait) ? instance.version : instance.membership);
  }
  return revision;
};

/** Moves when an entity gains or loses a sparse trait and lives on. */
export function holderRevision(trait: Trait): Revision {
  return (world) => world[$internal].traitInstances[trait.id]?.membership ?? 0;
}

/** Moves when an entity gains or loses any sparse trait and lives on. */
export const sparseRevision: Revision = (world) => {
  let revision = 0;
  for (const instance of world[$internal].traitInstances) {
    if (instance?.splits === false) revision += instance.membership;
  }
  return revision;
};

/** Moves when what a trait leads to may have changed, or what kind of data it has. */
export function linkRevision(trait: Trait): Revision {
  return (world) => {
    const instance = world[$internal].traitInstances[trait.id];
    if (instance === undefined) return 0;
    return (instance.context.schemaId ?? 0) + (isLink(trait) ? instance.version : 0);
  };
}

/** Moves when the number of entities, archetypes or queries may have changed. */
const countRevision: Revision = (world) =>
  `${rowRevision(world)}/${world[$internal].queriesHashMap.size}`;

/**
 * Moves when a trait may churn more or less. Koota counts the removals of a trait for less with
 * every window of 64 rounds of the app's schedule.
 */
export const churnRevision: Revision = (world) =>
  `${countRevision(world)}/${world.traits.size}/${world[$internal].round >> 6}`;

/**
 * Moves when a query is added or its result may have changed. A result that koota lists can also
 * depend on written values, so its own version is counted as well.
 */
export const queryRevision: Revision = (world) => {
  const { queriesHashMap } = world[$internal];
  let revision = membershipRevision(world);
  for (const query of queriesHashMap.values()) if (query.listed) revision += query.version;
  return `${revision}/${queriesHashMap.size}`;
};

/** Moves when the trait may have been written on any entity. */
export function valueRevision(trait: Trait): Revision {
  return (world) => world[$internal].traitInstances[trait.id]?.version ?? 0;
}

/**
 * Returns a function that tells whether the revision moved since it was last asked. A reset
 * starts every counter over and a destroyed world leaves them where they were, so the graph a
 * reset replaces and the end of the world are compared as well.
 */
export function trackRevision(world: World, revision: Revision): () => boolean {
  const read = () => {
    const { archetypes, destroyed } = world[$internal];
    return [archetypes, destroyed, revision(world)] as const;
  };
  let seen = read();
  return () => {
    const next = read();
    if (next.every((value, i) => value === seen[i])) return false;
    seen = next;
    return true;
  };
}
