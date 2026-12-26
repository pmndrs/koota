import { type ReactNode, useState } from 'react';
import { Button } from './button';
import { FilterIcon } from './icons';
import { SectionLabel } from './page';
import { Picker } from './picker';
import { ScrollArea } from './scroll-area';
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

/** An icon for the header that opens what the page can be narrowed by. */
export function Filter({ tooltip, label, active, onClear, children }: FilterProps) {
  const [anchor, setAnchor] = useState<Element | null>(null);

  return (
    <>
      <Button
        icon
        active={active}
        tooltip={tooltip}
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <FilterIcon />
      </Button>
      {anchor && (
        <Picker anchor={anchor} onClose={() => setAnchor(null)}>
          <Toolbar>
            <SectionLabel>{label}</SectionLabel>
            <Spacer />
            {active && <Button onClick={onClear}>clear</Button>}
          </Toolbar>
          <ScrollArea>{children}</ScrollArea>
        </Picker>
      )}
    </>
  );
}
