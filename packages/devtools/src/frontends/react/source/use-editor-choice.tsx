import { useActions, useTrait, useWorld } from '@koota/react';
import { sourceActions } from '../../../source/actions';
import { type Editor, editors } from '../../../source/editors';
import { OpensIn } from '../../../source/traits';
import { keptSettings } from '../kept';
import { Info, InfoTerm, InfoText } from '../ui/info';
import type { Choice } from '../ui/option-picker';

/** The editor to open source in, and whether none was open when it was looked for. */
export function useEditorChoice(isNoneOpen = false): Choice<Editor> {
  const opensIn = useTrait(useWorld(), OpensIn);
  const { pickEditor } = useActions(sourceActions);

  return {
    label: 'Open source in',
    info: (
      <Info label="About editors">
        <InfoText>Where a trait or a system opens. This browser remembers it for the page.</InfoText>
        <InfoTerm term="running editor">
          The Koota plugin for Vite looks for one that is open.
        </InfoTerm>
      </Info>
    ),
    options: (Object.keys(editors) as Editor[]).map((editor) => ({
      value: editor,
      name: editors[editor],
      meta: editor === 'running' ? (isNoneOpen ? 'none is open' : 'found by Vite') : undefined,
    })),
    picked: opensIn?.editor,
    onPick: (editor) => {
      pickEditor(editor);
      keptSettings.keep({ editor });
    },
  };
}
