import { cx } from './cx';
import { h } from './element';
import styles from './held.module.css';
import { type Child, hold, when } from './view';

/**
 * Fades a part of the page and leaves it as it is, for as long as what it shows is gone. There is
 * nothing to leave before that was there once.
 */
export function Held(isGone: () => boolean, build: () => Child): Child {
  let wasThere = false;
  return when(
    () => (wasThere ||= !isGone()),
    () => h('div', { class: cx(styles.held, { [styles.gone]: isGone }) }, hold(isGone, build))
  );
}
