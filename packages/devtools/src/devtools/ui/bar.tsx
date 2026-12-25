import type { CSSProperties } from 'react';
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
      <span className={styles.used} style={{ width: `${(100 * used) / capacity}%` }} />
    </span>
  );
}

/**
 * Where something is found along a range, which is cut into slices from start to end. A slice is
 * brighter the more of it is taken, and dark where there is nothing. The range can be shorter than
 * the bar, which it then starts.
 */
export function Marks({ shares, length = 1 }: { shares: number[]; length?: number }) {
  return (
    <span className={styles.bar}>
      <span className={styles.marks} style={{ width: `${100 * length}%` }}>
        {shares.map((share, i) => (
          <span
            key={i}
            className={styles.mark}
            style={{ opacity: share === 0 ? 0 : 0.35 + 0.65 * share }}
          />
        ))}
      </span>
    </span>
  );
}
