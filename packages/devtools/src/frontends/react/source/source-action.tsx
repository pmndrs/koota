import { useState } from 'react';
import type { Source } from '../../../source/source';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { OptionPicker } from '../ui/option-picker';
import { PageActions } from '../ui/page';
import { openSource } from './open-source';
import { useEditorChoice } from './use-editor-choice';

/** Opens where something was declared. It asks for the editor if none was picked and none is open. */
export function SourceAction({ source }: { source: Source }) {
  /** The button while it asks for an editor. */
  const [anchor, setAnchor] = useState<Element | null>(null);
  const { choice, pinned, detect } = useEditorChoice();

  const open = async (button: Element) => {
    const editor = pinned ?? (await detect());
    if (editor) openSource(editor, source);
    else setAnchor(button);
  };

  return (
    <>
      <PageActions>
        <Button
          icon
          tooltip="Open source"
          aria-expanded={anchor !== null}
          onClick={(e) => (anchor ? setAnchor(null) : void open(e.currentTarget))}
        >
          <SourceIcon />
        </Button>
      </PageActions>
      {anchor && (
        <OptionPicker
          {...choice}
          anchor={anchor}
          onPick={(editor) => {
            choice.onPick(editor);
            openSource(editor, source);
          }}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}
