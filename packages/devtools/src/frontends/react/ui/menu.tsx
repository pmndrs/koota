import { type ReactNode, useState } from 'react';
import { Button } from './button';
import { MoreIcon } from './icons';
import { Popover } from './popover';
import { ScrollArea } from './scroll-area';

/** A button that opens a short list of rows. Picking one closes it. */
export function Menu({ title, children }: { title: string; children: ReactNode }) {
  const [anchor, setAnchor] = useState<Element | null>(null);
  const close = () => setAnchor(null);

  return (
    <>
      <Button
        active={anchor !== null}
        tooltip={title}
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <MoreIcon />
      </Button>
      {anchor && (
        <Popover anchor={anchor} width={140} onClose={close}>
          <ScrollArea>
            <div onClick={close}>{children}</div>
          </ScrollArea>
        </Popover>
      )}
    </>
  );
}
