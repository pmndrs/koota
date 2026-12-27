import type { Archetype } from '../../../archetypes/archetypes';
import { useKeptState } from '../ui/use-kept-state';
import { useLiveList } from '../use-app-data';

/**
 * The archetypes that were in use at any time since the view was opened. Some entities change
 * archetype all the time, so one that was seen in use keeps its place.
 */
export function useSeenArchetypes(archetypes: Archetype[]): Archetype[] {
  const [seen] = useKeptState('seen', () => new WeakSet<Archetype>());
  return useLiveList(() => {
    for (const archetype of archetypes) if (archetype.entities.length > 0) seen.add(archetype);
    return archetypes.filter((archetype) => seen.has(archetype));
  });
}
