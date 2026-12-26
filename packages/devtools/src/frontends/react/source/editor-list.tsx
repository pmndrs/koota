import { useActions, useTrait, useWorld } from '@koota/react';
import { sourceActions } from '../../../source/actions';
import { type Editor, editors } from '../../../source/editors';
import { OpensIn } from '../../../source/traits';
import { Info, InfoTerm, InfoText } from '../ui/info';
import { Option } from '../ui/option';
import { SectionLabel } from '../ui/page';
import { RowMeta } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { Spacer, Toolbar } from '../ui/toolbar';
import { keepEditor } from './kept-editor';

/** The editors to open source in, one of which is picked. */
export function EditorList({ onPick }: { onPick?: (editor: Editor) => void }) {
  const opensIn = useTrait(useWorld(), OpensIn);
  const { pickEditor } = useActions(sourceActions);

  return (
    <>
      <Toolbar>
        <SectionLabel>Open source in</SectionLabel>
        <Spacer />
        <Info label="About editors">
          <InfoText>
            Where a trait or a system opens. This browser remembers it for the page.
          </InfoText>
          <InfoTerm term="running editor">
            Vite finds it and calls its command, such as code, which has to be installed.
          </InfoTerm>
          <InfoTerm term="the others">Open by a link of their own.</InfoTerm>
        </Info>
      </Toolbar>
      <ScrollArea>
        {(Object.keys(editors) as Editor[]).map((editor) => (
          <Option
            key={editor}
            picked={editor === opensIn?.editor}
            onClick={() => {
              pickEditor(editor);
              keepEditor(editor);
              onPick?.(editor);
            }}
            meta={editor === 'running' && <RowMeta>found by Vite</RowMeta>}
          >
            {editors[editor]}
          </Option>
        ))}
      </ScrollArea>
    </>
  );
}
