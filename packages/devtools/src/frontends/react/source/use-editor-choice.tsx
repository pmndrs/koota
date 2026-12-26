import { useActions, useTrait, useWorld } from '@koota/react';
import { sourceActions } from '../../../source/actions';
import { type Editor, editors } from '../../../source/editors';
import { DetectedEditor, OpensIn } from '../../../source/traits';
import { keptSettings } from '../kept';
import { Info, InfoText } from '../ui/info';
import type { Choice } from '../ui/option-picker';
import { findOpenEditor } from './open-source';

/** The editor to open source in, which is the one that is open until one is picked. */
export function useEditorChoice() {
  const world = useWorld();
  const pinned = useTrait(world, OpensIn)?.editor;
  const detected = useTrait(world, DetectedEditor);
  const { pickEditor, setDetected } = useActions(sourceActions);

  const choice: Choice<Editor> = {
    label: 'Open source in',
    info: (
      <Info label="About editors">
        <InfoText>
          Where a trait or a system opens. It is the editor you have open, which the Koota plugin for
          Vite detects, until you pick one. This browser remembers what you pick for the page.
        </InfoText>
      </Info>
    ),
    options: (Object.keys(editors) as Editor[]).map((editor) => ({
      value: editor,
      name: editors[editor],
      meta: editor === detected?.editor ? 'detected' : undefined,
    })),
    picked: pinned ?? detected?.editor,
    onPick: (editor) => {
      pickEditor(editor);
      keptSettings.keep({ editor });
    },
  };

  return {
    choice,
    /** The editor that was picked, which nothing has to be looked for with. */
    pinned,
    hasLooked: detected !== undefined,
    /** Looks for the editor that is open now. */
    detect: async () => {
      const editor = await findOpenEditor();
      setDetected(editor);
      return editor;
    },
  };
}
