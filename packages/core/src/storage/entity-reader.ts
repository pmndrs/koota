import { compileRowAt } from '../archetype/row-pages';
import { sharedRows } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { assertEntityAllocated } from '../entity/entity-index';
import { ENTITY_ID_MASK } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';
import { getStride } from './schema';
import type { Schema } from './types';

type Reader = (entity: Entity) => unknown;

/**
 * The code the Vite plugin puts in place of entity.get(Trait) and what follows it. It finds the
 * entity and copies only what the code goes on to use, which pick names: one field, one element of
 * a tuple, a record of the fields listed, or the whole record when it is left out. It is no
 * public API.
 *
 * It answers only for what it finds. Anything else goes to the code as it was written, which then
 * throws or answers as it would without the plugin: a receiver that is no entity, a trait no world
 * uses yet and an entity that lacks the trait. When the code takes undefined for an entity that
 * lacks the trait, that is common enough to answer here. Every build reads this way, and
 * assertions add the check of the entity that get makes. A state of a machine has a store in each
 * world and none on the trait, so it is always read as written.
 *
 * The stores are read from the trait on each call, since the reader is made before any world
 * registers the trait and a world can move the trait later. Each reader is a function of its own,
 * so V8 sees only the values of those columns in it.
 */
export function createEntityReader(
  trait: Trait,
  written: Reader,
  optional: boolean,
  pick?: string | string[],
  element?: number
): Reader {
  const context = trait[$internal];
  if (context.type === 'tag') return written;
  const schema = trait.schema as Schema;
  const whole = context.type === 'aos';
  const names = whole ? [''] : pick === undefined ? Object.keys(schema) : [pick].flat();
  const values = names.map((name, k) => {
    const stride = whole ? 0 : getStride(schema, name);
    if (stride === 0) return `c${k}[o]`;
    const at = (c: number) => `c${k}[o * ${stride} + ${c}]`;
    if (element !== undefined) return at(element);
    return `[${Array.from({ length: stride }, (_, c) => at(c)).join(', ')}]`;
  });
  const record = names.map((name, k) => `${JSON.stringify(name)}: ${values[k]}`);
  const result = whole || typeof pick === 'string' ? values[0] : `{ ${record.join(', ')} }`;
  /** Copies from a store at page p and offset o. The first column is missing without the trait. */
  const copy = (store: string) => {
    const [first, ...others] = names.map((name, k) => {
      return `var c${k} = ${store}${whole ? '' : `[${JSON.stringify(name)}]`}[p];`;
    });
    return `${first} if (c0 !== undefined) { ${others.join(' ')} return ${result}; }`;
  };
  // One value is read in each place its store is found, so V8 merges nothing before the read. A
  // larger copy is written once, so the function stays small enough to inline.
  const single = !result.includes(',');
  const use = (store: string) => (single ? copy(store) : `store = ${store};`);
  // A hot edit can give a trait that takes them other fields than the ones read here, and the code
  // as written reads those. With assertions on, the handle is checked as get checks it.
  const edited =
    context.schemaId === undefined
      ? ''
      : `if (context.schemaId !== ${context.schemaId}) return written(entity);`;
  const alive = assertsEnabled ? `alive(owners[(entity & ${ENTITY_ID_MASK}) >>> 10], entity);` : '';
  return compileFunction(
    'context',
    'mask',
    'rows',
    'written',
    'alive',
    'owners',
    `// ${trait.id} ${names.join()} ${element ?? ''}
    return function (entity) {
      if (typeof entity !== 'number') return written(entity);
      ${edited}
      ${alive}
      var p = (entity << 8) >>> 18, o = entity & 1023;
      var sparse = context.sharedStore, tables = context.tableStore, store;
      if (sparse !== undefined && (mask.table[p][o << 2] & mask.bit) !== 0) {
        ${use('sparse')}
      } else if (tables !== undefined && mask.tables !== 0) {
        var words = rows[p];
        ${compileRowAt('words', 'o')}
        if (ta !== 0) {
          p = ta;
          o = row;
          ${use('tables')}
        }
      }
      ${single ? '' : `if (store !== undefined) { ${copy('store')} }`}
      ${optional ? 'if (mask.users !== 0 && (sparse !== undefined || tables !== undefined)) return undefined;' : ''}
      return written(entity);
    };`
  )(
    context,
    context.sharedMask,
    sharedRows,
    written,
    assertEntityAllocated,
    sharedPageOwners
  ) as Reader;
}
