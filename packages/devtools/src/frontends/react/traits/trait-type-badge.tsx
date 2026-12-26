import type { TraitType } from '../../../traits/trait-info';
import { cx } from '../ui/cx';
import styles from './trait-type-badge.module.css';

interface TraitTypeBadgeProps {
  type: TraitType;
  /** Without its color. */
  quiet?: boolean;
}

/** The colored label for what a trait is, the same everywhere a trait is listed. */
export function TraitTypeBadge({ type, quiet }: TraitTypeBadgeProps) {
  return <span className={cx(styles.badge, quiet ? styles.quiet : styles[type])}>{type}</span>;
}
