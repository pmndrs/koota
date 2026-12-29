import { cx } from '../ui/cx';
import { h } from '../ui/element';
import { QueryIcon } from '../ui/icons';
import type { Live } from '../ui/view';
import styles from './query-glyph.module.css';

/** The icon that stands for a query in every list. It is grey if quiet. */
export function QueryGlyph(quiet: Live<boolean> = false): HTMLElement {
  return h('span', { class: cx(styles.glyph, { [styles.quiet]: quiet }) }, QueryIcon());
}
