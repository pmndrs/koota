import { ENTITY_ID_MASK } from '../entity/handle';
import { $internal } from '../internal';
import type { MarkedRows } from '../archetype/types';
import type { Trait } from '../trait/types';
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
 * Source for the walk of runs of rows. A run is a stretch of rows in one archetype, listed as the
 * archetype's id, the first row and the count of entities up to the end of the run. Every cursor
 * binds its column once per run and seeks by row. The body reads the local i as the entity's
 * index, which counts on from first0.
 *
 * Marks limit the walk to the rows of the run that are in it. They bring a bind that runs once
 * per run and the loops over those rows, and the index then counts the rows visited.
 *
 * The first row of a run is stepped before the loop. A callback that reads a const, a let or an
 * import from outside carries a check for an unset variable, and with it in the loop V8 repeats
 * every check and load of the run on each row. A step ahead of the loop lets V8 drop them.
 *
 * A walk may also read traits stored by entity id, whose binds are written against the locals pg
 * and off. The run's own pg has been read by the time its rows start, so each row puts its
 * entity's page there and binds again when the page is another one.
 *
 * A row's entity is read only when a bind or the body names it.
 */
export function compileTableRunLoop(
  columns: TableCursor[],
  byEntity: string[],
  body: string,
  marks: MarkedRows | null
) {
  const entity = byEntity.length !== 0 || /\bentity\b/.test(body);
  const row = `${entity ? 'var entity = members[row];' : ''}
        ${columns.map(({ index }) => `var to${index} = row;`).join(' ')}
        ${
          byEntity.length === 0
            ? ''
            : `var eid = entity & ${ENTITY_ID_MASK}, off = eid & 1023; pg = eid >>> 10;
        if (pg !== previous) { previous = pg; ${byEntity.join(' ')} }`
        }
        ${body}`;
  const rows =
    marks === null
      ? `var shift = (delta + first0) | 0;
      if (start < limit) {
        var row = start, i = (row + shift) | 0;
        ${row}
        for (row = (start + 1) | 0; row < limit; row = (row + 1) | 0) {
          i = (row + shift) | 0;
          ${row}
        }
      }`
      : `${marks.bind}
      ${marks.rows(`var i = n; n = (n + 1) | 0;
          ${row}`)}`;
  return `var first = 0${marks === null ? '' : ', n = first0 | 0'}${byEntity.length === 0 ? '' : ', previous = -1'};
    for (var r = 0; r < runs.length; r += 3) {
      var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
      var delta = first - start, limit = end - delta;
      ${entity ? 'var members = ctx.archetypes.byId[pg].entities;' : ''}
      ${columns.map(({ index, bind }) => `var tb${index} = pg; ${bind}`).join(' ')}
      ${rows}
      first = end;
    }`;
}

/**
 * The walk by entity. It hoists row-page and sparse-page bindings per page stretch, and binds
 * table columns once per archetype stretch so the innermost row loop keeps cursor columns
 * loop-invariant. When every table trait is required by the query, no presence probe or row mask
 * is needed.
 */
export function compileTableLoop(
  columns: TableCursor[],
  sparse: string[],
  body: string,
  required = false
) {
  const locals = columns
    .map(({ index: j }) =>
      required ? `tb${j} = 0, to${j} = 0` : `tb${j} = 0, to${j} = 0, tm${j} = 0`
    )
    .join(', ');
  const select = required
    ? columns.map(({ index: j, bind }) => `tb${j} = tp; ${bind}`).join(' ')
    : columns
        .map(
          ({ index: j, bind, probe }) =>
            `if (${probe} !== undefined) { tb${j} = tp; tm${j} = -1; } else { tb${j} = 0; tm${j} = 0; } ${bind}`
        )
        .join(' ');
  const seek = required
    ? columns.map(({ index: j }) => `to${j} = row;`).join(' ')
    : columns.map(({ index: j }) => `to${j} = row & tm${j};`).join(' ');
  return `if (length !== 0) {
    var rows = ctx.archetypes.rows, ${locals};
    var i = 0, entity = entities[0], eid = entity & ${ENTITY_ID_MASK};
    walk: for (;;) {
      var pg = eid >>> 10;
      ${sparse.join(' ')}
      var ids = rows[pg];
      for (;;) {
        var off = eid & 1023, slot = off << 1, tp = ids[slot], row = ids[slot + 1];
        ${select}
        for (;;) {
          ${seek}
          ${body}
          if ((i = (i + 1) | 0) === length) break walk;
          entity = entities[i]; eid = entity & ${ENTITY_ID_MASK};
          if (eid >>> 10 !== pg) continue walk;
          off = eid & 1023; slot = off << 1;
          if (ids[slot] !== tp) break;
          row = ids[slot + 1];
        }
      }
    }
  }`;
}
