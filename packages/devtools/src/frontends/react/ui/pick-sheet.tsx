import type { ReactNode } from 'react';
import { Option } from './option';
import { SectionLabel } from './page';
import { RowMeta } from './row';
import { ScrollArea } from './scroll-area';
import { Sheet } from './sheet';
import { Spacer, Toolbar } from './toolbar';

export interface Choice<T> {
  /** What there is to pick. */
  label: string;
  /** An `Info` that explains it. */
  info?: ReactNode;
  options: { value: T; name: string; meta?: string }[];
  picked: T | undefined;
  onPick: (value: T) => void;
}

/** Picks one of a few options, and closes with that. */
export function PickSheet<T>(props: Choice<T> & { onClose: () => void }) {
  const { label, info, options, picked, onPick, onClose } = props;

  return (
    <Sheet onClose={onClose}>
      <Toolbar>
        <SectionLabel>{label}</SectionLabel>
        <Spacer />
        {info}
      </Toolbar>
      <ScrollArea>
        {options.map(({ value, name, meta }) => (
          <Option
            key={name}
            picked={value === picked}
            meta={meta && <RowMeta>{meta}</RowMeta>}
            onClick={() => {
              onClose();
              onPick(value);
            }}
          >
            {name}
          </Option>
        ))}
      </ScrollArea>
    </Sheet>
  );
}
