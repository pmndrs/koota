import { createOwnParameters, createOwnQuery } from './query/query';
import { spawnRows } from './entity/spawn-rows';
import { createOwnersReader } from './identifier/owners-reader';
import { eachColumns, eachMarked, selectOwn } from './query/view';
import { createPairAdder, createPairRemover } from './relation/pair-ops';
import { createPairReader } from './relation/pair-reader';
import { createTargetQuery } from './relation/target-query';
import { createArrayLoop, holdsValue, isLong } from './storage/array-loop';
import { createTupleCopy } from './storage/cursors';
import { createEntityReader } from './storage/entity-reader';
import { columnLength, readsCopies } from './storage/schema';
import { createSpawner } from './trait/spawner';

/**
 * What the output of the Vite plugin calls. It is no public API and changes with the plugin, so
 * code written by hand has no use for it.
 */
export const $compiler = {
  columnLength,
  createArrayLoop,
  holdsValue,
  isLong,
  createEntityReader,
  createOwnParameters,
  createOwnQuery,
  createOwnersReader,
  createPairAdder,
  createPairReader,
  createPairRemover,
  createSpawner,
  createTargetQuery,
  createTupleCopy,
  eachColumns,
  eachMarked,
  readsCopies,
  selectOwn,
  spawnRows,
};
