import { cx } from './cx';
import styles from './switch.module.css';

/** Shows whether something is on. What it is in takes the click and says so to a screen reader. */
export function Switch({ on }: { on: boolean }) {
  return <span aria-hidden className={cx(styles.switch, on && styles.on)} />;
}
