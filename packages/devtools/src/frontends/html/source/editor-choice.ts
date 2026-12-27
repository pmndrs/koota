import { sourceActions } from '../../../source/actions';
import { type Editor, editors } from '../../../source/editors';
import { DetectedEditor, OpensIn } from '../../../source/traits';
import { keptSettings } from '../kept';
import { getDevtools } from '../panel';
import { Info, InfoText } from '../ui/info';
import type { Choice } from '../ui/option-picker';
import { findOpenEditor } from './open-source';
import { act } from '../ui/refresh';

/** The editor to open source in, which is the one that is open until one is picked. */
export function getEditorChoice() {
  const world = getDevtools();
  const { pickEditor, setDetected } = sourceActions(world);
  const getPinned = () => world.get(OpensIn)?.editor;
  const getDetected = () => world.get(DetectedEditor)?.editor;

  const choice: Choice<Editor> = {
    label: 'Open source in',
    info: () =>
      Info('About editors', () =>
        InfoText(
          'Where a trait or a system opens. It is the editor you have open, which the Koota plugin ',
          'for Vite detects, until you pick one. This browser remembers what you pick for the page.'
        )
      ),
    options: () =>
      (Object.keys(editors) as Editor[]).map((editor) => ({
        value: editor,
        name: editors[editor],
        meta: editor === getDetected() ? 'detected' : undefined,
      })),
    picked: () => getPinned() ?? getDetected(),
    onPick: (editor) => {
      pickEditor(editor);
      keptSettings.keep({ editor });
    },
  };

  return {
    choice,
    /** The editor that was picked, which nothing has to be looked for with. */
    getPinned,
    hasLooked: () => world.has(DetectedEditor),
    /** Looks for the editor that is open now. */
    detect: async () => {
      const editor = await findOpenEditor();
      act(() => setDetected(editor));
      return editor;
    },
  };
}
