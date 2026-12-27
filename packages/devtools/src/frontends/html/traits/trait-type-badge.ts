import type { TraitType } from '../../../traits/trait-info';
import { h } from '../ui/element';
import { type Live, map } from '../ui/view';
import styles from './trait-type-badge.module.css';

/** The colored label for what a trait is, the same everywhere a trait is listed. It is grey if quiet. */
export function TraitTypeBadge(type: TraitType, quiet: Live<boolean> = false): HTMLElement {
  const color = map(quiet, (isQuiet) => (isQuiet ? styles.quiet : styles[type]));
  return h('span', { class: map(color, (color) => `${styles.badge} ${color}`) }, type);
}
