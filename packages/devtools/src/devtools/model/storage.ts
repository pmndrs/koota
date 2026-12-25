import { $internal, type Trait, type World } from '@koota/core';
import { devtoolsTraits } from '../../traits';
import { pickArchetypeGroups, readArchetypeGroups } from './archetype-groups';
import { type Archetype, readArchetypes } from './archetypes';
import { createSparseTest } from './membership';
import { readSparseSize, readTableSize, sumSizes } from './memory';
import { compareTraitNames, getTraitStorage } from './trait-info';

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

/** The tables and the traits that are kept outside of them by entity id, with the size of each. */
export function readStorage(world: World) {
  const tables = readTables(world);
  const sparse = [...world.traits]
    .filter((trait) => !devtoolsTraits.has(trait) && getTraitStorage(world, trait) !== 'table')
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
  used: number;
}

const sum = (tables: Archetype[], count: (table: Archetype) => number) =>
  tables.reduce((total, table) => total + count(table), 0);

const toBox = (tables: Archetype[]): StorageBox => ({
  tables,
  capacity: sum(tables, ({ capacity }) => capacity),
  used: sum(tables, ({ entities }) => entities.length),
});

/** A box for each table that is large enough to be seen, and one for the rest. */
function cutTables(tables: Archetype[], isLarge: (table: Archetype) => boolean): StorageBox[] {
  const boxes = tables.filter(isLarge).map((table) => toBox([table]));
  const small = tables.filter((table) => !isLarge(table));
  if (small.length > 0) boxes.push(toBox(small));
  return boxes;
}

/** Cuts a range into even slices, and tells how much of each slice is held. */
function readShares(length: number, isHeld: (index: number) => boolean): number[] {
  const slices = Math.min(24, length);
  return Array.from({ length: slices }, (_, slice) => {
    const start = Math.floor((slice * length) / slices);
    const end = Math.floor(((slice + 1) * length) / slices);
    let held = 0;
    for (let i = start; i < end; i++) if (isHeld(i)) held++;
    return held / (end - start);
  });
}

/**
 * The room of every table, by the kind of entity in it. A kind that is split over many tables is
 * cut into many boxes. Kinds with only small tables share the box after them. The tables that
 * nothing is in come last.
 */
export function readStorageStrip(world: World, tables: Archetype[]) {
  const total = sum(tables, ({ capacity }) => capacity);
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

  const isSparse = createSparseTest(world);
  return strip.map((boxes) =>
    boxes.map((box) => {
      const entities = box.tables.flatMap(({ entities }) => entities);
      const shares = readShares(entities.length, (row) => isSparse(entities[row]));
      /** Which of the rows in use also have a sparse trait. Empty when none does. */
      return { ...box, sparse: shares.some((share) => share > 0) ? shares : [] };
    })
  );
}

/**
 * The entities that hold a sparse trait, by where they are among the entity ids of the world. The
 * ids are cut into even slices, and each share tells how much of its slice holds the trait.
 */
export function readSparseHolders(world: World, trait: Trait) {
  const { traitInstances, entityIndex } = world[$internal];
  const { ownedPages, dense } = entityIndex;
  const instance = traitInstances[trait.id];
  if (instance === undefined) return { count: 0, shares: [] };

  // Worlds take turns to claim pages of 1024 ids, so an id is found by its place in the pages of
  // this world. The list has an entry for every id that was ever used.
  let count = 0;
  const shares = readShares(dense.length, (i) => {
    const word = instance.masks[ownedPages[i >>> 10]][(i & 1023) << 2];
    const isHeld = (word & instance.bitflag) !== 0;
    if (isHeld) count++;
    return isHeld;
  });
  return { count, shares };
}

/** How many targets the entities of the world have together. An exclusive relation has one each. */
export function readLinkCount(world: World, trait: Trait): number {
  const { traitInstances, entityIndex } = world[$internal];
  const pages = traitInstances[trait.id]?.relationTargets;
  let count = 0;
  for (const page of entityIndex.ownedPages) {
    for (const targets of pages?.[page] ?? []) {
      if (targets !== undefined) count += Array.isArray(targets) ? targets.length : 1;
    }
  }
  return count;
}
