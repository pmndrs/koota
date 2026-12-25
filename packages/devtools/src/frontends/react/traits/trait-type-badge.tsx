import type { TraitType } from '../../../traits/trait-info';
import { cx } from '../ui/cx';
import styles from './trait-type-badge.module.css';

/** The colored label for what a trait is, the same everywhere a trait is listed. */
export function TraitTypeBadge({ type }: { type: TraitType }) {
  return <span className={cx(styles.badge, styles[type])}>{type}</span>;
}
