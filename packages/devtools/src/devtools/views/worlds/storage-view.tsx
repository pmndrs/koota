import type { WorldStorage } from '../../model/world-storage';
import { PropertyList } from '../../ui/page';

export function formatCount(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export function formatFill(used: number, capacity: number) {
  return capacity === 0 ? '0%' : `${Math.round((used / capacity) * 100)}%`;
}

/** The storage pressure and bookkeeping signals that are useful at a glance. */
export function StorageView({ storage }: { storage: WorldStorage }) {
  const { entities, entityPages, entityCapacity, rowCapacity } = storage;

  return (
    <PropertyList
      items={[
        {
          label: 'Archetypes',
          value: `${storage.archetypes} · ${storage.emptyArchetypes} empty`,
        },
        {
          label: 'Rows',
          value: `${formatFill(entities, rowCapacity)} · ${entities}/${rowCapacity}`,
        },
        {
          label: 'Entity pages',
          value: `${entityPages} · ${formatFill(entities, entityCapacity)} full`,
        },
        {
          label: 'Traits',
          value: `${storage.tableTraits} table · ${storage.sparseTraits} sparse`,
        },
        {
          label: 'Queries',
          value: `${storage.queries} · ${storage.trackingQueries} tracking`,
        },
      ]}
    />
  );
}
