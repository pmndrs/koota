import { type ReactNode, useState } from 'react';
import { Button } from './button';
import styles from './filter.module.css';
import { CheckIcon, FilterIcon } from './icons';
import { SectionLabel } from './page';
import { Row, RowCount, RowIcon, RowName } from './row';
import { ScrollArea } from './scroll-area';
import { Sheet } from './sheet';

interface FilterProps {
  tooltip: string;
  /** What the options are. */
  label: string;
  /** Whether any option is picked. */
  active: boolean;
  onClear: () => void;
  /** A `FilterOption` for each value to pick. */
  children: ReactNode;
}

/** An icon for the header that opens what the page can be narrowed by, below the page itself. */
export function Filter({ tooltip, label, active, onClear, children }: FilterProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <Button
        icon
        active={active}
        tooltip={tooltip}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
      >
        <FilterIcon />
      </Button>
      {isOpen && (
        <Sheet low onClose={() => setIsOpen(false)}>
          <ScrollArea>
            <div className={styles.options}>
              <div className={styles.heading}>
                <SectionLabel>{label}</SectionLabel>
                {active && <Button onClick={onClear}>clear</Button>}
              </div>
              {children}
            </div>
          </ScrollArea>
        </Sheet>
      )}
    </>
  );
}

interface FilterOptionProps {
  picked: boolean;
  /** Greys it out, for what the page leaves out. */
  quiet?: boolean;
  /** How the page marks what the option stands for. */
  icon?: ReactNode;
  count?: number;
  /** Sets it apart from the options above, for one that narrows the page in another way. */
  apart?: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** A value to pick. Others stay picked with it. */
export function FilterOption(props: FilterOptionProps) {
  const { picked, quiet, icon, count, apart, onClick, children } = props;

  return (
    <>
      {apart && <div className={styles.line} />}
      <Row aria-pressed={picked} onClick={onClick}>
        <RowIcon>{picked && <CheckIcon className={styles.check} />}</RowIcon>
        {icon && <span className={styles.icon}>{icon}</span>}
        <RowName quiet={quiet}>{children}</RowName>
        {count !== undefined && <RowCount>{count}</RowCount>}
      </Row>
    </>
  );
}
