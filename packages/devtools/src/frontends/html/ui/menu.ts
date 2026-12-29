import { Button } from './button';
import { h } from './element';
import { MoreIcon } from './icons';
import { Popover } from './popover';
import { createState } from './refresh';
import { ScrollArea } from './scroll-area';
import { type Child, when } from './view';

/** A button that opens a short list of rows. Picking one closes it. */
export function Menu(title: string, build: () => Child): Child {
  const anchor = createState<Element | null>(null);
  const isOpen = () => anchor() !== null;
  const close = () => anchor.set(null);

  return [
    Button(
      {
        active: isOpen,
        tooltip: title,
        'aria-expanded': isOpen,
        onclick: (e) => anchor.set(isOpen() ? null : e.currentTarget),
      },
      MoreIcon()
    ),
    when(anchor, (anchor) =>
      Popover(
        { anchor, width: 140, onClose: close },
        ScrollArea({}, () => h('div', { onclick: close }, build()))
      )
    ),
  ];
}
