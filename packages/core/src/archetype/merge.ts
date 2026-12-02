import { getEntityId } from '../entity/handle';
import { dropColumns } from '../storage/table';
import type { TraitInstance } from '../trait/types';
import { stepArchetype } from './graph';
import { moveRow } from './rows';
import type { Archetype, ArchetypeGraph } from './types';

/**
 * Takes a trait out of a world's tables. Every archetype that holds it gives its rows to the
 * archetype without it, so the entities that differ only by the trait sit side by side again. The
 * caller reads each entity's value before its row moves and stores it afterwards, wherever the
 * trait lives now. The emptied archetypes give back their ids and columns. Nothing is told, since
 * no entity gains or loses anything.
 */
export function leaveTables(
  graph: ArchetypeGraph,
  instance: TraitInstance,
  read: (eid: number) => unknown,
  write: (eid: number, value: unknown) => void
) {
  const { generationId, bitflag, edge } = instance;
  const emptied: Archetype[] = [];
  for (let i = 0; i < graph.nodes.length; i++) {
    const node = graph.nodes[i];
    if ((node.words[generationId] & bitflag) !== 0) emptied.push(node);
  }
  for (let i = 0; i < emptied.length; i++) {
    const from = emptied[i];
    // The archetype the rows join has every column the two share.
    const to = stepArchetype(graph, from, instance);
    const entities = from.entities;
    // The last row leaves first, so no row is moved up to fill a hole.
    for (let row = entities.length - 1; row >= 0; row--) {
      const entity = entities[row];
      const eid = getEntityId(entity);
      const value = read(eid);
      moveRow(graph, entity, eid, to, to, false);
      write(eid, value);
    }
    // The count of rows that came and went here goes with them, and one more for the archetype
    // itself. A reader that adds up its archetypes and their counts then sees a sum that still
    // only rises.
    to.version += from.version + 1;
  }
  const space = graph.space;
  for (let i = 0; i < emptied.length; i++) {
    const { id, instances, words } = emptied[i];
    for (let j = 0; j < instances.length; j++) {
      const member = instances[j];
      // The trait that leaves drops its whole table at once.
      if (member === instance) continue;
      member.inArchetype[id] = false;
      dropColumns(member.store, id);
    }
    space.byId[id] = undefined;
    graph.retired.push(id);
    graph.byKey.delete(words.join(','));
    graph.nodes.splice(graph.nodes.indexOf(emptied[i]), 1);
  }
  for (let i = 0; i < graph.nodes.length; i++) graph.nodes[i].edges[edge] = undefined;
  graph.revision++;
  for (let i = 0; i < graph.merged.length; i++) graph.merged[i]();
}
