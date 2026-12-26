import { createActions } from '@koota/core';
import type { Editor } from './editors';
import { DetectedEditor, OpensIn } from './traits';

export const sourceActions = createActions((world) => ({
  pickEditor: (editor: Editor) => {
    if (world.has(OpensIn)) world.set(OpensIn, { editor });
    else world.add(OpensIn({ editor }));
  },
  setDetected: (editor: Editor | undefined) => {
    if (world.has(DetectedEditor)) world.set(DetectedEditor, { editor });
    else world.add(DetectedEditor({ editor }));
  },
}));
