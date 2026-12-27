import { type Editor, getEditorUrl, isEditor } from '../../../source/editors';
import type { Source } from '../../../source/source';

/** Asks the koota Vite plugin which editor is open. */
export async function findOpenEditor(): Promise<Editor | undefined> {
  // The page can come from another server than its modules do, or from below a base path.
  const client = document.querySelector<HTMLScriptElement>('script[src*="/@vite/client"]');
  const url = new URL('../__koota-editor', client?.src ?? `${location.origin}/@vite/client`);
  const name = await fetch(url).then(
    (reply) => reply.text(),
    () => undefined
  );
  return isEditor(name) ? name : undefined;
}

export function openSource(editor: Editor, source: Source) {
  window.open(getEditorUrl(editor, source), '_self');
}
