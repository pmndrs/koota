import type { ReactNode } from 'react';
import { useState } from 'react';
import { Chevron } from './icons';
import { Row, RowChildren, RowIcon, type RowProps } from './row';

interface FoldProps extends RowProps {
  /** The parts of the row itself, after its arrow. */
  row: ReactNode;
  /** A row with nothing inside keeps the place of the arrow, so it lines up with the others. */
  canOpen?: boolean;
  defaultOpen?: boolean;
  children?: ReactNode;
}

/** A row that opens to the rows inside it. */
export function Fold({ row, canOpen = true, defaultOpen = false, children, ...props }: FoldProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const toggle = canOpen && { 'aria-expanded': isOpen, onClick: () => setIsOpen(!isOpen) };

  return (
    <>
      <Row {...props} {...toggle}>
        <RowIcon>{canOpen && <Chevron nested open={isOpen} />}</RowIcon>
        {row}
      </Row>
      {canOpen && isOpen && <RowChildren>{children}</RowChildren>}
    </>
  );
}
