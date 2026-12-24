import { $internal, type Trait, type World } from '@koota/core';
import { devtoolsTraits } from '../../traits';
import { type Archetype, readArchetypes } from './archetypes';
import { getWorldEntity } from './entity-info';
import { readTraitCounts } from './membership';
import { compareTraitNames, getTraitColumns, getTraitStorage } from './trait-info';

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

/** How full the tables are together and what fills them. */
export function readStorage(world: World) {
  const tables = readTables(world);
  const capacity = tables.reduce((sum, table) => sum + table.capacity, 0);
  const inUse = tables.filter(({ entities }) => entities.length > 0);
  // An archetype too small to point at is counted with the others like it.
  const large = inUse.filter(({ entities }) => entities.length * 80 >= capacity).slice(0, 30);
  const small = inUse.filter((archetype) => !large.includes(archetype));
  const used = inUse.reduce((sum, { entities }) => sum + entities.length, 0);

  return {
    used,
    capacity,
    large,
    smallCount: small.length,
    smallUsed: small.reduce((sum, { entities }) => sum + entities.length, 0),
    tables,
    sparse: [...world.traits]
      .filter((trait) => !devtoolsTraits.has(trait) && getTraitStorage(world, trait) !== 'table')
      .sort(compareTraitNames),
  };
}

/** How many entities hold each trait, with the world entity among them. */
export function readHolders(world: World): Map<Trait, number> {
  const holders = readTraitCounts(world);
  const worldEntity = getWorldEntity(world);
  if (worldEntity === null) return holders;
  for (const [trait, count] of holders) {
    if (world.has(worldEntity, trait)) holders.set(trait, count + 1);
  }
  return holders;
}

/** The rows a sparse trait has made room for. One without columns needs none. */
export function readSparseCapacity(world: World, trait: Trait): number {
  const { traitInstances, entityIndex } = world[$internal];
  const [column] = getTraitColumns(trait);
  const store = traitInstances[trait.id]?.store;
  if (column === undefined || store === undefined) return 0;

  const pages: (ArrayLike<unknown> | undefined)[] = Array.isArray(store) ? store : store[column];
  const field = (trait.schema as Record<string, unknown>)[column];
  // A pair keeps its record whole, so only the tuple of a plain trait spreads over its column.
  const isTuple = Array.isArray(field) && trait[$internal].kind !== 'relation';
  const stride = isTuple ? field.length : 1;
  return entityIndex.ownedPages.reduce((sum, page) => sum + (pages[page]?.length ?? 0) / stride, 0);
}
