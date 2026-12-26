import { type SyntheticEvent, useState } from 'react';
import type { Archetype } from '../../../archetypes/archetypes';
import { createSparseTest } from '../../../entities/membership';
import { readRowSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { useAppWorld } from '../use-app-world';
import { describeSparse } from '../traits/sparse';
import { Marks, TableBar, type TablePart } from '../ui/bar';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { Tooltip } from '../ui/tooltip';

/**
 * How full the table of an archetype is, and which of its rows have sparse traits. Each part tells
 * what it is as soon as the mouse is on it.
 */
export function ArchetypeTable({ archetype }: { archetype: Archetype }) {
  const world = useAppWorld();
  const [pointed, setPointed] = useState<{ table: HTMLElement; part: TablePart } | null>(null);
  const { entities, capacity } = archetype;
  const spare = capacity - entities.length;
  const { bytes, isEstimate } = readRowSize(archetype);
  const width = entities.length / capacity;
  const { count, shares } = findHolders(entities, createSparseTest(world), width);

  const describeRows = (text: string, rows: number) =>
    withSize(text, { bytes: bytes * rows, isEstimate });
  const inUse = `${formatCount(entities.length)} of ${formatAmount(capacity, 'row')} in use`;
  // A part can go away while the mouse is on it.
  const labels = {
    used: entities.length > 0 && describeRows(inUse, entities.length),
    spare: spare > 0 && describeRows(formatAmount(spare, 'spare row'), spare),
    marks: count > 0 && describeSparse(world, entities),
  };
  const label = pointed && labels[pointed.part];

  const point = (e: SyntheticEvent<HTMLElement>) => {
    const part = (e.target as Element).closest<HTMLElement>('[data-part]')?.dataset.part;
    setPointed(part ? { table: e.currentTarget, part: part as TablePart } : null);
  };

  return (
    <div role="img" aria-label={inUse} onMouseMove={point} onMouseLeave={() => setPointed(null)}>
      <TableBar
        used={entities.length}
        capacity={capacity}
        marks={count > 0 && <Marks shares={shares} length={width} />}
        lit={label ? [pointed.part] : undefined}
      />
      {label && (
        <Tooltip anchor={pointed.table} now>
          {label}
        </Tooltip>
      )}
    </div>
  );
}
