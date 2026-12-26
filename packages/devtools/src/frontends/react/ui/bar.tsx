import type { CSSProperties, ReactNode } from 'react';
import { cx } from './cx';
import styles from './bar.module.css';

interface BarProps {
  used: number;
  capacity: number;
  /** Cuts the bar into even slices, for several rooms that are too small to tell apart. */
  slices?: number;
}

/** How much of its room a piece of storage uses. It is as large as what it sits in. */
export function Bar({ used, capacity, slices = 1 }: BarProps) {
  return (
    <span
      className={cx(styles.bar, slices > 1 && styles.sliced)}
      style={{ '--slices': slices } as CSSProperties}
    >
      <span
        data-part="used"
        className={styles.used}
        style={{ width: `${(100 * used) / capacity}%` }}
      />
    </span>
  );
}

/** Found on the elements of a `TableBar` as `data-part`. */
export type TablePart = 'used' | 'spare' | 'marks';

interface TableBarProps extends BarProps {
  /** `Marks` along the rows in use. */
  marks?: ReactNode;
  /** The parts to light up. */
  lit?: TablePart[];
}

/**
 * How full a table is. The thin line below it runs over the same rows and marks the entities that
 * have something outside of the table.
 */
export function TableBar({ marks, lit = [], ...bar }: TableBarProps) {
  const isLit = (part: TablePart) => lit.includes(part);

  return (
    <span className={styles.table}>
      <span
        data-part="spare"
        className={cx(
          styles.rows,
          isLit('used') && styles.litColor,
          isLit('spare') && styles.litRoom
        )}
      >
        <Bar {...bar} />
      </span>
      {marks && (
        <span
          data-part="marks"
          className={cx(styles.marks, isLit('marks') && cx(styles.litColor, styles.litRoom))}
        >
          {marks}
        </span>
      )}
    </span>
  );
}

/** How close something is to its limit, from 0 to 1. It is grey, since no storage is taken. */
export function Level({ value }: { value: number }) {
  return (
    <span className={styles.bar}>
      <span className={styles.level} style={{ width: `${100 * Math.min(1, value)}%` }} />
    </span>
  );
}

/** One slice of the gradient. A list can have hundreds, too many for an element each. */
function toStop(share: number, slice: number, { length }: number[]) {
  const strength = share === 0 ? 0 : 35 + 65 * share;
  const color = `color-mix(in srgb, var(--sparse) ${strength}%, transparent)`;
  return `${color} ${(100 * slice) / length}% ${(100 * (slice + 1)) / length}%`;
}

/**
 * Where something is found along a range, which is cut into slices from start to end. A slice is
 * brighter the more of it is taken, and dark where there is nothing. The range can be shorter than
 * the bar, which it then starts.
 */
export function Marks({ shares, length = 1 }: { shares: number[]; length?: number }) {
  return (
    <span className={styles.bar}>
      <span
        style={{
          width: `${100 * length}%`,
          background: `linear-gradient(90deg, ${shares.map(toStop).join()})`,
        }}
      />
    </span>
  );
}
