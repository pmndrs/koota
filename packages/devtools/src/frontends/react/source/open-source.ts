import { type Editor, getEditorUrl, isEditor } from '../../../source/editors';
import type { Source } from '../../../source/source';

/** Asks the koota Vite plugin which editor is open. */
async function findRunning() {
  // The page can come from another server than its modules do, or from below a base path.
  const client = document.querySelector<HTMLScriptElement>('script[src*="/@vite/client"]');
  const url = new URL('../__koota-editor', client?.src ?? `${location.origin}/@vite/client`);
  const name = await fetch(url).then(
    (reply) => reply.text(),
    () => undefined
  );
  return isEditor(name) && name !== 'running' ? name : undefined;
}

/** Says whether there was an editor to open it in, since the running one may not be found. */
export async function openSource(editor: Editor, source: Source): Promise<boolean> {
  const found = editor === 'running' ? await findRunning() : editor;
  if (found) window.open(getEditorUrl(found, source), '_self');
  return found !== undefined;
}
