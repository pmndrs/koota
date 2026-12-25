import type { SelectHTMLAttributes } from 'react';
import { Chevron } from './icons';
import styles from './select.module.css';

/** A native select that looks like a button, for picking one of many by name. */
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={styles.root}>
      <select {...props} className={styles.select} />
      <span className={styles.arrow}>
        <Chevron open />
      </span>
    </span>
  );
}
