import { ENTITY_ID_MASK } from '../entity/handle';

export type TableCursor = { index: number; bind: string };

/** Bind the cursor's native page when its physical address crosses a chunk boundary. */
function locate({ index: j, bind }: TableCursor, page: string) {
  return `var addr${j} = (${page}?.[off] || 1) - 1, to${j} = addr${j} & 1023;
    if ((addr${j} >>> 10) !== tp${j}) { tp${j} = addr${j} >>> 10; ${bind} }`;
}

/** Gather table rows by entity while the sparse columns and slot maps stay bound per page. */
export function compileMixedLoop(columns: TableCursor[], sparse: string[], body: string) {
  const pages = columns.map(({ index: j }) => `var ids${j} = slots${j}[pg];`);
  const rows = columns.map((column) => locate(column, `ids${column.index}`));
  return `
    var previous = -1;
    for (var i = 0; i < length; i++) {
      var entity = entities[i], eid = entity & ${ENTITY_ID_MASK}, pg = eid >>> 10, off = eid & 1023;
      if (pg !== previous) {
        previous = pg;
        ${sparse.join(' ')}
        ${pages.join(' ')}
      }
      ${rows.join(' ')}
      ${body}
    }`;
}

/** Adjacent view members in one live chunk can advance together from a single address lookup. */
export function compileTableLoop(columns: TableCursor[], body: string) {
  const first = columns[0].index;
  const aligned = columns
    .slice(1)
    .map(({ index }) => ` && addr${index} === addr${first}`)
    .join('');
  const rows = columns.map((column) => locate(column, `slots${column.index}[pg]`)).join(' ');
  const advance = columns.map(({ index: j }) => `to${j} = (to${j} + 1) | 0;`).join(' ');
  return `
    var chunks = ctx.tables.chunks;
    for (var i = 0; i < length;) {
      var entity = entities[i], eid = entity & ${ENTITY_ID_MASK}, pg = eid >>> 10, off = eid & 1023;
      ${rows}
      var chunk = chunks[tp${first}];
      var sequence = chunk${aligned} ? chunk.entities : null;
      do {
        ${body}
        if ((i = (i + 1) | 0) === length) break;
        entity = entities[i];
        ${advance}
      } while (sequence && sequence[to${first}] === entity);
    }`;
}
