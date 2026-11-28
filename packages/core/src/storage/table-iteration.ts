import { ENTITY_ID_MASK } from '../entity/handle';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';
import { compileRunLoop } from './runs';
import type { CursorSource, TableCursor } from './types';

/**
 * Source for one table trait in a walk. A schema trait is read through its cursor and any other
 * through the record its row stores. The walk names its locals for the store, the cursor and
 * the record, and the chunk and row locals belong to the loops below.
 */
export function compileTableCursor(
  index: number,
  store: string,
  cursor: string,
  record: string,
  trait: Trait
): { column: TableCursor; source: CursorSource | undefined; read: string } {
  const compiler = trait[$internal].cursor;
  if (compiler === undefined) {
    return {
      column: { index, bind: `var records${index} = ${store}[tb${index}];`, probe: `${store}[tp]` },
      source: undefined,
      read: `var ${record} = records${index}[to${index}];`,
    };
  }
  const source = compiler.compile(cursor, store, `tb${index}`, `to${index}`);
  const key = JSON.stringify(Object.keys(trait.schema)[0]);
  return {
    column: { index, bind: source.bind, probe: `${store}[${key}][tp]` },
    source,
    read: '',
  };
}

/** Each run is a chunk, so every cursor binds it once and the row is the offset in it. */
export function compileTableRunLoop(columns: TableCursor[], body: string) {
  return compileRunLoop(
    'var members = ctx.tables.chunks[pg].entities;',
    columns.map(({ index, bind }) => `var tb${index} = pg; ${bind}`).join(' '),
    'members[row]',
    false,
    columns.map(({ index }) => `var to${index} = row;`).join(' '),
    body
  );
}

/**
 * Source that finds an entity's row and binds every table cursor when the row enters another
 * chunk. A cursor whose trait the chunk lacks binds chunk 0, which has a spare row at every
 * offset, so the row needs no adjusting.
 */
function locate(columns: TableCursor[], rows: string) {
  const seek = columns.map(({ index: j }) => `to${j} = row;`).join(' ');
  const select = columns
    .map(({ index: j, bind, probe }) => `tb${j} = ${probe} !== undefined ? tp : 0; ${bind}`)
    .join(' ');
  return `var addr = ((${rows}) || 1) - 1, row = addr & 1023;
      ${seek}
      if ((addr >>> 10) !== tp) { tp = addr >>> 10; ${select} }`;
}

function declare(columns: TableCursor[]) {
  const locals = columns.map(({ index: j }) => `tb${j} = 0, to${j} = 0`).join(', ');
  return `var rows = ctx.tables.rows, tp = -1, ${locals};`;
}

/**
 * The walk by entity. It finds each entity's row, while any columns stored by entity id stay
 * bound per entity page.
 */
export function compileTableLoop(columns: TableCursor[], sparse: string[], body: string) {
  return `
    ${declare(columns)}
    var previous = -1;
    for (var i = 0; i < length; i++) {
      var entity = entities[i], eid = entity & ${ENTITY_ID_MASK}, pg = eid >>> 10, off = eid & 1023;
      if (pg !== previous) {
        previous = pg;
        ${sparse.join(' ')}
        var ids = rows[pg];
      }
      ${locate(columns, 'ids?.[off]')}
      ${body}
    }`;
}
