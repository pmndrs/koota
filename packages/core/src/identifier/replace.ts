import { attachScope, defineIdentifier } from './identifier';
import type { IdentifierOptions } from './types';

/** Defer linking a new identifier into an existing relation until the module commits. */
export function prepareIdentifier(options?: IdentifierOptions) {
  const value = defineIdentifier(options);
  return { value, commit: () => attachScope(value) };
}
