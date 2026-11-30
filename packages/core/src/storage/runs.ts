import { ENTITY_ID_MASK, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';

/**
 * A run is a stretch of consecutive rows on one storage page. Runs are listed as the page, the
 * first row and the count of entities up to the end of the run. A run of entity ids adds the
 * handle of its first entity, so a walk needs nothing but the runs.
 */

/**
 * The runs of a list whose rows are entity ids. Null when the list is too scattered for runs to
 * beat a walk by entity.
 */
export function findEntityRuns(entities: readonly Entity[], length: number): number[] | null {
  // Most scattered lists show it in their first entities, before anything is allocated.
  const probe = Math.min(length, 33);
  let breaks = 0;
  for (let i = 1; i < probe; i++) {
    if (entities[i] !== entities[i - 1] + 1 && ++breaks > 8) return null;
  }
  const runs: number[] = [];
  for (let i = 0; i < length;) {
    const entity = entities[i];
    const eid = entity & ENTITY_ID_MASK;
    const row = eid & 1023;
    let end = i + 1;
    // Consecutive handles let the walk rebuild each one from the first, generation included.
    const limit = Math.min(length, i + PAGE_SIZE - row);
    for (let next = entity + 1; end < limit && entities[end] === next; next++) end++;
    runs.push(eid >>> 10, row, end, entity);
    // A scattered prefix rejects the list before the rest is scanned.
    if (runs.length > 4 * (8 + (end >>> 5))) return null;
    i = end;
  }
  return runs;
}

/**
 * Source for the loop over runs of entity ids. The bind runs once per run against the local pg
 * and the body once per row against the local off. Each handle is rebuilt from the first one of
 * its run.
 */
export function compileEntityRunLoop(bind: string, needsId: boolean, offset: boolean, body: string) {
  return compileRunLoop(
    4,
    'var base = runs[r + 3] - start;',
    bind,
    '(base + row) | 0',
    needsId,
    'var off = row;',
    offset,
    body,
    null
  );
}

/**
 * The loop every run walk shares. Storage fills in how many numbers a run takes, how a run binds
 * and how a row is found. The body reads the local i as the entity's index, which counts from
 * first0 when the walk is given an offset and from zero otherwise.
 *
 * A walk may be given marks: a bind that runs once per run and an expression for the rows of
 * each 32 that are in the walk, one bit per row. The loop then visits the set bits alone, lowest
 * first, and the index counts the rows visited. A run rarely starts or ends on a word, so the
 * first and last word are cut to it.
 */
export function compileRunLoop(
  stride: number,
  enter: string,
  bind: string,
  entity: string,
  needsId: boolean,
  seek: string,
  offset: boolean,
  body: string,
  marks: { bind: string; word: string } | null
) {
  const row = `var entity = ${entity};
        ${needsId ? `var eid = entity & ${ENTITY_ID_MASK};` : ''}
        ${seek}
        ${body}`;
  const rows =
    marks === null
      ? `${offset ? 'var shift = (delta + first0) | 0;' : ''}
      for (var row = start; row < limit; row = (row + 1) | 0) {
        var i = (row + ${offset ? 'shift' : 'delta'}) | 0;
        ${row}
      }`
      : `${marks.bind}
      var w0 = start >>> 5, w1 = (limit - 1) >>> 5;
      for (var w = w0; w <= w1; w = (w + 1) | 0) {
        var word = ${marks.word};
        if (w === w0) word &= -1 << (start & 31);
        if (w === w1) word &= -1 >>> (31 - ((limit - 1) & 31));
        while (word !== 0) {
          var row = ((w << 5) + 31 - Math.clz32(word & -word)) | 0;
          word &= word - 1;
          var i = n; n = (n + 1) | 0;
          ${row}
        }
      }`;
  return `var first = 0${marks === null ? '' : ', n = first0 | 0'};
    for (var r = 0; r < runs.length; r += ${stride}) {
      var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
      var delta = first - start, limit = end - delta;
      ${enter}
      ${bind}
      ${rows}
      first = end;
    }`;
}
