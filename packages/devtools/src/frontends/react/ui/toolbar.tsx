import type { ReactNode } from 'react';
import styles from './toolbar.module.css';

/** A line of controls above a list or canvas. Stack several when there is more to control. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={styles.toolbar}>{children}</div>;
}

/** Pushes the controls after it to the right edge. */
export function Spacer() {
  return <span className={styles.spacer} />;
}
