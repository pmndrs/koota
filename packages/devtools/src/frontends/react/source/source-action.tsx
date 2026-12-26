import { useTrait, useWorld } from '@koota/react';
import { useState } from 'react';
import type { Source } from '../../../source/source';
import { OpensIn } from '../../../source/traits';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/icons';
import { PageActions, SectionLabel } from '../ui/page';
import { ScrollArea } from '../ui/scroll-area';
import { Sheet } from '../ui/sheet';
import { Spacer, Toolbar } from '../ui/toolbar';
import { EditorInfo, EditorList } from './editor-list';
import { openSource } from './open-source';

/** Opens where something was declared. The first time it asks for the editor. */
export function SourceAction({ source }: { source: Source }) {
  const opensIn = useTrait(useWorld(), OpensIn);
  const [isAsking, setIsAsking] = useState(false);

  return (
    <>
      <PageActions>
        <Button
          icon
          tooltip="Open source"
          onClick={() => (opensIn ? openSource(opensIn.editor, source) : setIsAsking(true))}
        >
          <SourceIcon />
        </Button>
      </PageActions>
      {isAsking && (
        <Sheet onClose={() => setIsAsking(false)}>
          <Toolbar>
            <SectionLabel>Open source in</SectionLabel>
            <Spacer />
            <EditorInfo />
          </Toolbar>
          <ScrollArea>
            <EditorList
              onPick={(editor) => {
                setIsAsking(false);
                openSource(editor, source);
              }}
            />
          </ScrollArea>
        </Sheet>
      )}
    </>
  );
}
