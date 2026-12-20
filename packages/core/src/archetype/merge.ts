import { getEntityId } from '../entity/handle';
import { dropColumns } from '../storage/table';
import type { TraitInstance } from '../trait/types';
import { stepArchetype } from './graph';
import { moveRow } from './rows';
import { clearSpawnLists } from './spawn-list';
import type { Archetype, ArchetypeGraph } from './types';

/**
 * Takes a trait out of a world's tables. Every archetype that holds it gives its rows to the
 * archetype without it, so the entities that differ only by the trait sit side by side again. The
 * caller reads each entity's value before its row moves and stores it afterwards, wherever the
 * trait lives now. The emptied archetypes give back their ids and columns and are returned.
 * No hook runs, since no entity gains or loses anything.
 */
export function leaveTables(
  graph: ArchetypeGraph,
  instance: TraitInstance,
  read: (eid: number) => unknown,
  write: (eid: number, value: unknown) => void
) {
  const { generationId, bitflag, edge } = instance;
  const emptied: Archetype[] = [];
  const nodes = graph.nodes;
  const count = nodes.length;
  for (let i = 0; i < count; i++) {
    const from = nodes[i];
    if ((from.words[generationId] & bitflag) === 0) continue;
    emptied.push(from);
    // An empty intermediate table can retire without creating another empty one.
    const entities = from.entities;
    if (entities.length === 0) continue;
    // The archetype the rows join has every column the two share.
    const to = stepArchetype(graph, from, instance);
    // The last row leaves first, so no row is moved up to fill a hole.
    for (let row = entities.length - 1; row >= 0; row--) {
      const entity = entities[row];
      const eid = getEntityId(entity);
      const value = read(eid);
      moveRow(graph, entity, eid, to, to, false);
      write(eid, value);
    }
    // The count of rows that came and went here goes with them.
    to.version += from.version + 2;
  }
  const space = graph.space;
  for (let i = 0; i < emptied.length; i++) {
    const { id, instances, words } = emptied[i];
    for (let j = 0; j < instances.length; j++) {
      const member = instances[j];
      // The caller decides what becomes of the columns of the trait that leaves.
      if (member === instance) continue;
      member.inArchetype[id] = false;
      dropColumns(member.store, id);
    }
    space.byId[id] = undefined;
    graph.retired.push(id);
    graph.byKey.delete(words.join(','));
  }
  // Compact in place, keeping the order of surviving tables and any new destinations.
  let kept = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (space.byId[node.id] === undefined) continue;
    node.edges[edge] = undefined;
    nodes[kept++] = node;
  }
  nodes.length = kept;
  clearSpawnLists(graph);
  graph.revision++;
  return emptied;
}

/**
 * Brings a trait back into a world's tables. Every entity that holds it moves to the archetype
 * that has it, so its holders sit apart from the entities that lack it again. The caller takes
 * each entity's value from where the trait was kept before the row moves and writes it into the
 * new row. No hook runs, since no entity gains or loses anything.
 */
export function enterTables(
  graph: ArchetypeGraph,
  instance: TraitInstance,
  take: (eid: number) => unknown,
  write: (archetype: number, row: number, value: unknown) => void
) {
  const { masks, bitflag } = instance;
  // An archetype made here holds the trait already, so only those there now are gone through.
  const count = graph.nodes.length;
  for (let i = 0; i < count; i++) {
    const from = graph.nodes[i];
    const entities = from.entities;
    let to: Archetype | undefined;
    // The last row leaves first, so the row that fills a hole has been looked at.
    for (let row = entities.length - 1; row >= 0; row--) {
      const entity = entities[row];
      const eid = getEntityId(entity);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) === 0) continue;
      const value = take(eid);
      to ??= stepArchetype(graph, from, instance);
      write(to.id, moveRow(graph, entity, eid, to, from, false), value);
    }
    if (to !== undefined) to.version += from.version + 2;
  }
  clearSpawnLists(graph);
  graph.revision++;
}
