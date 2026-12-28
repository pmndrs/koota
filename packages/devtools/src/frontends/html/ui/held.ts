import { cx } from './cx';
import { h } from './element';
import styles from './held.module.css';
import { type Child, hold } from './view';

/** Fades a part of the page and leaves it as it is, for as long as what it shows is gone. */
export function Held(isGone: () => boolean, build: () => Child): HTMLElement {
  return h('div', { class: cx(styles.held, { [styles.gone]: isGone }) }, hold(isGone, build));
}
