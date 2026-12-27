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
/** The values of a field in pages, each of an archetype or of 1024 entity ids. */
type Column = readonly (ArrayLike<unknown> | undefined)[];

/** The columns of a trait. One that stores whole objects has a single one for them. */
function getColumns({ store }: TraitInstance): Column[] {
  return Array.isArray(store) ? [store] : Object.values(store);
}

function measure(columns: Column[], pages: readonly number[]): Size {
  const size = { bytes: 0, isEstimate: false };
  for (const column of columns) {
    for (const id of pages) {
      const page = column[id];
      if (page === undefined || page.length === 0) continue;
      if (ArrayBuffer.isView(page)) {
        size.bytes += page.byteLength;
      } else {
        size.bytes += page.length * 8;
        size.isEstimate = true;
      }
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
  return measure(instances.flatMap(getColumns), [id]);
}

/** What each row of a table takes, which is the same for all of its entities. */
export function readRowSize(archetype: Archetype): Size {
  const { bytes, isEstimate } = readTableSize(archetype);
  return { bytes: bytes / (archetype.capacity || 1), isEstimate };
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

  return measure([...getColumns(instance), instance.relationTargets ?? []], entityIndex.ownedPages);
}
