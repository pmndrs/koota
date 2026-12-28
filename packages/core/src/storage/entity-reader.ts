import { compileRowAt } from '../archetype/row-pages';
import { sharedRows } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { assertEntityAllocated } from '../entity/entity-index';
import { ENTITY_ID_MASK } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal, $movedRead, $read } from '../internal';
import type { Trait } from '../trait/types';
import { noop } from './accessors';
import { getStride } from './schema';
import type { EntityAccess, Schema } from './types';

type Reader = (entity: Entity) => unknown;

/** The column readers of one call site, each beside the accessor of the trait it was made for. */
type Bound = { source?: unknown; read?: Reader; movedSource?: unknown; moved?: Reader };

/**
 * The code the Vite plugin puts in place of entity.get(Trait) and what follows it. It finds the
 * entity and copies only what the code goes on to use, which pick names: one field, one element of
 * a tuple, a record of the fields listed, or the whole record when it is left out. It is no
 * public API.
 *
 * It answers only for what it finds. Anything else goes to the code as it was written, which then
 * throws or answers as it would without the plugin: a receiver that is no entity, a trait no world
 * uses yet and an entity that lacks the trait. When the code takes undefined for an entity that
 * lacks the trait, that is common enough to answer here, and so is an entity that is undefined
 * where the code reads it through a chain. Every build reads this way, and
 * assertions add the check of the entity that get makes. A state of a machine has a store in each
 * world and none on the trait, so it is always read as written.
 *
 * It takes the way get takes, by the accessors a world put on the trait, and reads the columns
 * they read through a function bound to them. V8 then knows the columns, as it does in get. The
 * reader is made before any world registers the trait, so it binds at the first read that finds
 * an accessor, and again when a hot edit replaced it. Each reader is a function of its own, so V8
 * sees only the values of those columns in it. Once some world stores the trait by entity id, an
 * undefined there is either no record or a field that holds undefined, which the code as written
 * tells apart where the difference matters.
 */
export function createEntityReader(
  trait: Trait,
  written: Reader,
  chained: boolean,
  optional: boolean,
  pick?: string | string[],
  element?: number
): Reader {
  const context = trait[$internal];
  if (context.type === 'tag') return written;
  const bound: Bound = {};
  const access = trait as EntityAccess;
  const tag = `// ${trait.id} ${[pick].flat().join()} ${element ?? ''}`;

  function bind() {
    bound.source = access[$read];
    // Until a world keeps the trait in tables, its first accessor reads by entity id.
    const inTables = context.tableStore !== undefined;
    const store = inTables ? context.tableStore : context.sharedStore;
    bound.read = bindColumns(trait, store, inTables, optional ? noop : written, tag, pick, element);
  }

  function bindMoved() {
    bound.movedSource = access[$movedRead];
    bound.moved = bindColumns(trait, context.sharedStore, false, noop, tag, pick, element);
  }

  return compileFunction(
    'args',
    `${tag}
    const [trait, $read, $movedRead, bound, bind, bindMoved, mask, written, alive, owners] = args;
    return function (entity) {
      ${chained ? 'if (entity === undefined) return undefined;' : ''}
      if (typeof entity !== 'number') return written(entity);
      ${assertsEnabled ? `alive(owners[(entity & ${ENTITY_ID_MASK}) >>> 10], entity);` : ''}
      const moved = trait[$movedRead];
      if (moved !== undefined) {
        if (moved !== bound.movedSource) bindMoved();
        const value = bound.moved(entity);
        if (value !== undefined) return value;
        ${optional ? 'if (mask.tables === 0) return undefined;' : 'return written(entity);'}
      }
      const source = trait[$read];
      if (source !== undefined) {
        if (source !== bound.source) bind();
        return bound.read(entity);
      }
      return written(entity);
    };`
  )([
    trait,
    $read,
    $movedRead,
    bound,
    bind,
    bindMoved,
    context.sharedMask,
    written,
    assertEntityAllocated,
    sharedPageOwners,
  ]) as Reader;
}

/**
 * Reads what a call site picks from one store, in the tables or by entity id. An entity whose
 * record is not there and a field a hot edit took away go to miss, which is noop where undefined
 * is the answer.
 *
 * Code that takes no undefined throws on a miss. A table without the trait has no column, so the
 * read throws by itself and needs no test. An entity with no row is sent past the column at id 0,
 * which holds the defaults that stand in for a missing trait elsewhere. A test would leave the
 * loop of the call site through a branch that never ran, and V8 then repeats every check of the
 * read on each turn instead of once before the loop. Development keeps the test, for the message
 * the code as written gives.
 */
function bindColumns(
  trait: Trait,
  store: unknown,
  inTables: boolean,
  miss: Reader,
  tag: string,
  pick: string | string[] | undefined,
  element: number | undefined
): Reader {
  const schema = trait.schema as Schema;
  const whole = trait[$internal].type === 'aos';
  const names = whole ? [''] : pick === undefined ? Object.keys(schema) : [pick].flat();
  if (!whole && !names.every((name) => Object.hasOwn(schema, name))) return miss;
  const values = names.map((name, k) => {
    const stride = whole ? 0 : getStride(schema, name);
    if (stride === 0) return `c${k}[o]`;
    const at = (c: number) => `c${k}[o * ${stride} + ${c}]`;
    if (element !== undefined) return at(element);
    return `[${Array.from({ length: stride }, (_, c) => at(c)).join(', ')}]`;
  });
  const record = names.map((name, k) => `${JSON.stringify(name)}: ${values[k]}`);
  const result = whole || typeof pick === 'string' ? values[0] : `{ ${record.join(', ')} }`;
  // A record or a tuple that shares a return with undefined is allocated. A miss that goes through
  // a call keeps the two apart, so V8 can take the record apart where it is used.
  const none = miss === noop && !/^[{[]/.test(result) ? 'return undefined;' : 'return miss(entity);';
  const throws = inTables && miss !== noop && !assertsEnabled;
  const test = (missing: string) => (throws ? '' : `if (${missing}) ${none}`);
  const locate = inTables
    ? `var words = rows[p]; ${compileRowAt('words', 'o')} ${test('ta === 0')} o = row;`
    : test('(mask.table[p][o << 2] & mask.bit) === 0');
  const id = throws ? 'ta === 0 ? -1 : ta' : 'ta';
  const at = inTables ? 'last' : 'p';
  const [first, ...others] = names.map((_, k) => `var c${k} = s${k}[${at}];`);
  // Entities read one after another are mostly in one table, so its columns are read without
  // waiting for the row to name the table. Only a table that has the trait is remembered.
  const guess = inTables
    ? `if (ta !== last) { ${names.map((_, k) => `c${k} = s${k}[${k === 0 ? id : 'ta'}];`).join(' ')} if (c0 !== undefined) last = ta; }`
    : '';
  return compileFunction(
    'store',
    'rows',
    'mask',
    'miss',
    `${tag}
    ${names.map((name, k) => `const s${k} = store${whole ? '' : `[${JSON.stringify(name)}]`};`).join(' ')}
    ${inTables ? 'let last = 1;' : ''}
    return function (entity) {
      var p = (entity << 8) >>> 18, o = entity & 1023;
      ${locate}
      ${inTables ? `${first} ${others.join(' ')} ${guess} ${test('c0 === undefined')}` : `${first} ${test('c0 === undefined')} ${others.join(' ')}`}
      return ${result};
    };`
  )(store, sharedRows, trait[$internal].sharedMask, miss) as Reader;
}
