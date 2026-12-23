import type { World } from '@koota/core';
import { useWorldStorage } from '../../state/use-world-data';
import { Property, Section } from '../../ui/page';

function formatFill(used: number, capacity: number) {
  return `${capacity === 0 ? 0 : Math.round((used / capacity) * 100)}%`;
}

/** The storage pressure and bookkeeping signals that are useful at a glance. */
export function StorageSection({ world }: { world: World }) {
  const storage = useWorldStorage(world);
  const { archetypes, entities, rowCapacity } = storage;
  const rowFill = formatFill(entities, rowCapacity);
  const unit = archetypes === 1 ? 'archetype' : 'archetypes';

  return (
    <Section label="Storage" summary={`${archetypes} ${unit}, ${rowFill} full`}>
      <Property label="Archetypes">
        {archetypes} ({storage.emptyArchetypes} empty)
      </Property>
      <Property label="Rows">
        {entities}/{rowCapacity} ({rowFill})
      </Property>
      <Property label="Entity pages">
        {storage.entityPages} ({formatFill(entities, storage.entityCapacity)} full)
      </Property>
      <Property label="Traits">
        {storage.tableTraits} table, {storage.sparseTraits} sparse
      </Property>
      <Property label="Queries">
        {storage.queries} ({storage.trackingQueries} tracking)
      </Property>
    </Section>
  );
}
