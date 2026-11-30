import { $held, $read, $write } from '../internal';
import {
  createColumnSet,
  createEntityReader,
  createEntityWriter,
  createTableStore,
  dropColumns,
  padTableStore,
} from '../storage/table';
import type { Trait, TraitInstance } from '../trait/types';
import type { Archetype, ArchetypeGraph, ArchetypeSpace, TraitTable } from './types';

/**
 * The page of rows for an entity page nothing has been placed on. Always reads as 0. Never write
 * to it directly.
 */
export const EMPTY_ROW_PAGE: Uint32Array = new Uint32Array(2048);

export function createArchetype(id: number, words: number[], instances: TraitInstance[]): Archetype {
  return {
    id,
    words,
    edges: [],
    instances,
    quiet: false,
    quietAt: -1,
    columns: createColumnSet(instances),
    entities: [],
    capacity: 0,
    marks: [],
    markHeads: [],
    markCounts: [],
    markCount: 0,
    version: 0,
  };
}

/** A space with no archetypes yet. Id 0 holds one with no traits, which answers for no row. */
export function createArchetypeSpace(): ArchetypeSpace {
  return { byId: [createArchetype(0, [], [])], free: [], rows: [], tables: new Map() };
}

/** The space of every world whose entities carry methods. */
export const sharedSpace: ArchetypeSpace = /* @__PURE__ */ createArchetypeSpace();

/** Its rows, which an entity method reads directly. */
export const sharedRows: Uint32Array[] = sharedSpace.rows;

/**
 * The table a table trait has in a space, made the first time a world of the space registers the
 * trait. The shared space's reader and membership list are also put on the trait itself, where
 * entity methods find them.
 */
export function ensureTraitTable(space: ArchetypeSpace, trait: Trait): TraitTable {
  let table = space.tables.get(trait.id);
  if (table === undefined) {
    const ids = space.byId.length;
    const store = createTableStore(trait, ids);
    const inArchetype: boolean[] = [];
    for (let id = 0; id < ids; id++) inArchetype.push(false);
    table = { inArchetype, store };
    space.tables.set(trait.id, table);
    // Only the shared space is reached by entity id alone, so only it compiles the two.
    if (space === sharedSpace) {
      const direct = trait as {
        [$read]?: (eid: number, out?: Record<string, unknown>) => unknown;
        [$write]?: (eid: number, value: unknown) => boolean | undefined;
        [$held]?: boolean[];
      };
      const read = createEntityReader(trait, space.rows, store);
      const write = createEntityWriter(trait, space.rows, store);
      if (read !== undefined) direct[$read] = read;
      if (write !== undefined) direct[$write] = write;
      direct[$held] = inArchetype;
    }
  }
  return table;
}

/**
 * Takes an id for a new archetype. A new id makes every trait's lists one longer, so they stay as
 * long as the space and a read of one is always in bounds. An id that was given back comes with
 * its entries already empty.
 */
export function claimArchetypeId(space: ArchetypeSpace): number {
  if (space.free.length !== 0) return space.free.pop()!;
  for (const table of space.tables.values()) {
    table.inArchetype.push(false);
    padTableStore(table.store);
  }
  return space.byId.push(undefined) - 1;
}

/**
 * Gives back what a world holds in a space other worlds go on using: the ids and columns of its
 * archetypes and the rows of its entity pages.
 */
export function releaseArchetypes(graph: ArchetypeGraph, ownedPages: number[]) {
  const { space, nodes } = graph;
  for (let i = 0; i < nodes.length; i++) {
    const { id, instances } = nodes[i];
    for (let j = 0; j < instances.length; j++) {
      instances[j].inArchetype[id] = false;
      dropColumns(instances[j].store, id);
    }
    space.byId[id] = undefined;
    space.free.push(id);
  }
  for (const page of ownedPages) space.rows[page] = EMPTY_ROW_PAGE;
}
