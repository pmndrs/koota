import { Chevron } from './icons';
import { createKeptState } from './kept-state';
import { Row, RowChildren, RowIcon, type RowProps } from './row';
import { type Child, when } from './view';

interface FoldProps extends RowProps {
  /** The parts of the row itself, after its arrow. */
  row: Child;
  /** A row with nothing inside keeps the place of the arrow, so it lines up with the others. */
  canOpen?: boolean;
  defaultOpen?: boolean;
  /** Tells it from the others on its screen, to be as it was when the panel goes back there. */
  keptAs?: string;
}

/** A row of a list that opens to the rows inside it. */
export function Fold(props: FoldProps, build: () => Child): Child {
  const { row, canOpen = true, defaultOpen = false, keptAs, ...others } = props;
  const rest = { ...others, lightsUp: true };
  if (!canOpen) return Row(rest, RowIcon(), row);

  const isOpen = createKeptState(keptAs, defaultOpen);
  return [
    Row(
      { ...rest, 'aria-expanded': isOpen, onclick: () => isOpen.set(!isOpen()) },
      RowIcon(Chevron({ nested: true, open: isOpen })),
      row
    ),
    when(isOpen, () => RowChildren(build)),
  ];
}
