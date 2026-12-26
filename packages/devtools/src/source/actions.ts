import { createActions } from '@koota/core';
import type { Editor } from './editors';
import { OpensIn } from './traits';

export const sourceActions = createActions((world) => ({
  pickEditor: (editor: Editor) => {
    if (world.has(OpensIn)) world.set(OpensIn, { editor });
    else world.add(OpensIn({ editor }));
  },
}));
