import { CheckIcon } from './icons';
import styles from './option.module.css';
import { Row, RowCount, RowIcon, RowName } from './row';
import { type Child, type Live, map, when } from './view';

interface OptionProps {
  picked: Live<boolean>;
  /** Greys it out, for what the page leaves out. */
  quiet?: Live<boolean>;
  /** How the page marks what the option stands for. */
  icon?: Child;
  /** A quiet detail after the name. */
  meta?: Child;
  count?: Live<number>;
  onclick: () => void;
}

/** A row to pick, with a check while it is picked. */
export function Option(name: Child, props: OptionProps): HTMLElement {
  const { picked, quiet, icon, meta, count, onclick } = props;
  const isPicked = map(picked, Boolean);
  return Row(
    { 'aria-pressed': isPicked, onclick },
    RowIcon(when(isPicked, () => CheckIcon({ class: styles.check }))),
    icon && RowIcon(icon, { wide: true }),
    RowName(name, { quiet }),
    meta,
    count !== undefined && RowCount(count)
  );
}
