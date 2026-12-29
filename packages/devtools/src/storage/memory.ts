import { $internal, type Entity, type Trait, type World } from '@koota/core';
import { type Archetype, getEntityArchetype } from '../archetypes/archetypes';
import { getFieldDefault, getTraitRelation, getTraitType, ownsTable } from '../traits/trait-info';

/**
 * What the values of a trait take in memory, with the room their columns keep spare. Koota's own
 * records are left out, and so is what a value refers to, such as an object.
 */
export interface Size {
  bytes: number;
  /**
   * Whether the size had to be guessed. A typed array takes what it says. Any other array is up to
   * the JavaScript engine, which takes about 8 bytes for each value.
   */
  isEstimate: boolean;
}

type TraitInstance = Archetype['instances'][number];
/** The values of a field in pages, each of an archetype or of 1024 entity ids. */
type Column = readonly (ArrayLike<unknown> | undefined)[];

/** The columns of a trait. One that stores whole objects has a single one for them. */
function getColumns({ store }: TraitInstance): Column[] {
  return Array.isArray(store) ? [store] : Object.values(store);
}

function addValues(size: Size, values: ArrayLike<unknown> | undefined) {
  if (values === undefined || values.length === 0) return;
  if (ArrayBuffer.isView(values)) {
    size.bytes += values.byteLength;
  } else {
    size.bytes += values.length * 8;
    size.isEstimate = true;
  }
}

/** Adds the table that an entity owns, with its spare rows. */
function addOwned(size: Size, table: unknown) {
  const columns = (table as { columns?: Record<string, ArrayLike<unknown>> } | undefined)?.columns;
  for (const name in columns) addValues(size, columns[name]);
}

/** Adds the values of a trait, with the tables that its entities own. */
function addTrait(size: Size, instance: TraitInstance, pages: readonly number[]) {
  const isOwner = ownsTable(instance.trait);
  for (const column of getColumns(instance)) {
    for (const id of pages) {
      const values = column[id];
      addValues(size, values);
      if (!isOwner || values === undefined) continue;
      for (let i = 0; i < values.length; i++) addOwned(size, values[i]);
    }
  }
}

export function sumSizes(sizes: (Size | null)[]): Size {
  const total = { bytes: 0, isEstimate: false };
  for (const size of sizes) {
    total.bytes += size?.bytes ?? 0;
    total.isEstimate ||= size?.isEstimate ?? false;
  }
  return total;
}

export function readTableSize({ id, instances }: Archetype): Size {
  const size = { bytes: 0, isEstimate: false };
  for (const instance of instances) addTrait(size, instance, [id]);
  return size;
}

/** What each row of a table takes, which is the same for all of its entities. */
export function readRowSize({ id, instances, capacity }: Archetype): Size {
  const sizes = instances.flatMap(({ trait, store }) => {
    if (Array.isArray(store)) return { bytes: 8, isEstimate: true };
    return Object.entries(store as Record<string, Column>).map(([key, { [id]: page }]) => {
      // Only a typed array has its spare rows from the start.
      if (ArrayBuffer.isView(page)) return { bytes: page.byteLength / capacity, isEstimate: false };
      const value = getFieldDefault(trait, key);
      return { bytes: 8 * (Array.isArray(value) ? value.length : 1), isEstimate: true };
    });
  });
  return sumSizes(sizes);
}

/** The row of an entity with the tables that it owns, or null when it has no row. */
export function readEntitySize(world: World, entity: Entity): Size | null {
  const archetype = getEntityArchetype(world, entity);
  if (archetype === null) return null;
  const size = readRowSize(archetype);
  for (const { trait } of archetype.instances) {
    if (ownsTable(trait)) addOwned(size, world.get(entity, trait));
  }
  return size;
}

/** Whether a table refers to objects, which its size leaves out. */
export function hasObjects({ id, instances }: Archetype): boolean {
  return instances.flatMap(getColumns).some((column) => {
    // The values of a column are alike, so the first one there is tells.
    const page = column[id];
    return Array.isArray(page) && typeof page.find((value) => value != null) === 'object';
  });
}

/**
 * The size of a trait kept by entity id. Null for an identifier and for a relation with many
 * targets, which keep a record or a list for each entity and not a column.
 */
export function readSparseSize(world: World, trait: Trait): Size | null {
  const { traitInstances, entityIndex } = world[$internal];
  const instance = traitInstances[trait.id];
  const relation = getTraitRelation(trait);
  if (instance === undefined || getTraitType(trait) === 'id') return null;
  if (relation !== null && !relation[$internal].exclusive) return null;

  const size = { bytes: 0, isEstimate: false };
  addTrait(size, instance, entityIndex.ownedPages);
  for (const id of entityIndex.ownedPages) addValues(size, instance.relationTargets?.[id]);
  return size;
}
