import type { Trait } from '@koota/core';
import { useState } from 'react';
import { type Archetype, getArchetypeName } from '../../model/archetypes';
import { readSparseCapacity } from '../../model/storage';
import { getTraitColumns } from '../../model/trait-info';
import type { NavEvent } from '../../state/nav';
import { useSend } from '../../state/use-nav';
import { useTraitHolders, useWorldStorage } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Bar, BarPart } from '../../ui/bar';
import { formatCount } from '../../ui/format-count';
import { Section } from '../../ui/page';
import { Empty, Row, RowCell, RowMeta, RowName, RowValue } from '../../ui/row';
import { VirtualList } from '../../ui/virtual-list';
import { TraitRow } from '../traits/trait-row';

/**
 * How full the world is, with the memory layout below it: a table for each archetype and the
 * sparse traits beside them.
 */
export function WorldStorage() {
  const storage = useWorldStorage(useWorld());

  return (
    <>
      <Usage {...storage} />
      <Section
        label="Tables"
        count={storage.tables.length}
        summary=""
        end={<Shape columns="columns" rows="rows" />}
      >
        <VirtualList
          items={storage.tables}
          keyOf={(archetype) => archetype.id}
          renderRow={(archetype) => <TableRow archetype={archetype} />}
          emptyMessage="No tables"
        />
      </Section>
      <Section
        label="Sparse"
        count={storage.sparse.length}
        summary=""
        end={<Shape columns="columns" rows="entities" />}
      >
        <SparseList traits={storage.sparse} />
      </Section>
    </>
  );
}

interface Part {
  id: number;
  label: string;
  rows: number;
  opens: NavEvent;
}

/** The rows in use, split by archetype. Pointing at one names it. */
function Usage({ used, capacity, large, smallCount, smallUsed }: ReturnType<typeof useWorldStorage>) {
  const world = useWorld();
  const send = useSend();
  const [pointed, setPointed] = useState<number | null>(null);

  const parts = large.map((archetype): Part => {
    const { label, others } = getArchetypeName(world, archetype);
    return {
      id: archetype.id,
      label: others > 0 ? `${label} +${others}` : label,
      rows: archetype.entities.length,
      opens: { type: 'open-archetype', archetype },
    };
  });
  if (smallCount > 0) {
    const opens: NavEvent = { type: 'show-tab', tab: 'archetypes' };
    parts.push({ id: -1, label: `${smallCount} more`, rows: smallUsed, opens });
  }
  const shown = parts.find(({ id }) => id === pointed);

  return (
    <Section
      label="Storage"
      end={
        <RowValue>
          {shown
            ? `${shown.label}, ${shown.rows} ${shown.rows === 1 ? 'row' : 'rows'}`
            : `${used} of ${capacity} rows`}
        </RowValue>
      }
    >
      <Bar free={capacity - used}>
        {parts.map(({ id, label, rows, opens }) => (
          <BarPart
            key={id}
            label={label}
            size={rows}
            onClick={() => send(opens)}
            onMouseEnter={() => setPointed(id)}
            onMouseLeave={() => setPointed(null)}
            onFocus={() => setPointed(id)}
            onBlur={() => setPointed(null)}
          />
        ))}
      </Bar>
    </Section>
  );
}

/** The two sides of a piece of storage, lined up from row to row. */
function Shape({ columns, rows }: { columns: number | string; rows: string }) {
  return (
    <>
      <RowCell>{columns}</RowCell>
      <RowCell>{rows}</RowCell>
    </>
  );
}

function formatRows(used: number, capacity: number) {
  return capacity === 0 ? formatCount(used) : `${formatCount(used)} of ${formatCount(capacity)}`;
}

function TableRow({ archetype }: { archetype: Archetype }) {
  const send = useSend();
  const { label, others, title } = getArchetypeName(useWorld(), archetype);

  return (
    <Row title={title} onClick={() => send({ type: 'open-archetype', archetype })}>
      <RowName>{label}</RowName>
      {others > 0 && <RowMeta>+{others}</RowMeta>}
      <Shape
        columns={archetype.columns.columns.length}
        rows={formatRows(archetype.entities.length, archetype.capacity)}
      />
    </Row>
  );
}

/** Counting the holders of sparse traits visits every entity, so it waits until the list is open. */
function SparseList({ traits }: { traits: Trait[] }) {
  const world = useWorld();
  const holders = useTraitHolders(world);
  if (traits.length === 0) return <Empty>No sparse traits</Empty>;

  return traits.map((trait) => (
    <TraitRow key={trait.id} trait={trait}>
      <Shape
        columns={getTraitColumns(trait).length}
        rows={formatRows(holders.get(trait) ?? 0, readSparseCapacity(world, trait))}
      />
    </TraitRow>
  ));
}
