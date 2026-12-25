import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { assertEntityAllocated } from '../entity/entity-index';
import { ENTITY_ID_MASK } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { EMPTY_MASK_PAGE } from '../trait/mask-table';
import type { Trait } from '../trait/types';
import { NO_TARGET } from './target-pages';
import { flagTarget } from './targets';
import type { Relation } from './types';

type PairAdder = (entity: Entity, target: Entity) => void;
type PairRemover = (entity: Entity) => void;
type PairTargetRemover = (entity: Entity, target: Entity) => void;
type TargetReader = (entity: Entity) => Entity | undefined;

const UNBOUND = {};

/**
 * The code the Vite plugin puts in place of entity.add(Relation(target)) when the target is a
 * variable or a field. For a quiet exclusive tag relation with no reverse buckets, it writes the
 * target page and mask bit directly without making a pair or opening a command scope.
 */
export function createPairAdder(relation: Relation<Trait>, written: PairAdder): PairAdder {
  const def = relation[$internal];
  const trait = def.trait;
  if (assertsEnabled || !def.exclusive || trait[$internal].type !== 'tag') return written;
  return compileFunction(
    'def',
    'written',
    'owners',
    'emptyMask',
    'flag',
    'unbound',
    `// add pair ${trait.id}
    var fastCtx = unbound, fastInst = null, fastTargets = null, fastMasks = null;
    var fastBit = 0, fastIndex = null, fastSparse = null, fastDense = null;
    function slow(entity, target) {
      written(entity, target);
      if ((entity | 0) === entity) {
        var ctx = owners[(entity << 8) >>> 18];
        if (ctx !== null && ctx !== undefined && !ctx.destroyed) {
          var inst = ctx.traitInstances[${trait.id}];
          if (inst !== undefined && inst.relationTargets !== undefined) {
            fastCtx = ctx;
            fastInst = inst;
            fastTargets = inst.relationTargets;
            fastMasks = inst.masks;
            fastBit = inst.bitflag;
            fastIndex = ctx.entityIndex;
            fastSparse = fastIndex.sparse;
            fastDense = fastIndex.dense;
          }
        }
      }
    }
    return function (entity, target) {
      if ((entity | 0) === entity && (target | 0) === target) {
        var p = (entity << 8) >>> 18, o = entity & 1023;
        if (
          owners[p] === fastCtx &&
          fastCtx.deferDepth === 0 &&
          !fastCtx.unsettled &&
          fastInst.quiet &&
          fastInst.relationSourcesByTarget === undefined &&
          fastInst.relationQueries.length === 0 &&
          fastInst.orderedTraits === undefined &&
          fastInst.marks === null &&
          def.scopedIdentifiers === undefined
        ) {
          var tid = target & ${ENTITY_ID_MASK};
          var slot = fastSparse[tid];
          var page = fastTargets[p];
          if (slot < fastIndex.aliveCount && fastDense[slot] === target && page !== undefined) {
            var held = page[o];
            if (held === target) return;
            if (held === ${NO_TARGET}) {
              var maskPage = fastMasks[p];
              if (maskPage !== emptyMask) {
                page[o] = target;
                maskPage[o << 2] |= fastBit;
                fastInst.activePairs++;
                fastInst.membership++;
                fastInst.version++;
                if (fastInst.lastFlaggedTarget !== target) {
                  flag(fastCtx, tid);
                  fastInst.lastFlaggedTarget = target;
                }
                return;
              }
            } else {
              page[o] = target;
              fastInst.version++;
              if (fastInst.lastFlaggedTarget !== target) {
                flag(fastCtx, tid);
                fastInst.lastFlaggedTarget = target;
              }
              return;
            }
          }
        }
      }
      return slow(entity, target);
    };`
  )(def, written, sharedPageOwners, EMPTY_MASK_PAGE, flagTarget, UNBOUND) as PairAdder;
}

/**
 * The code the Vite plugin puts in place of entity.remove(Relation('*')). Clears a quiet
 * exclusive tag relation directly without opening a command scope.
 */
export function createPairRemover(relation: Relation<Trait>, written: PairRemover): PairRemover {
  const def = relation[$internal];
  const trait = def.trait;
  if (assertsEnabled || !def.exclusive || trait[$internal].type !== 'tag') return written;
  return compileFunction(
    'def',
    'written',
    'owners',
    'unbound',
    `// remove pair ${trait.id}
    var fastCtx = unbound, fastInst = null, fastTargets = null, fastMasks = null, fastClear = 0;
    function slow(entity) {
      written(entity);
      if ((entity | 0) === entity) {
        var ctx = owners[(entity << 8) >>> 18];
        if (ctx !== null && ctx !== undefined && !ctx.destroyed) {
          var inst = ctx.traitInstances[${trait.id}];
          if (inst !== undefined && inst.relationTargets !== undefined) {
            fastCtx = ctx;
            fastInst = inst;
            fastTargets = inst.relationTargets;
            fastMasks = inst.masks;
            fastClear = ~inst.bitflag;
          }
        }
      }
    }
    return function (entity) {
      if ((entity | 0) === entity) {
        var p = (entity << 8) >>> 18, o = entity & 1023;
        if (
          owners[p] === fastCtx &&
          fastCtx.deferDepth === 0 &&
          !fastCtx.unsettled &&
          fastInst.quiet &&
          fastInst.relationSourcesByTarget === undefined &&
          fastInst.relationQueries.length === 0 &&
          fastInst.orderedTraits === undefined &&
          fastInst.marks === null &&
          def.scopedIdentifiers === undefined
        ) {
          var page = fastTargets[p];
          if (page === undefined || page[o] === ${NO_TARGET}) return;
          page[o] = ${NO_TARGET};
          fastMasks[p][o << 2] &= fastClear;
          fastInst.activePairs--;
          fastInst.membership++;
          fastInst.version++;
          return;
        }
      }
      return slow(entity);
    };`
  )(def, written, sharedPageOwners, UNBOUND) as PairRemover;
}

/**
 * The code the Vite plugin puts in place of entity.remove(Relation(target)) when the target is a
 * variable or a field. Clears a quiet exclusive tag relation when it points at target.
 */
export function createPairTargetRemover(
  relation: Relation<Trait>,
  written: PairTargetRemover
): PairTargetRemover {
  const def = relation[$internal];
  const trait = def.trait;
  if (assertsEnabled || !def.exclusive || trait[$internal].type !== 'tag') return written;
  return compileFunction(
    'def',
    'written',
    'owners',
    'unbound',
    `// remove target pair ${trait.id}
    var fastCtx = unbound, fastInst = null, fastTargets = null, fastMasks = null, fastClear = 0;
    function slow(entity, target) {
      written(entity, target);
      if ((entity | 0) === entity) {
        var ctx = owners[(entity << 8) >>> 18];
        if (ctx !== null && ctx !== undefined && !ctx.destroyed) {
          var inst = ctx.traitInstances[${trait.id}];
          if (inst !== undefined && inst.relationTargets !== undefined) {
            fastCtx = ctx;
            fastInst = inst;
            fastTargets = inst.relationTargets;
            fastMasks = inst.masks;
            fastClear = ~inst.bitflag;
          }
        }
      }
    }
    return function (entity, target) {
      if ((entity | 0) === entity && (target | 0) === target) {
        var p = (entity << 8) >>> 18, o = entity & 1023;
        if (
          owners[p] === fastCtx &&
          fastCtx.deferDepth === 0 &&
          !fastCtx.unsettled &&
          fastInst.quiet &&
          fastInst.relationSourcesByTarget === undefined &&
          fastInst.relationQueries.length === 0 &&
          fastInst.orderedTraits === undefined &&
          fastInst.marks === null &&
          def.scopedIdentifiers === undefined
        ) {
          var page = fastTargets[p];
          if (page === undefined || page[o] !== target || target === ${NO_TARGET}) return;
          page[o] = ${NO_TARGET};
          fastMasks[p][o << 2] &= fastClear;
          fastInst.activePairs--;
          fastInst.membership++;
          fastInst.version++;
          return;
        }
      }
      return slow(entity, target);
    };`
  )(def, written, sharedPageOwners, UNBOUND) as PairTargetRemover;
}

/**
 * The code the Vite plugin puts in place of entity.targetFor(Relation). Reads the Int32Array
 * target page of an exclusive relation directly.
 */
export function createTargetReader(relation: Relation<Trait>, written: TargetReader): TargetReader {
  const def = relation[$internal];
  if (!def.exclusive) return written;
  return compileFunction(
    'def',
    'written',
    'alive',
    'owners',
    `// targetFor ${def.trait.id}
    return function (entity) {
      if ((entity | 0) !== entity) return written(entity);
      var p = (entity << 8) >>> 18;
      ${assertsEnabled ? 'alive(owners[p], entity);' : ''}
      var pages = def.sharedTargets;
      if (pages === undefined) return undefined;
      var page = pages[p];
      if (page === undefined) return undefined;
      var target = page[entity & 1023];
      return target === ${NO_TARGET} ? undefined : target;
    };`
  )(def, written, assertEntityAllocated, sharedPageOwners) as TargetReader;
}
