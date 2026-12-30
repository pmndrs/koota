import { createOwnParameters } from './query/query';
import { spawnRows } from './entity/spawn-rows';
import { createOwnersReader } from './identifier/owners-reader';
import { $entity } from './internal';
import {
  createSiteQuery,
  createTargetList,
  createTargetWalk,
  eachColumns,
  eachMarked,
  eachNested,
  selectOwn,
} from './query/view';
import { createPairAdder, createPairRemover } from './relation/pair-ops';
import { createPairCheck, createPairReader, createTargetReader } from './relation/pair-reader';
import { createTargetQuery } from './relation/target-query';
import { createTupleCopy } from './storage/cursors';
import { createEntityReader } from './storage/entity-reader';
import { columnLength, readsCopies } from './storage/schema';
import { createTraitAdder } from './trait/adder';
import { createTraitCheck } from './trait/has';
import { createSpawner } from './trait/spawner';
import { createListWalk } from './view/ordered-view';
import { hasEntity } from './world/world';

/**
 * What the output of the Vite plugin calls. It is no public API and changes with the plugin, so
 * code written by hand has no use for it.
 */
export const $compiler = {
  $entity,
  columnLength,
  createEntityReader,
  createListWalk,
  createOwnParameters,
  createOwnersReader,
  createPairAdder,
  createPairCheck,
  createPairReader,
  createPairRemover,
  createSiteQuery,
  createSpawner,
  createTargetList,
  createTargetQuery,
  createTargetReader,
  createTargetWalk,
  createTraitAdder,
  createTraitCheck,
  createTupleCopy,
  eachColumns,
  eachMarked,
  eachNested,
  hasEntity,
  readsCopies,
  selectOwn,
  spawnRows,
};
