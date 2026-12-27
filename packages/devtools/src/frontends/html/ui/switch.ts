import { cx } from './cx';
import { h } from './element';
import styles from './switch.module.css';
import type { Live } from './view';

/** Shows whether something is on. What it is in takes the click and says so to a screen reader. */
export function Switch(on: Live<boolean>): HTMLElement {
  return h('span', { 'aria-hidden': true, class: cx(styles.switch, { [styles.on]: on }) });
}
