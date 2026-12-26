import type { ReactNode } from 'react';
import { CheckIcon } from './icons';
import styles from './option.module.css';
import { Row, RowCount, RowIcon, RowName } from './row';

interface OptionProps {
  picked: boolean;
  /** Greys it out, for what the page leaves out. */
  quiet?: boolean;
  /** How the page marks what the option stands for. */
  icon?: ReactNode;
  /** A quiet detail after the name. */
  meta?: ReactNode;
  count?: number;
  onClick: () => void;
  children: ReactNode;
}

/** A row of a sheet with a check while it is picked. */
export function Option({ picked, quiet, icon, meta, count, onClick, children }: OptionProps) {
  return (
    <Row aria-pressed={picked} onClick={onClick}>
      <RowIcon>{picked && <CheckIcon className={styles.check} />}</RowIcon>
      {icon && <span className={styles.icon}>{icon}</span>}
      <RowName quiet={quiet}>{children}</RowName>
      {meta}
      {count !== undefined && <RowCount>{count}</RowCount>}
    </Row>
  );
}
