import { $internal, type Trait, type World } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import { getTraitRelation, getTraitType } from '../traits/trait-info';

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
type Column = ArrayLike<unknown> | undefined;

/** The columns of a trait in one of its pages, which is an archetype or 1024 entity ids. */
function getColumns({ store }: TraitInstance, page: number): Column[] {
  // A trait that stores whole objects has one column for them.
  const fields: Column[][] = Array.isArray(store) ? [store] : Object.values(store);
  return fields.map((pages) => pages[page]);
}

function measure(columns: Column[]): Size {
  const size = { bytes: 0, isEstimate: false };
  for (const column of columns) {
    if (column === undefined || column.length === 0) continue;
    if (ArrayBuffer.isView(column)) {
      size.bytes += column.byteLength;
    } else {
      size.bytes += column.length * 8;
      size.isEstimate = true;
    }
  }
  return size;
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
  return measure(instances.flatMap((instance) => getColumns(instance, id)));
}

/** What each row of a table takes, which is the same for all of its entities. */
export function readRowSize(archetype: Archetype): Size {
  const { bytes, isEstimate } = readTableSize(archetype);
  return { bytes: bytes / (archetype.capacity || 1), isEstimate };
}

/** Whether a table refers to objects, which its size leaves out. */
export function hasObjects({ id, instances }: Archetype): boolean {
  return instances
    .flatMap((instance) => getColumns(instance, id))
    .some(
      (column) =>
        Array.isArray(column) && column.some((value) => typeof value === 'object' && value !== null)
    );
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

  return measure(
    entityIndex.ownedPages.flatMap((page) => [
      ...getColumns(instance, page),
      instance.relationTargets?.[page],
    ])
  );
}
