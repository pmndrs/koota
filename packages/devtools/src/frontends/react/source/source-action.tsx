import { useState } from 'react';
import type { Editor } from '../../../source/editors';
import type { Source } from '../../../source/source';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { PageActions } from '../ui/page';
import { PickSheet } from '../ui/pick-sheet';
import { openSource } from './open-source';
import { useEditorChoice } from './use-editor-choice';

/** Opens where something was declared. It asks for the editor if there is none to open it in. */
export function SourceAction({ source }: { source: Source }) {
  const [isAsking, setIsAsking] = useState(false);
  const [isNoneOpen, setIsNoneOpen] = useState(false);
  const choice = useEditorChoice(isNoneOpen);
  const { picked, onPick } = choice;

  const open = async (editor: Editor) => {
    const isOpened = await openSource(editor, source);
    setIsNoneOpen(!isOpened);
    setIsAsking(!isOpened);
  };

  return (
    <>
      <PageActions>
        <Button
          icon
          tooltip="Open source"
          onClick={() => (picked ? open(picked) : setIsAsking(true))}
        >
          <SourceIcon />
        </Button>
      </PageActions>
      {isAsking && (
        <PickSheet
          {...choice}
          onPick={(editor) => {
            onPick(editor);
            void open(editor);
          }}
          onClose={() => setIsAsking(false)}
        />
      )}
    </>
  );
}
