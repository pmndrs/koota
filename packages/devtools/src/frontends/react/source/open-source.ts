import { type Editor, getEditorUrl } from '../../../source/editors';
import type { Source } from '../../../source/source';

/** Has Vite open a source, which knows how to find the editor that is running. */
function openInRunning({ file, line, column }: Source) {
  // The page can come from another server than its modules do, or from below a base path.
  const client = document.querySelector<HTMLScriptElement>('script[src*="/@vite/client"]');
  const url = new URL('../__open-in-editor', client?.src ?? `${location.origin}/@vite/client`);
  url.searchParams.set('file', `${file}:${line}:${column + 1}`);
  void fetch(url, { mode: 'no-cors' });
}

export function openSource(editor: Editor, source: Source) {
  if (editor === 'running') openInRunning(source);
  else window.open(getEditorUrl(editor, source), '_self');
}
