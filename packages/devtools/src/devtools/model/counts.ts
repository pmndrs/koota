import { $internal, type World } from '@koota/core';
import { readEntityCount } from './membership';

/** How much of everything the world has. It only reads lengths, so it can follow every change. */
export function readCounts(world: World) {
  const { archetypes, queriesHashMap, destroyed } = world[$internal];
  return {
    entities: readEntityCount(world),
    archetypes: destroyed ? 0 : archetypes.nodes.length,
    queries: destroyed ? 0 : queriesHashMap.size,
  };
}
