import { compileRowAt } from '../archetype/row-pages';
import { sharedRows } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';

type FieldReader = (entity: Entity) => unknown;

/**
 * The code the Vite plugin puts in place of entity.get(Trait).field when the field is a scalar.
 * It finds the entity and reads that one column, so no record is made. It is no public API.
 *
 * It answers only for what it finds. Anything else goes to get itself, which then throws or
 * answers as it would without the plugin: a receiver that is no entity, a trait no world uses
 * yet and an entity that lacks the trait. An optional read of an entity that lacks the trait is
 * common enough to answer here. Development builds always use get, which checks the entity.
 *
 * The stores are read from the trait on each call, since the reader is made before any world
 * registers the trait and a world can move the trait later. Each trait and field gets its own
 * function, so V8 sees only the values of that column in it.
 */
export function createFieldReader(trait: Trait, key: string, optional: boolean): FieldReader {
  const field = JSON.stringify(key);
  const slow = optional
    ? (entity: any) => entity.get(trait)?.[key]
    : (entity: any) => entity.get(trait)[key];
  if (assertsEnabled) return slow;
  return compileFunction(
    'context',
    'mask',
    'rows',
    'slow',
    `// ${trait.id} ${key}
    return function (entity) {
      if (typeof entity !== 'number') return slow(entity);
      var page = (entity << 8) >>> 18, offset = entity & 1023;
      var sparse = context.sharedStore, tables = context.tableStore;
      if (sparse !== undefined && (mask.table[page][offset << 2] & mask.bit) !== 0)
        return sparse[${field}][page][offset];
      if (tables !== undefined && mask.tables !== 0) {
        var words = rows[page];
        ${compileRowAt('words', 'offset')}
        var column = tables[${field}][ta];
        if (ta !== 0 && column !== undefined) return column[row];
      }
      ${optional ? 'if (mask.users !== 0) return undefined;' : ''}
      return slow(entity);
    };`
  )(trait[$internal], trait[$internal].sharedMask, sharedRows, slow) as FieldReader;
}
