import type { Archetype } from '../../../archetypes/archetypes';
import { useKeptState } from '../ui/use-kept-state';

/**
 * The archetypes that were in use at any time since the view was opened. Some entities change
 * archetype all the time, so one that was seen in use keeps its place.
 */
export function useSeenArchetypes(archetypes: Archetype[]): WeakSet<Archetype> {
  const [seen] = useKeptState('seen', () => new WeakSet<Archetype>());
  for (const archetype of archetypes) if (archetype.entities.length > 0) seen.add(archetype);
  return seen;
}
