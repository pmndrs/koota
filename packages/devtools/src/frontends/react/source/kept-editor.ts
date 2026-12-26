import { type Editor, isEditor } from '../../../source/editors';

/** The editor picked on an earlier visit. A browser can refuse to keep anything for a page. */
export function readKeptEditor(): Editor | undefined {
  try {
    const kept = localStorage.getItem('koota-devtools:editor');
    if (isEditor(kept)) return kept;
  } catch {}
}

export function keepEditor(editor: Editor) {
  try {
    localStorage.setItem('koota-devtools:editor', editor);
  } catch {}
}
