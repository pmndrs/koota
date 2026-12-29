import type { Archetype } from '../../../archetypes/archetypes';
import { followList } from '../app-data';
import { createKeptState } from '../ui/kept-state';
import { oncePerReading } from '../ui/refresh';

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

/**
 * Tells the archetypes that entities come to and are gone from by the time they are read.
 * Each has a score that rises when entities came and went between two readings, and falls faster when
 * one is found in there. It has a limit both ways, so an archetype is told by what happens in it now
 * and one that entities enter and leave many times a second does not change back and forth.
 */
export function followPassing(archetypes: () => Archetype[]): (archetype: Archetype) => boolean {
  const scores = createKeptState('passing', new WeakMap<Archetype, number>())();
  // What happened while the view was closed is not known.
  const versions = new WeakMap<Archetype, number>();
  const read = oncePerReading(() => {
    for (const archetype of archetypes()) {
      const { entities, version } = archetype;
      const last = versions.get(archetype) ?? version;
      const score = scores.get(archetype) ?? 0;
      if (entities.length > 0) scores.set(archetype, Math.max(-20, score - 5));
      else if (version !== last) scores.set(archetype, Math.min(20, score + 1));
      versions.set(archetype, version);
    }
  });
  return (archetype) => {
    read();
    return (scores.get(archetype) ?? 0) > 0;
  };
}
