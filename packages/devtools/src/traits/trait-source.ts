import type { DefinitionMeta } from '@koota/core';

export type Editor = 'cursor' | 'vscode' | 'webstorm' | 'idea';

/** Where a trait was declared. The koota Vite plugin supplies it in development. */
export type Source = DefinitionMeta['source'];

export function getEditorUrl(editor: Editor, source: Source): string {
  const { file, line, column } = source;

  switch (editor) {
    case 'cursor':
      return `cursor://file/${file}:${line}:${column}`;
    case 'vscode':
      return `vscode://file/${file}:${line}:${column}`;
    case 'webstorm':
    case 'idea':
      return `jetbrains://${editor}/navigate/reference?file=${file}&line=${line}&column=${column}`;
  }
}

export function formatSourceTitle(source: Source): string {
  return `${source.file}:${source.line}`;
}
