import { $internal, type Entity, type Trait, type World } from '@koota/core';
import { NO_TARGET } from '@koota/core/src/relation/target-pages';
import { pickArchetypeGroups, readArchetypeGroups } from '../archetypes/archetype-groups';
import { type Archetype, readArchetypes } from '../archetypes/archetypes';
import { createSparseTest, readSparseCounts } from '../entities/membership';
import { readSparseSize, readTableSize, sumSizes } from './memory';
import { compareTraitNames, getTraitStorage, readTraits } from '../traits/trait-info';

/**
 * The world as storage. An archetype keeps the table traits of its entities in a table of its own,
 * with a row for each entity and a column for each field. A sparse trait has columns of its own
 * in which the row is the entity id.
 */

/**
 * The archetypes with a table, the largest first. A table reserves rows ahead of its entities and
 * keeps them when they leave, so the order holds while entities come and go.
 */
function readTables(world: World): Archetype[] {
  return readArchetypes(world)
    .filter(({ capacity }) => capacity > 0)
    .sort((a, b) => b.capacity - a.capacity || a.id - b.id);
}

/** The tables and the traits that are kept outside of them by entity id, with the size of each. */
export function readStorage(world: World) {
  const tables = readTables(world);
  const sparse = readTraits(world)
    .filter((trait) => getTraitStorage(world, trait) !== 'table')
    .sort(compareTraitNames);
  return {
    tables,
    sparse,
    tableSize: sumSizes(tables.map(readTableSize)),
    sparseSize: sumSizes(sparse.map((trait) => readSparseSize(world, trait))),
  };
}

/** A stretch of storage that is drawn as one: a table, or several too small to tell apart. */
export interface StorageBox {
  tables: Archetype[];
  capacity: number;
  /** One for each row in use. */
  entities: readonly Entity[];
}

const toBox = (tables: Archetype[]): StorageBox => ({
  tables,
  capacity: tables.reduce((sum, { capacity }) => sum + capacity, 0),
  entities: tables.length === 1 ? tables[0].entities : tables.flatMap(({ entities }) => entities),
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
export function readStorageStrip(world: World, tables: Archetype[]): StorageBox[][] {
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

export interface Holders {
  count: number;
  /** How much of each slice they make up, with the entities cut into even slices in order. */
  shares: number[];
}

/**
 * Finds which of the entities pass a test, to be drawn as marks along a bar. The part of the panel
 * that the bar takes, from 0 to 1, decides how fine the slices are.
 */
export function findHolders(
  entities: readonly Entity[],
  isHolder: (entity: Entity) => boolean,
  width = 1
): Holders {
  const slices = Math.min(entities.length, Math.ceil(96 * width));
  let count = 0;
  const shares = Array.from({ length: slices }, (_, slice) => {
    const start = Math.floor((slice * entities.length) / slices);
    const end = Math.floor(((slice + 1) * entities.length) / slices);
    let held = 0;
    for (let i = start; i < end; i++) if (isHolder(entities[i])) held++;
    count += held;
    return held / (end - start);
  });
  return { count, shares };
}

/** The sparse traits that entities have, the most common first, each with who has it. */
export function readSparseHolders(world: World, entities: readonly Entity[]): [Trait, Holders][] {
  return readSparseCounts(world, entities).map(([trait]) => [
    trait,
    findHolders(entities, createSparseTest(world, [trait])),
  ]);
}

/** How many targets the entities of the world have together. An exclusive relation has one each. */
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
