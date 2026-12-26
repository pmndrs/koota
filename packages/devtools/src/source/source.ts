import type { DefinitionMeta } from '@koota/core';

/** Where something was declared. The koota Vite plugin supplies it in development. */
export type Source = DefinitionMeta['source'];

export function formatSourceTitle(source: Source): string {
  return `${source.file}:${source.line}`;
}
