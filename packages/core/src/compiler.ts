import { readArchetypeId, readRow } from './archetype/entity-rows';
import { createOwnParameters } from './query/query';
import { spawnRows } from './entity/spawn-rows';
import { getEntityId } from './entity/handle';
import { createOwnersReader } from './identifier/owners-reader';
import { $entity, $instances } from './internal';
import {
  createSiteQuery,
  createTargetList,
  eachColumns,
  eachFollowed,
  eachMarked,
  eachNested,
  selectOwn,
} from './query/view';
import { createTargetWalk, endTargetWalk } from './query/target-walk';
import { createPairAdder, createPairRemover } from './relation/pair-ops';
import { createPairCheck, createPairReader, createTargetReader } from './relation/pair-reader';
import { readHeldTarget } from './relation/target-pages';
import { createTargetQuery } from './relation/target-query';
import { createTupleCopy } from './storage/cursors';
import { createEntityReader } from './storage/entity-reader';
import { columnLength, readsCopies } from './storage/schema';
import { createTraitAdder } from './trait/adder';
import { createTraitCheck } from './trait/has';
import { createSpawner } from './trait/spawner';
import { createWorldReader, hasEntity } from './world/world';

/**
 * What the output of the Vite plugin calls. It is no public API and changes with the plugin, so
 * code written by hand has no use for it.
 */
export const $compiler = {
  $entity,
  $instances,
  columnLength,
  createEntityReader,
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
  createWorldReader,
  eachColumns,
  eachFollowed,
  eachMarked,
  eachNested,
  endTargetWalk,
  getEntityId,
  hasEntity,
  readArchetypeId,
  readHeldTarget,
  readRow,
  readsCopies,
  selectOwn,
  spawnRows,
};
