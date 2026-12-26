import { useMemo, useState } from 'react';
import { type LinkedArchetype, linkArchetypes } from '../../../archetypes/archetype-links';
import type { Archetype } from '../../../archetypes/archetypes';
import { ShowsArchetype } from '../../../navigation/traits';
import { useNavigation, usePicked } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { Canvas } from '../ui/canvas';
import { cx } from '../ui/cx';
import { layoutParts, type NodeBox, useGraphLayout } from '../ui/graph-layout';
import { Empty } from '../ui/row';
import styles from './archetype-graph.module.css';
import { type CardRow, getRowY, measureCard, TableCard } from './table-card';
import { useSeenArchetypes } from './use-seen-archetypes';

/** All traits of a table that no other leads to, and of the next ones only what differs. */
function listRows({ traits, links }: LinkedArchetype): CardRow[] {
  if (links.length === 0) return traits.map((trait) => ({ trait, kind: 'own' }));
  const added = new Set(links.flatMap((link) => link.added));
  const removed = new Set(links.flatMap((link) => link.removed));
  return [
    ...[...removed].map((trait): CardRow => ({ trait, kind: 'removed' })),
    ...[...added].map((trait): CardRow => ({ trait, kind: 'added' })),
  ];
}

/** The rows with those that were left out after them. */
function listAllRows({ traits }: LinkedArchetype, rows: CardRow[]): CardRow[] {
  const others = traits.filter((trait) => !rows.some((row) => row.trait === trait));
  return [...rows, ...others.map((trait): CardRow => ({ trait, kind: 'shared' }))];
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
  const seen = useSeenArchetypes(archetypes);
  const picked = usePicked(ShowsArchetype)?.archetype;
  const [hoveredId, setHoveredId] = useState<number | null>(null);

  const tables = useMemo(
    () =>
      linkArchetypes(
        world,
        archetypes.filter((archetype) => seen.has(archetype))
      ),
    [world, archetypes, seen]
  );
  const nodes = tables.map((table) => ({
    id: String(table.archetype.id),
    ...measureCard(listRows(table)),
  }));
  const edges = tables.flatMap(({ archetype, links }) =>
    links.map(({ from }) => ({
      id: `${from.id}>${archetype.id}`,
      source: String(from.id),
      target: String(archetype.id),
    }))
  );
  const [layout, shown] = useGraphLayout(nodes, edges, layoutParts);

  const boxOf = ({ id }: Archetype): NodeBox => {
    // A table that was just added is in the layout before it is among those that slide.
    const { x, y, width, height } =
      shown.positions.get(String(id)) ?? layout.positions.get(String(id))!;
    return { x: x - width / 2, y: y - height / 2, width, height };
  };
  const cards = tables.map((table) => {
    // The lines to a card with several come in from the top down, so they do not cross.
    const links = [...table.links].sort((a, b) => boxOf(a.from).y - boxOf(b.from).y);
    const rows = listRows({ ...table, links });
    const box = boxOf(table.archetype);
    if (table.archetype.id !== hoveredId) return { ...table, links, rows, box, front: null };

    // An open card has all of the traits, and moves to where the drawing has room for them.
    const front = listAllRows(table, rows);
    const { width, height } = measureCard(front);
    const x = Math.max(0, Math.min(box.x, layout.width - width));
    const y = Math.max(0, Math.min(box.y, layout.height - height));
    return { ...table, links, rows, box, front: { rows: front, x, y, width, height } };
  });

  const hovered = cards.find(({ front }) => front !== null);
  const isNear = ({ archetype, links }: LinkedArchetype) =>
    archetype === hovered?.archetype ||
    links.some(({ from }) => from === hovered?.archetype) ||
    hovered?.links.some(({ from }) => from === archetype);
  const matching = new Set(matches);

  return (
    <Canvas
      drawing={layout}
      fitSignal={fitSignal}
      empty={cards.length === 0 && <Empty>No archetypes</Empty>}
    >
      {cards.flatMap(({ archetype, links, rows, box, front }) =>
        links.map(({ from, added }) => {
          const start = from === hovered?.archetype ? hovered.front! : boxOf(from);
          const end = front ?? box;
          const row = rows.findIndex(({ trait }) => trait === added[0]);
          // From the middle of the head.
          const [x0, y0] = [start.x + start.width, start.y + 7];
          const [x1, y1] = [end.x, end.y + getRowY(row)];
          const middle = (x0 + x1) / 2;
          const isLit = hovered && [archetype, from].includes(hovered.archetype);
          const isDimmed = hovered ? !isLit : !matching.has(archetype) || !matching.has(from);
          return (
            <path
              key={`${from.id}>${archetype.id}`}
              d={`M${x0} ${y0}C${middle} ${y0} ${middle} ${y1} ${x1} ${y1}`}
              className={cx(styles.link, isLit && styles.lit, isDimmed && styles.dimmed)}
            />
          );
        })
      )}
      {cards.map((card) => {
        const { archetype, rows, box } = card;
        const isDimmed = hovered ? !isNear(card) : !matching.has(archetype);
        return (
          <g
            key={archetype.id}
            className={cx(styles.table, isDimmed && styles.dimmed)}
            transform={`translate(${box.x} ${box.y})`}
            onClick={() => openArchetype(archetype)}
            onMouseEnter={() => setHoveredId(archetype.id)}
            onMouseLeave={() => setHoveredId(null)}
          >
            <TableCard isPicked={archetype === picked} archetype={archetype} rows={rows} />
          </g>
        );
      })}
      {hovered?.front && (
        <g className={styles.front} transform={`translate(${hovered.front.x} ${hovered.front.y})`}>
          <TableCard
            isOpen
            isPicked={hovered.archetype === picked}
            archetype={hovered.archetype}
            rows={hovered.front.rows}
          />
        </g>
      )}
    </Canvas>
  );
}
