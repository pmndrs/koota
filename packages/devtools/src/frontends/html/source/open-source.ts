import { type Editor, getEditorUrl, isEditor } from '../../../source/editors';
import type { Source } from '../../../source/source';

/** Where the koota Vite plugin says which editor is open, and opens links in it. */
function getPluginUrl(): URL {
  // The page can come from another server than its modules do, or from below a base path.
  const client = document.querySelector<HTMLScriptElement>('script[src*="/@vite/client"]');
  return new URL('../__koota-editor', client?.src ?? `${location.origin}/@vite/client`);
}

/** Asks the koota Vite plugin which editor is open. */
export async function findOpenEditor(): Promise<Editor | undefined> {
  const name = await fetch(getPluginUrl()).then(
    (reply) => reply.text(),
    () => undefined
  );
  return isEditor(name) ? name : undefined;
}

/**
 * Has the plugin open a source, since some browsers ignore links to an editor. The page follows the
 * link itself when the plugin cannot, such as from a server on another computer.
 */
export async function openSource(editor: Editor, source: Source): Promise<void> {
  const link = getEditorUrl(editor, source);
  const isOpened = await fetch(getPluginUrl(), { method: 'POST', body: link }).then(
    (reply) => reply.status === 204,
    () => false
  );
  if (!isOpened) window.open(link, '_self');
}
