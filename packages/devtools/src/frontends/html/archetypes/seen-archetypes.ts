import type { Archetype } from '../../../archetypes/archetypes';
import { followList } from '../app-data';
import { createKeptState } from '../ui/kept-state';

/**
 * The archetypes that were in use at any time since the view was opened. Some entities change
 * archetype all the time, so one that was seen in use keeps its place.
 */
export function followSeenArchetypes(archetypes: () => Archetype[]): () => Archetype[] {
  const seen = createKeptState('seen', new WeakSet<Archetype>());
  return followList(() => {
    for (const archetype of archetypes()) if (archetype.entities.length > 0) seen().add(archetype);
    return archetypes().filter((archetype) => seen().has(archetype));
  });
}
