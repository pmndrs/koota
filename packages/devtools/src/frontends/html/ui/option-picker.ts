import { Option } from './option';
import { SectionLabel } from './page';
import { Picker } from './picker';
import { RowMeta } from './row';
import { ScrollArea } from './scroll-area';
import { Spacer, Toolbar } from './toolbar';
import { type Child, each, when } from './view';

export interface Choice<T> {
  /** What there is to pick. */
  label: string;
  /** An `Info` that explains it. */
  info?: () => Child;
  options: () => { value: T; name: string; meta?: string }[];
  picked: () => T | undefined;
  onPick: (value: T) => void;
}

type OptionPickerProps<T> = Choice<T> & { anchor: Element; onClose: () => void };

/** Picks one of a few options, and closes with that. */
export function OptionPicker<T>(props: OptionPickerProps<T>): undefined {
  const { anchor, label, info, options, picked, onPick, onClose } = props;

  Picker(
    { anchor, onClose },
    Toolbar(SectionLabel(label), Spacer(), info?.()),
    ScrollArea({}, () =>
      each(
        options,
        ({ name }) => name,
        ({ value, name }, option) =>
          Option(name, {
            picked: () => picked() === value,
            meta: when(
              () => option().meta,
              (meta) => RowMeta(meta)
            ),
            onclick: () => {
              onClose();
              onPick(value);
            },
          })
      )
    )
  );
}
