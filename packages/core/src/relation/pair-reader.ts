import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { assertEntityAllocated } from '../entity/entity-index';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';
import { firstTargetInPages, hasTargetInPages } from './target-pages';
import type { Relation } from './types';

type Reader = (entity: Entity, target: Entity) => unknown;

/** From this length on indexOf is faster than a loop, since it compares several targets at once. */
const SCAN_LIMIT = 64;

/**
 * The code the Vite plugin puts in place of entity.get(Relation(target)) and what follows it. It
 * finds the pair and copies only what the code goes on to use, which pick names: one field, one
 * element of a tuple, a record of the fields listed, or the whole record when it is left out. No
 * pair is made. It is no public API.
 *
 * It answers only for what it finds. Anything else goes to the code as it was written: a target
 * that is no entity and a source without the pair. When the code takes undefined for a source
 * without the pair, that is answered here. Assertions add the check of the entity that get makes.
 *
 * The source lists its targets, and each column of the store lists the values in the same order.
 * An exclusive relation holds one target and one value in place of the lists. A record is
 * complete before its target is listed, so a target that is found has every field. The world is
 * found on each call, since the store of a relation belongs to a world. Each reader is a function
 * of its own, so V8 sees only the values of those columns in it.
 */
export function createPairReader(
  relation: Relation<Trait>,
  written: Reader,
  optional: boolean,
  pick?: string | string[],
  element?: number
): Reader {
  const { trait, exclusive } = relation[$internal];
  const { type } = trait[$internal];
  if (type === 'tag') return written;
  const schema = trait.schema as Record<string, unknown>;
  const whole = type === 'aos';
  const names = whole ? [''] : pick === undefined ? Object.keys(schema) : [pick].flat();
  const values = names.map((name) => {
    const column = whole ? 'store' : `store[${JSON.stringify(name)}]`;
    const value = `${column}[p][o]${exclusive ? '' : '[i]'}`;
    if (whole || !Array.isArray(schema[name])) return value;
    return element === undefined ? `${value}.slice()` : `${value}[${element}]`;
  });
  const record = names.map((name, k) => `${JSON.stringify(name)}: ${values[k]}`);
  const result = whole || typeof pick === 'string' ? values[0] : `{ ${record.join(', ')} }`;
  const found = `{ var store = instance.store; return ${result}; }`;
  return compileFunction(
    'written',
    'alive',
    'owners',
    `// ${trait.id} ${names.join()} ${element ?? ''}
    return function (entity, target) {
      if (typeof target !== 'number') return written(entity, target);
      var p = (entity << 8) >>> 18, o = entity & 1023;
      var world = owners[p];
      ${assertsEnabled ? 'alive(world, entity);' : ''}
      var instance = world.traitInstances[${trait.id}];
      var pages = instance === undefined ? undefined : instance.relationTargets;
      var page = pages === undefined ? undefined : pages[p];
      if (page !== undefined) {
        var held = page[o];
        ${
          exclusive
            ? `if (held === target) ${found}`
            : `if (held !== undefined) {
          var i = 0, n = held.length;
          if (n < ${SCAN_LIMIT}) while (i < n && held[i] !== target) i++;
          else if ((i = held.indexOf(target)) === -1) i = n;
          if (i < n) ${found}
        }`
        }
      }
      return ${optional ? 'undefined' : 'written(entity, target)'};
    };`
  )(written, assertEntityAllocated, sharedPageOwners) as Reader;
}

/**
 * The same for entity.has(Relation(target)), where the target can be the wildcard. A relation is
 * exclusive for good, so each kind has a function with nothing of the other in it.
 */
export function createPairCheck(relation: Relation<Trait>) {
  const asMethod = (entity: Entity, target: Entity | '*') => entity.has(relation(target));
  if (assertsEnabled) return asMethod;
  const def = relation[$internal];
  return def.exclusive
    ? (entity: Entity, target: Entity | '*') =>
        typeof target === 'number' || target === '*'
          ? hasTargetInPages(def.sharedTargets, entity, target, true)
          : asMethod(entity, target)
    : (entity: Entity, target: Entity | '*') =>
        typeof target === 'number' || target === '*'
          ? hasTargetInPages(def.sharedTargets, entity, target, false)
          : asMethod(entity, target);
}

/** The same for entity.targetFor(Relation). */
export function createTargetReader(relation: Relation<Trait>) {
  if (assertsEnabled) return (entity: Entity) => entity.targetFor(relation);
  const def = relation[$internal];
  return def.exclusive
    ? (entity: Entity) => firstTargetInPages(def.sharedTargets, entity, true)
    : (entity: Entity) => firstTargetInPages(def.sharedTargets, entity, false);
}
