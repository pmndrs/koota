// What the output of the Vite plugin calls. It is no public API and changes with the plugin, so
// code written by hand has no use for it. Each helper is an export of its own, so an app bundles
// only those its compiled code names.

// Loads core in the order its index sets, whichever entry a module imports first.
import './index';

export { readArchetypeId, readRow } from './archetype/entity-rows';
export { getEntityId } from './entity/handle';
export { spawnRows } from './entity/spawn-rows';
export { createSpawner } from './entity/spawner';
export { createOwnersReader } from './identifier/owners-reader';
export { createOwnParameters } from './query/query';
export { createTargetWalk, endTargetWalk } from './query/target-walk';
export {
  createSiteQuery,
  createTargetList,
  createTargetQuery,
  eachColumns,
  eachFollowed,
  eachMarked,
  eachNested,
  selectOwn,
} from './query/view';
export { createPairAdder, createPairRemover } from './relation/pair-ops';
export { createPairCheck, createPairReader, createTargetReader } from './relation/pair-reader';
export { readHeldTarget } from './relation/target-pages';
export { createTupleCopy } from './storage/cursors';
export { createEntityReader } from './storage/entity-reader';
export { columnLength, readsCopies } from './storage/schema';
export { createTraitAdder } from './trait/adder';
export { createTraitCheck } from './trait/has';
export { createWorldReader, hasEntity } from './world/world';
export { $entity, $instances } from './internal';
