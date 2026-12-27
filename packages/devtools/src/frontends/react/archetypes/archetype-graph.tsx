import type { Entity } from '@koota/core';
import { useWorld } from '@koota/react';
import { useMemo } from 'react';
import { linkArchetypes } from '../../../archetypes/archetype-links';
import type { Archetype } from '../../../archetypes/archetypes';
import type { LinkDraft, NodeDraft } from '../../../graph/actions';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { getRowY, listAllRows, listRows, measureCard } from '../../webgpu/cards';
import { Card } from '../../webgpu/traits';
import { GraphView } from '../graph/graph-view';
import { useNavigation, usePicked } from '../use-navigation';
import { useArchetypeRows } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { Empty } from '../ui/row';
import { useSeenArchetypes } from './use-seen-archetypes';

function describeRoom(archetype: Archetype) {
  const spare = archetype.capacity - archetype.entities.length;
  const rows = formatAmount(archetype.entities.length, 'row');
  const text = spare > 0 ? `${rows}, ${formatAmount(spare, 'spare row')}` : rows;
  return withSize(text, readTableSize(archetype));
}

interface ArchetypeGraphProps {
  archetypes: Archetype[];
  /** The ones that stand out from the others. */
  matches: Archetype[];
  fitSignal: number;
}

/**
 * The tables in use as cards, laid out like the schema of a database. A line leads to a table with
 * the same traits except for what its card names, and ends on that row. It does not say that
 * entities went that way, which koota keeps no count of.
 */
export function ArchetypeGraph({ archetypes, matches, fitSignal }: ArchetypeGraphProps) {
  const { openArchetype } = useNavigation();
  const world = useAppWorld();
  const devtools = useWorld();
  const inUse = useSeenArchetypes(archetypes);
  const picked = usePicked(ShowsArchetype)?.archetype;
  const count = useArchetypeRows(inUse);

  const tables = useMemo(
    () =>
      linkArchetypes(world, inUse).map((table) => {
        const rows = listRows(table);
        return { ...table, rows, allRows: listAllRows(table, rows), ...measureCard(rows) };
      }),
    [world, inUse]
  );
  const links = useMemo(
    () =>
      tables.flatMap(({ archetype, links, rows }) =>
        links.map(({ from, added, removed }): LinkDraft => {
          const about = added[0] ?? removed[0];
          return {
            id: `${from.id}>${archetype.id}`,
            from: String(from.id),
            to: String(archetype.id),
            end: getRowY(rows.findIndex(({ trait }) => trait === about)),
          };
        })
      ),
    [tables]
  );
  const nodes = useMemo(
    () =>
      tables.map(({ archetype, rows, allRows, width, height }): NodeDraft => {
        const { entities, capacity } = archetype;
        const about = Card({
          archetype,
          used: capacity > 0 ? entities.length / capacity : 0,
          label: formatCount(entities.length),
          title: describeRoom(archetype),
          rows,
          allRows,
        });
        const isQuiet = !matches.includes(archetype);
        const isPicked = archetype === picked;
        return { id: String(archetype.id), width, height, about, isQuiet, isPicked };
      }),
    // The count stands for the entities in the tables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tables, count, matches, picked]
  );

  return (
    <GraphView
      nodes={nodes}
      links={links}
      layout={{ leads: 'right', gap: 7, rankGap: 20 }}
      fitSignal={fitSignal}
      onPick={(node: Entity) => openArchetype(devtools.get(node, Card)!.archetype)}
    >
      <Empty>No archetypes</Empty>
    </GraphView>
  );
}
