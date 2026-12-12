import type { Trait } from './types';

/**
 * What the trait definition needs from code that reaches into other domains: recompiling a
 * trait's access wrapper when its storage changes. Access installs itself here when it loads so
 * the trait definition does not import it.
 */
export const storageHook: {
  access: ((trait: Trait) => void) | null;
} = {
  access: null,
};
