import { useState } from 'react';
import type { Editor } from '../../../source/editors';
import type { Source } from '../../../source/source';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { PageActions } from '../ui/page';
import { OptionPicker } from '../ui/option-picker';
import { openSource } from './open-source';
import { useEditorChoice } from './use-editor-choice';

/** Opens where something was declared. It asks for the editor if there is none to open it in. */
export function SourceAction({ source }: { source: Source }) {
  /** The button while it asks for an editor. */
  const [anchor, setAnchor] = useState<Element | null>(null);
  const [isNoneOpen, setIsNoneOpen] = useState(false);
  const choice = useEditorChoice(isNoneOpen);
  const { picked, onPick } = choice;

  const open = async (editor: Editor, button: Element) => {
    const isOpened = await openSource(editor, source);
    setIsNoneOpen(!isOpened);
    setAnchor(isOpened ? null : button);
  };

  return (
    <>
      <PageActions>
        <Button
          icon
          tooltip="Open source"
          aria-expanded={anchor !== null}
          onClick={({ currentTarget }) => {
            if (anchor) setAnchor(null);
            else if (picked) void open(picked, currentTarget);
            else setAnchor(currentTarget);
          }}
        >
          <SourceIcon />
        </Button>
      </PageActions>
      {anchor && (
        <OptionPicker
          {...choice}
          anchor={anchor}
          onPick={(editor) => {
            onPick(editor);
            void open(editor, anchor);
          }}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}
