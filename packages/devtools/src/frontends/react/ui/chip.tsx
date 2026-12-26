import styles from './chip.module.css';
import { formatCount } from './format-count';

/** How many there are of what stands before it, when the number is all there is to say. */
export function Chip({ children }: { children: number }) {
  return <span className={styles.chip}>{formatCount(children)}</span>;
}
