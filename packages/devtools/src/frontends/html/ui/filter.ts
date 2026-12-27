import { Button } from './button';
import { FilterIcon } from './icons';
import { SectionLabel } from './page';
import { Picker } from './picker';
import { createState } from './refresh';
import { ScrollArea } from './scroll-area';
import { Spacer, Toolbar } from './toolbar';
import { type Child, when } from './view';

interface FilterProps {
  tooltip: string;
  /** What the options are. */
  label: string;
  /** Whether any option is picked. */
  active: () => boolean;
  onClear: () => void;
}

/** An icon for the header that opens what the page can be narrowed by, an `Option` for each value. */
export function Filter(props: FilterProps, build: () => Child): Child {
  const { tooltip, label, active, onClear } = props;
  const anchor = createState<Element | null>(null);
  const isOpen = () => anchor() !== null;
  const close = () => anchor.set(null);

  return [
    Button(
      {
        icon: true,
        active,
        tooltip,
        'aria-expanded': isOpen,
        onclick: (e) => anchor.set(isOpen() ? null : e.currentTarget),
      },
      FilterIcon()
    ),
    when(anchor, (anchor) =>
      Picker(
        { anchor, onClose: close },
        Toolbar(
          SectionLabel(label),
          Spacer(),
          when(active, () => Button({ onclick: onClear }, 'clear'))
        ),
        ScrollArea({}, build)
      )
    ),
  ];
}
