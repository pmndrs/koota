import { ENTITY_ID_MASK } from '../entity/handle';
import { $internal } from '../internal';
import type { MarkedRows } from '../archetype/types';
import type { Trait } from '../trait/types';
import { compileRunLoop } from './runs';
import type { CursorSource, TableCursor } from './types';

/**
 * Source for one table trait in a walk. A schema trait is read through its cursor and any other
 * through the record its row stores. The walk names its locals for the store, the cursor and
 * the record, and the archetype and row locals belong to the loops below.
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

/**
 * Each run is in one archetype, so every cursor binds its column once and seeks by row. Marks
 * limit the walk to the rows whose bits they give.
 *
 * A walk may also read traits stored by entity id, whose binds are written against the locals pg
 * and off. The run's own pg has been read by the time its rows start, so each row puts its
 * entity's page there and binds again when the page is another one.
 */
export function compileTableRunLoop(
  columns: TableCursor[],
  byEntity: string[],
  offset: boolean,
  body: string,
  marks: MarkedRows | null
) {
  const seek = columns.map(({ index }) => `var to${index} = row;`);
  if (byEntity.length !== 0) {
    seek.push(`var off = eid & 1023; pg = eid >>> 10;
        if (pg !== previous) { previous = pg; ${byEntity.join(' ')} }`);
  }
  return `${byEntity.length !== 0 ? 'var previous = -1;' : ''}
    ${compileRunLoop(
      3,
      'var members = ctx.archetypes.byId[pg].entities;',
      columns.map(({ index, bind }) => `var tb${index} = pg; ${bind}`).join(' '),
      'members[row]',
      byEntity.length !== 0,
      seek.join(' '),
      offset,
      body,
      marks
    )}`;
}

/**
 * Source that finds an entity's row and binds every table cursor when the row is in another
 * archetype. A cursor whose trait the archetype lacks binds the first archetype's column, which
 * has one row to stand in, and its mask turns every row into that one.
 */
function locate(columns: TableCursor[]) {
  const select = columns
    .map(
      ({ index: j, bind, probe }) =>
        `if (${probe} !== undefined) { tb${j} = tp; tm${j} = -1; } else { tb${j} = 0; tm${j} = 0; } ${bind}`
    )
    .join(' ');
  const seek = columns.map(({ index: j }) => `to${j} = row & tm${j};`).join(' ');
  return `var slot = off << 1, row = ids[slot + 1];
      if (ids[slot] !== tp) { tp = ids[slot]; ${select} }
      ${seek}`;
}

function declare(columns: TableCursor[]) {
  const locals = columns.map(({ index: j }) => `tb${j} = 0, to${j} = 0, tm${j} = 0`).join(', ');
  return `var rows = ctx.archetypes.rows, tp = -1, ${locals};`;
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
      ${locate(columns)}
      ${body}
    }`;
}
