import { h } from './element';
import styles from './toolbar.module.css';
import type { Child } from './view';

/** A line of controls above a list or canvas. Stack several when there is more to control. */
export function Toolbar(...children: Child[]): HTMLElement {
  return h('div', { class: styles.toolbar }, ...children);
}

/** Pushes the controls after it to the right edge. */
export function Spacer(): HTMLElement {
  return h('span', { class: styles.spacer });
}
