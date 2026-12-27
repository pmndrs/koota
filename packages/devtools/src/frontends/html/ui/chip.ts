import styles from './chip.module.css';
import { h } from './element';
import { formatCount } from './format-count';
import { type Live, map } from './view';

/** How many there are of what stands before it, when the number is all there is to say. */
export function Chip(count: Live<number>): HTMLElement {
  return h('span', { class: styles.chip }, map(count, formatCount));
}
