import type { Source } from './source';

/** What source can open in. A page cannot tell which of them are installed. */
export const editors = {
  vscode: 'VS Code',
  cursor: 'Cursor',
  zed: 'Zed',
  windsurf: 'Windsurf',
  antigravity: 'Antigravity',
  webstorm: 'WebStorm',
  idea: 'IntelliJ IDEA',
} as const;

export type Editor = keyof typeof editors;

export function isEditor(name: string | null | undefined): name is Editor {
  return name != null && Object.hasOwn(editors, name);
}

/** The link an editor opens a source by. */
export function getEditorUrl(editor: Editor, source: Source): string {
  const { file, line } = source;
  // Editors count columns from one.
  const column = source.column + 1;

  switch (editor) {
    case 'webstorm':
    case 'idea':
      return `${editor}://open?file=${encodeURIComponent(file)}&line=${line}&column=${column}`;
    default: {
      // These two end the path of a link, and are left as they are otherwise.
      const path = encodeURI(file.replace(/^\//, '')).replace(/[?#]/g, encodeURIComponent);
      return `${editor}://file/${path}:${line}:${column}`;
    }
  }
}
