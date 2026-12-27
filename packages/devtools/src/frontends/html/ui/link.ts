import { h, type Props } from './element';
import styles from './link.module.css';
import type { Child } from './view';

/** A name that leads to its page. */
export function Link({ onclick, ...props }: Omit<Props, 'class'>, name: Child): HTMLElement {
  return h(
    'button',
    {
      ...props,
      'data-cut': '',
      class: styles.link,
      // A row that it is in can do something else when it is clicked.
      onclick: (e) => {
        e.stopPropagation();
        onclick?.(e);
      },
    },
    name
  );
}
