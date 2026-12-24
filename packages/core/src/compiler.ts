import { createOwnQuery } from './query/query';
import { eachColumns } from './query/view';
import { createPairReader } from './relation/pair-reader';
import { createTargetQuery } from './relation/target-query';
import { createEntityReader } from './storage/entity-reader';
import { columnLength, readsCopies } from './storage/schema';
import { createSpawner } from './trait/spawner';

/**
 * What the output of the Vite plugin calls. It is no public API and changes with the plugin, so
 * code written by hand has no use for it.
 */
export const $compiler = {
  columnLength,
  createEntityReader,
  createOwnQuery,
  createPairReader,
  createSpawner,
  createTargetQuery,
  eachColumns,
  readsCopies,
};
