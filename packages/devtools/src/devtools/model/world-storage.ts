import { $internal, type World } from '@koota/core';
import { devtoolsTraits } from '../../traits';
import { readEntityCount } from './membership';

export interface WorldStorage {
  entities: number;
  entityPages: number;
  entityCapacity: number;
  archetypes: number;
  emptyArchetypes: number;
  rowCapacity: number;
  tableTraits: number;
  sparseTraits: number;
  queries: number;
  trackingQueries: number;
}

/**
 * The storage signals that are useful at a glance. Many archetypes with few entities each, or
 * room for many more rows than are used, mean that the world is fragmented.
 */
export function readWorldStorage(world: World): WorldStorage {
  const { archetypes, entityIndex, traitInstances, queriesHashMap } = world[$internal];
  const { nodes } = archetypes;
  const entityPages = entityIndex.ownedPages.length;

  let tableTraits = 0;
  let sparseTraits = 0;
  for (const trait of world.traits) {
    if (devtoolsTraits.has(trait)) continue;
    if (traitInstances[trait.id]!.splits) tableTraits++;
    else sparseTraits++;
  }

  return {
    entities: readEntityCount(world),
    entityPages,
    entityCapacity: entityPages * 1024,
    archetypes: nodes.length,
    emptyArchetypes: nodes.filter((node) => node.entities.length === 0).length,
    rowCapacity: nodes.reduce((sum, node) => sum + node.capacity, 0),
    tableTraits,
    sparseTraits,
    queries: queriesHashMap.size,
    trackingQueries: [...queriesHashMap.values()].filter((query) => query.isTracking).length,
  };
}
