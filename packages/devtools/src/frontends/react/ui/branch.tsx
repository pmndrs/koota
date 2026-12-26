import styles from './branch.module.css';
import { cx } from './cx';

interface BranchProps {
  /** For each level the row is set in by, whether more rows follow on the line there. */
  levels: boolean[];
  /** Whether the row goes on straight down from the one above it, and not off to the side. */
  isNext?: boolean;
  hasChildren?: boolean;
  /** Whether there is something in what the row stands for. */
  isFilled: boolean;
  /** Gives the dot the color of sparse traits. */
  isSparse?: boolean;
}

/**
 * The first column of a tree in which each row comes from the one it hangs under: a dot, joined to
 * the others by lines. The lines run to the end of the row, however tall it is.
 */
export function Branch({ levels, isNext, hasChildren, isFilled, isSparse }: BranchProps) {
  const x = levels.length * 16 + 6.5;
  const lines = levels.map((goesOn, level) => {
    const x = level * 16 + 6.5;
    if (isNext || level < levels.length - 1) return goesOn ? `M${x} 0V999` : '';
    return goesOn ? `M${x} 0V999M${x} 11.5h12.5` : `M${x} 0v8.5q0 3 3 3h9.5`;
  });
  if (isNext) lines.push(`M${x} 0V8`);
  if (hasChildren) lines.push(`M${x} 15V999`);

  return (
    <span className={styles.branch} style={{ width: levels.length * 16 + 12 }}>
      <svg width="100%" height="100%">
        <path d={lines.join('')} />
        <circle
          className={cx(isFilled && styles.filled, isSparse && styles.sparse)}
          cx={x}
          cy="11.5"
          r="3.5"
        />
      </svg>
    </span>
  );
}
