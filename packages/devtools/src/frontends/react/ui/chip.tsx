import type { ReactNode } from 'react';
import styles from './chip.module.css';

/** How many there are of what stands before it, when the number is all there is to say. */
export function Chip({ children }: { children: ReactNode }) {
  return <span className={styles.chip}>{children}</span>;
}
