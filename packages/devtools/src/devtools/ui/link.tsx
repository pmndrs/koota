import type { HTMLAttributes } from 'react';
import styles from './link.module.css';

/** A name that leads to its page. */
export function Link(props: HTMLAttributes<HTMLButtonElement>) {
  return <button {...props} className={styles.link} />;
}
