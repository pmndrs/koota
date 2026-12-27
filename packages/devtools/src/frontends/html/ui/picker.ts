import { Button } from './button';
import { BackIcon } from './icons';
import { Popover, type PopoverProps } from './popover';
import { RowName } from './row';
import { Sheet } from './sheet';
import { Spacer, Toolbar } from './toolbar';
import { type Child, createContext, type Live } from './view';

/** Whether the panel has room for a popover. A small one has a sheet in its place. */
export const PopsOver = createContext<() => boolean>(() => false);

interface PickerProps extends Omit<PopoverProps, 'width'> {
  title?: Live<string>;
  /** Icons at the right edge of the title. */
  actions?: Child;
}

/** Opens to pick something, at what has opened it or as a sheet over the page. */
export function Picker({ title, actions, ...props }: PickerProps, ...children: Child[]): undefined {
  const { onBack, onClose } = props;
  const content = [
    title &&
      Toolbar(
        onBack && Button({ icon: true, tooltip: 'Back', onclick: onBack }, BackIcon()),
        RowName(title),
        Spacer(),
        actions
      ),
    ...children,
  ];

  if (PopsOver.get()()) Popover({ ...props, width: 240 }, ...content);
  else Sheet({ onBack, onClose }, ...content);
}
