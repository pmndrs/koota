import type { ReactNode } from 'react';
import { Chevron } from './icons';
import { Row, RowChildren, RowIcon, type RowProps } from './row';
import { useKeptState } from './use-kept-state';

interface FoldProps extends RowProps {
  /** The parts of the row itself, after its arrow. */
  row: ReactNode;
  /** A row with nothing inside keeps the place of the arrow, so it lines up with the others. */
  canOpen?: boolean;
  defaultOpen?: boolean;
  /** Tells it from the others on its screen, to be as it was when the panel goes back there. */
  keptAs?: string;
  children?: ReactNode;
}

/** A row that opens to the rows inside it. */
export function Fold(props: FoldProps) {
  const { row, canOpen = true, defaultOpen = false, keptAs, children, ...rest } = props;
  const [isOpen, setIsOpen] = useKeptState(keptAs, defaultOpen);
  const toggle = canOpen && { 'aria-expanded': isOpen, onClick: () => setIsOpen(!isOpen) };

  return (
    <>
      <Row {...rest} {...toggle}>
        <RowIcon>{canOpen && <Chevron nested open={isOpen} />}</RowIcon>
        {row}
      </Row>
      {canOpen && isOpen && <RowChildren>{children}</RowChildren>}
    </>
  );
}
