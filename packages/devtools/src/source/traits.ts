import { required, trait } from '@koota/core';
import type { Editor } from './editors';

/** The editor that source opens in. The world has none until one is picked. */
export const OpensIn = trait({ editor: required<Editor>() });
