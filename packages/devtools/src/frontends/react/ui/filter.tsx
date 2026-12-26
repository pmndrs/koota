import { type ReactNode, useState } from 'react';
import { Button } from './button';
import styles from './filter.module.css';
import { CheckIcon, FilterIcon } from './icons';
import { Row, RowName } from './row';
import { ScrollArea } from './scroll-area';
import { Sheet } from './sheet';

interface FilterProps {
  tooltip: string;
  /** Whether it narrows the page now. */
  active: boolean;
  /** A `FilterOption` for each value to pick. */
  children: ReactNode;
}

/** An icon for the header that opens what the page can be narrowed by, below the page itself. */
export function Filter({ tooltip, active, children }: FilterProps) {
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
            <div className={styles.options}>{children}</div>
          </ScrollArea>
        </Sheet>
      )}
    </>
  );
}

interface FilterOptionProps {
  picked: boolean;
  /** How the page marks what the option stands for. */
  icon?: ReactNode;
  onClick: () => void;
  children: ReactNode;
}

/** A value to pick. Others stay picked with it. */
export function FilterOption({ picked, icon, onClick, children }: FilterOptionProps) {
  return (
    <Row aria-pressed={picked} onClick={onClick}>
      {icon && <span className={styles.icon}>{icon}</span>}
      <RowName>{children}</RowName>
      {picked && (
        <span className={styles.check}>
          <CheckIcon />
        </span>
      )}
    </Row>
  );
}
