import { useState } from 'react';
import type { Source } from '../../../source/source';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { PageActions } from '../ui/page';
import { PickSheet } from '../ui/pick-sheet';
import { openSource } from './open-source';
import { useEditorChoice } from './use-editor-choice';

/** Opens where something was declared. The first time it asks for the editor. */
export function SourceAction({ source }: { source: Source }) {
  const choice = useEditorChoice();
  const { picked, onPick } = choice;
  const [isAsking, setIsAsking] = useState(false);

  return (
    <>
      <PageActions>
        <Button
          icon
          tooltip="Open source"
          onClick={() => (picked ? openSource(picked, source) : setIsAsking(true))}
        >
          <SourceIcon />
        </Button>
      </PageActions>
      {isAsking && (
        <PickSheet
          {...choice}
          onPick={(editor) => {
            onPick(editor);
            openSource(editor, source);
          }}
          onClose={() => setIsAsking(false)}
        />
      )}
    </>
  );
}
