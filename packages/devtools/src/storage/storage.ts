import { $internal, type Entity, type Trait, type World } from '@koota/core';
import { NO_TARGET } from '@koota/core/src/relation/target-pages';
import { pickArchetypeGroups, readArchetypeGroups } from '../archetypes/archetype-groups';
import { type Archetype, readArchetypes } from '../archetypes/archetypes';
import { createSparseCounter, readSparseCounts } from '../entities/membership';
import { readSparseSize, readTableSize, sumSizes } from './memory';
import type { Revision } from '../changes/revision';
import { getTraitStorage, readTraits } from '../traits/trait-info';

/**
 * The world as storage. An archetype keeps the table traits of its entities in a table of its own,
 * with a row for each entity and a column for each field. A sparse trait has columns of its own
 * in which the row is the entity id.
 */

/**
 * The archetypes with a table, the largest first. A table reserves rows ahead of its entities and
 * keeps them when they leave, so the order holds while entities come and go.
 */
export function readTables(world: World): Archetype[] {
  return readArchetypes(world)
    .filter(({ capacity }) => capacity > 0)
    .sort((a, b) => b.capacity - a.capacity || a.id - b.id);
}

/** The traits that are kept outside of the tables, by entity id. */
export function readSparseTraits(world: World): Trait[] {
  return readTraits(world).filter((trait) => getTraitStorage(world, trait) !== 'table');
}

/** What the tables take, and what is kept outside of them. */
export function readStorageSizes(world: World) {
  return {
    tables: sumSizes(readTables(world).map(readTableSize)),
    sparse: sumSizes(readSparseTraits(world).map((trait) => readSparseSize(world, trait))),
  };
}

export function countEntities(tables: Archetype[]): number {
  return tables.reduce((sum, { entities }) => sum + entities.length, 0);
}

/** The entities in the tables, one for each row in use. */
export function getEntities(tables: Archetype[]): readonly Entity[] {
  return tables.length === 1 ? tables[0].entities : tables.flatMap(({ entities }) => entities);
}

/** A stretch of storage that is drawn as one: a table, or several too small to tell apart. */
export interface StorageBox {
  tables: Archetype[];
  capacity: number;
}

const toBox = (tables: Archetype[]): StorageBox => ({
  tables,
  capacity: tables.reduce((sum, { capacity }) => sum + capacity, 0),
});

/** A box for each table that is large enough to be seen, and one for the rest. */
function cutTables(tables: Archetype[], isLarge: (table: Archetype) => boolean): StorageBox[] {
  const boxes = tables.filter(isLarge).map((table) => toBox([table]));
  const small = tables.filter((table) => !isLarge(table));
  if (small.length > 0) boxes.push(toBox(small));
  return boxes;
}

/**
 * The room of every table, by the kind of entity in it. A kind that is split over many tables is
 * cut into many boxes. Kinds with only small tables share the box after them. The tables that
 * nothing is in come last.
 */
export function readStorageStrip(world: World): StorageBox[][] {
  const tables = readTables(world);
  const total = tables.reduce((sum, { capacity }) => sum + capacity, 0);
  const large = new Set(tables.filter(({ capacity }) => capacity * 80 >= total).slice(0, 24));
  const isLarge = (table: Archetype) => large.has(table);

  const inUse = tables.filter(({ entities }) => entities.length > 0);
  const { stored } = readArchetypeGroups(world);
  const groups = pickArchetypeGroups(stored, inUse).map(({ archetypes }) => archetypes);
  const small = groups.filter((group) => !group.some(isLarge)).flat();
  const empty = tables.filter(({ entities }) => entities.length === 0);

  const strip = groups
    .filter((group) => group.some(isLarge))
    .map((group) => cutTables(group, isLarge));
  if (small.length > 0) strip.push([toBox(small)]);
  if (empty.length > 0) strip.push(cutTables(empty, isLarge));
  return strip;
}

/** Moves when a table grows, gets its first entity or loses the last one. */
export const stripRevision: Revision = (world) =>
  readTables(world)
    .map(({ id, capacity, entities }) => `${id}:${capacity}:${entities.length > 0}`)
    .join();

export interface Holders {
  count: number;
  /** How much of each slice they make up, with the entities cut into even slices in order. */
  shares: number[];
}

/**
 * Cuts entities into even slices, from the start of each to its end. The part of the panel that
 * their bar takes, from 0 to 1, decides how fine the slices are.
 */
function cutEntities({ length }: readonly Entity[], width: number): [start: number, end: number][] {
  const slices = Math.min(length, Math.ceil(96 * width));
  return Array.from({ length: slices }, (_, slice) => [
    Math.floor((slice * length) / slices),
    Math.floor(((slice + 1) * length) / slices),
  ]);
}

/**
 * Finds which of the entities have sparse traits, any or one of those given, to be drawn as marks
 * along a bar.
 */
export function findHolders(
  world: World,
  entities: readonly Entity[],
  width = 1,
  traits?: Trait[]
): Holders {
  const countSparse = createSparseCounter(world, traits);
  let count = 0;
  const shares = cutEntities(entities, width).map(([start, end]) => {
    const held = countSparse(entities, start, end);
    count += held;
    return held / (end - start);
  });
  return { count, shares };
}

/**
 * The sparse traits that entities have, the most common first, each with who has it. The entities
 * are gone over once for all of the traits.
 */
export function readSparseHolders(
  world: World,
  entities: readonly Entity[],
  width: number
): [Trait, Holders][] {
  const holders = new Map<Trait, Holders>();
  const slices = cutEntities(entities, width);
  slices.forEach(([start, end], slice) => {
    for (const [trait, held] of readSparseCounts(world, entities, start, end)) {
      let ofTrait = holders.get(trait);
      if (!ofTrait) holders.set(trait, (ofTrait = { count: 0, shares: slices.map(() => 0) }));
      ofTrait.count += held;
      ofTrait.shares[slice] = held / (end - start);
    }
  });
  return [...holders].sort(([a, inA], [b, inB]) => inB.count - inA.count || a.id - b.id);
}

/** Whether an entity can have several targets of a relation at once. */
export function hasManyTargets(trait: Trait): boolean {
  return trait[$internal].relation?.[$internal].exclusive === false;
}

/** How many targets the entities of the world have together. */
export function readLinkCount(world: World, trait: Trait): number {
  const { traitInstances, entityIndex } = world[$internal];
  const pages = traitInstances[trait.id]?.relationTargets;
  let count = 0;
  for (const page of entityIndex.ownedPages) {
    for (const targets of pages?.[page] ?? []) {
      if (targets === undefined || targets === NO_TARGET) continue;
      count += Array.isArray(targets) ? targets.length : 1;
    }
  }
  return count;
}
