import type { Trait } from '@koota/core';
import { useId } from 'react';
import type { Archetype } from '../../../archetypes/archetypes';
import { readTableSize } from '../../../storage/memory';
import { getTraitName } from '../../../traits/trait-info';
import { useArchetypeRows } from '../use-app-data';
import { cx } from '../ui/cx';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import styles from './table-card.module.css';

/** A trait on a card, and whether the table has it unlike those that lead to it. */
export interface CardRow {
  trait: Trait;
  kind: 'own' | 'added' | 'removed' | 'shared';
}

/** The middle of a row, from the top of its card. */
export const getRowY = (index: number) => 22 + index * 12;

const hasSign = ({ kind }: CardRow) => kind === 'added' || kind === 'removed' || kind === 'shared';

/** The size of a card, by the width of a letter in the font of the devtools. */
export function measureCard(rows: CardRow[]) {
  const widths = rows.map((row) => getTraitName(row.trait).length * 5.45 + (hasSign(row) ? 9 : 0));
  // No narrower than what a card without rows says.
  return {
    width: Math.max(rows.length === 0 ? 82 : 34, ...widths) + 12,
    height: getRowY(Math.max(1, rows.length)) - 4,
  };
}

interface TableCardProps {
  archetype: Archetype;
  rows: CardRow[];
  /** The card that the mouse is on. */
  isOpen?: boolean;
  /** The card with its page beside the drawing. */
  isPicked?: boolean;
}

/**
 * A table as SVG. The head has the number of its entities and is filled as far as its room is used.
 * Below it is a row for each trait.
 */
export function TableCard({ archetype, rows, isOpen, isPicked }: TableCardProps) {
  const clipId = useId();
  useArchetypeRows([archetype]);
  const { width, height } = measureCard(rows);
  const { entities, capacity } = archetype;
  const spare = capacity - entities.length;
  const used = capacity > 0 ? entities.length / capacity : 0;
  const amount = formatAmount(entities.length, 'row');

  return (
    <g className={cx(isOpen && styles.open)}>
      <title>
        {withSize(
          spare > 0 ? `${amount}, ${formatAmount(spare, 'spare row')}` : amount,
          readTableSize(archetype)
        )}
      </title>
      <clipPath id={clipId}>
        <rect width={width} height={height} rx={3} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <rect width={width} height={height} className={styles.body} />
        <rect width={width} height={14} className={styles.room} />
        <rect
          width={used > 0 ? Math.max(1.5, width * used) : 0}
          height={14}
          className={styles.used}
        />
        {rows.map(({ trait, kind }, i) => {
          // The first and the last row reach to the edges of the card.
          const top = i === 0 ? 14 : getRowY(i) - 6;
          const bottom = i === rows.length - 1 ? height : getRowY(i) + 6;
          return (
            <rect
              key={trait.id}
              y={top}
              width={width}
              height={bottom - top}
              className={styles[kind]}
            />
          );
        })}
      </g>
      {isPicked && <rect width={width} height={height} rx={3} className={styles.picked} />}
      <text x={6} y={7} className={cx(styles.count, entities.length === 0 && styles.quiet)}>
        {formatCount(entities.length)}
      </text>
      {rows.length === 0 && (
        <text x={6} y={getRowY(0)} className={styles.name}>
          No table traits
        </text>
      )}
      {rows.map((row, i) => (
        <g key={row.trait.id} className={styles[row.kind]}>
          {row.kind === 'added' && <path d={`M6 ${getRowY(i)}h5m-2.5-2.5v5`} />}
          {row.kind === 'removed' && <path d={`M6 ${getRowY(i)}h5`} />}
          <text x={hasSign(row) ? 15 : 6} y={getRowY(i)} className={styles.name}>
            {getTraitName(row.trait)}
          </text>
        </g>
      ))}
    </g>
  );
}
