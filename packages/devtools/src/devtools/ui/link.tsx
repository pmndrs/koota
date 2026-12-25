import type { HTMLAttributes } from 'react';
import styles from './link.module.css';

/** A name that leads to its page. */
export function Link(props: HTMLAttributes<HTMLButtonElement>) {
  const { onClick } = props;
  return (
    <button
      {...props}
      className={styles.link}
      // A row that it is in can do something else when it is clicked.
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
    />
  );
}
