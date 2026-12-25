import type { HTMLAttributes } from 'react';
import { useWholeText } from './cut-text';
import styles from './link.module.css';

/** A name that leads to its page. */
export function Link(props: HTMLAttributes<HTMLButtonElement>) {
  const { onClick, children } = props;
  const [hover, tooltip] = useWholeText(children);
  return (
    <>
      <button
        {...props}
        {...hover}
        className={styles.link}
        // A row that it is in can do something else when it is clicked.
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(e);
        }}
      />
      {tooltip}
    </>
  );
}
