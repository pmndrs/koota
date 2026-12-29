import type { Source } from '../../../source/source';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { OptionPicker } from '../ui/option-picker';
import { PageActions } from '../ui/page';
import { createState } from '../ui/refresh';
import { type Child, when } from '../ui/view';
import { getEditorChoice } from './editor-choice';
import { openSource } from './open-source';

/** Opens where something was declared. It asks for the editor if none was picked and none is open. */
export function SourceAction(source: Source): Child {
  /** The button while it asks for an editor. */
  const anchor = createState<Element | null>(null);
  const { choice, getPinned, detect } = getEditorChoice();

  const open = async (button: Element) => {
    const editor = getPinned() ?? (await detect());
    if (editor) await openSource(editor, source);
    else anchor.set(button);
  };

  return [
    PageActions(
      Button(
        {
          icon: true,
          tooltip: 'Open source',
          'aria-expanded': () => anchor() !== null,
          onclick: (e) => {
            if (anchor()) anchor.set(null);
            else void open(e.currentTarget);
          },
        },
        SourceIcon()
      )
    ),
    when(anchor, (anchorElement) =>
      OptionPicker({
        ...choice,
        anchor: anchorElement,
        onPick: (editor) => {
          choice.onPick(editor);
          void openSource(editor, source);
        },
        onClose: () => anchor.set(null),
      })
    ),
  ];
}
