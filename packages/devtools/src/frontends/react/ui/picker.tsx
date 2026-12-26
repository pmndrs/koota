import { createContext, type ReactNode, useContext } from 'react';
import { Button } from './button';
import { BackIcon } from './icons';
import { Popover, type PopoverProps } from './popover';
import { RowName } from './row';
import { Sheet } from './sheet';
import { Spacer, Toolbar } from './toolbar';

/** Whether the panel has room for a popover. A small one has a sheet in its place. */
export const PopsOver = createContext(false);

interface PickerProps extends Omit<PopoverProps, 'width'> {
  title?: string;
  /** Icons at the right edge of the title. */
  actions?: ReactNode;
}

/** Opens to pick something, at what has opened it or as a sheet over the page. */
export function Picker({ title, actions, children, ...props }: PickerProps) {
  const { onBack, onClose } = props;
  const content = (
    <>
      {title && (
        <Toolbar>
          {onBack && (
            <Button icon onClick={onBack} tooltip="Back">
              <BackIcon />
            </Button>
          )}
          <RowName>{title}</RowName>
          <Spacer />
          {actions}
        </Toolbar>
      )}
      {children}
    </>
  );

  if (useContext(PopsOver)) {
    return (
      <Popover {...props} width={240}>
        {content}
      </Popover>
    );
  }
  return (
    <Sheet onBack={onBack} onClose={onClose}>
      {content}
    </Sheet>
  );
}
