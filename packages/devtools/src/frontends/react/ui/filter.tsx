import { type ReactNode, useState } from 'react';
import { Button } from './button';
import { FilterIcon } from './icons';
import { SectionLabel } from './page';
import { ScrollArea } from './scroll-area';
import { Sheet } from './sheet';
import { Spacer, Toolbar } from './toolbar';

interface FilterProps {
  tooltip: string;
  /** What the options are. */
  label: string;
  /** Whether any option is picked. */
  active: boolean;
  onClear: () => void;
  /** A `Option` for each value to pick. */
  children: ReactNode;
}

/** An icon for the header that opens a sheet with what the page can be narrowed by. */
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
        <Sheet onClose={() => setIsOpen(false)}>
          <Toolbar>
            <SectionLabel>{label}</SectionLabel>
            <Spacer />
            {active && <Button onClick={onClear}>clear</Button>}
          </Toolbar>
          <ScrollArea>{children}</ScrollArea>
        </Sheet>
      )}
    </>
  );
}
