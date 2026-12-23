import { $internal, type World } from '@koota/core';
import { devtoolsTraits } from '../../traits';
import { readArchetypes } from './archetypes';
import { readEntityCount } from './membership';
import { readQueries, readQueryCount } from './queries';
import { getTraitStorage, getTraitType } from './trait-info';

/** How much of everything the world has. It only reads lengths, so it can follow every change. */
export function readCounts(world: World) {
  const { archetypes, queriesHashMap, destroyed } = world[$internal];
  return {
    entities: readEntityCount(world),
    archetypes: destroyed ? 0 : archetypes.nodes.length,
    queries: destroyed ? 0 : queriesHashMap.size,
  };
}

/** The counts with the one detail worth knowing about each. */
export function readOverview(world: World) {
  const traits = [...world.traits].filter((trait) => !devtoolsTraits.has(trait));
  const archetypes = readArchetypes(world);
  // A query on the world alone never has entities to match.
  const queries = readQueries(world).filter((query) => !query.ofWorld);

  return {
    ...readCounts(world),
    traits: traits.length,
    relations: traits.filter((trait) => getTraitType(trait) === 'rel').length,
    emptyArchetypes: archetypes.filter(({ entities }) => entities.length === 0).length,
    sparseTraits: traits.filter((trait) => getTraitStorage(world, trait) !== 'table').length,
    emptyQueries: queries.filter((query) => readQueryCount(world, query) === 0).length,
  };
}
