import { required, trait } from '@koota/core';
import type { Editor } from './editors';

/** The editor that was picked for source to open in. Without one it is the `DetectedEditor`. */
export const OpensIn = trait({ editor: required<Editor>() });
/** The editor that is open on this computer, if any. The world has it once it was looked for. */
export const DetectedEditor = trait({ editor: undefined as Editor | undefined });
