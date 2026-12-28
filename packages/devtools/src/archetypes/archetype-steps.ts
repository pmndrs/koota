import type { World } from '@koota/core';
import { getTraitName } from '../traits/trait-info';
import { getTraits, nestArchetypes, sortArchetypeTraits } from './archetype-groups';
import type { Archetype } from './archetypes';

export interface ArchetypeStep {
  /** Null for a step that only has what those below it share. */
  archetype: Archetype | null;
  /** The traits it adds to the step above it. The first of a path lists all it holds. */
  names: string[];
  children: ArchetypeStep[];
}

/**
 * Joins archetypes to one tree, in which every step down adds traits. When none of them is above all
 * of the others, it starts with the traits they share.
 */
export function joinArchetypes(world: World, archetypes: Archetype[]): ArchetypeStep[] {
  if (archetypes.length === 0) return [];
  const shared = sortArchetypeTraits(world, archetypes[0]).filter((trait) =>
    archetypes.every((archetype) => getTraits(archetype).includes(trait))
  );
  const paths = nestArchetypes({ tag: null, shared, archetypes });
  if (paths.length === 1 || shared.length === 0) return paths;

  // Each path names what it shares after what sets it apart.
  const children = paths.map((path) => ({ ...path, names: path.names.slice(0, -shared.length) }));
  return [{ archetype: null, names: shared.map(getTraitName), children }];
}
