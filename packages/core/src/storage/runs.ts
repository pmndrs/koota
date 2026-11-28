import { ENTITY_ID_MASK, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { Table } from './types';

/**
 * A run is a stretch of consecutive rows on one storage page. Runs are listed as triples of
 * page, first row and the count of entities up to the end of the run.
 */

/**
 * The runs of a list whose rows are entity ids. Null when the list is too scattered for runs to
 * beat a walk by entity.
 */
export function findEntityRuns(entities: readonly Entity[], length: number): number[] | null {
  const runs: number[] = [];
  for (let i = 0; i < length;) {
    const entity = entities[i];
    const eid = entity & ENTITY_ID_MASK;
    const row = eid & 1023;
    let end = i + 1;
    // Consecutive handles let the walk rebuild each one from the first, generation included.
    const limit = Math.min(length, i + PAGE_SIZE - row);
    for (let next = entity + 1; end < limit && entities[end] === next; next++) end++;
    runs.push(eid >>> 10, row, end);
    // A scattered prefix rejects the list before the rest is scanned.
    if (runs.length > 3 * (8 + (end >>> 5))) return null;
    i = end;
  }
  return runs;
}

/** Every row of the given tables. Each chunk is one run. */
export function collectTableRuns(tables: Table[]): number[] {
  const runs: number[] = [];
  let end = 0;
  for (let t = 0; t < tables.length; t++) {
    const { chunks, length } = tables[t];
    for (let block = 0; block * PAGE_SIZE < length; block++) {
      end += chunks[block].entities.length;
      runs.push(chunks[block].id, 0, end);
    }
  }
  return runs;
}

/**
 * Source for the loop over runs of entity ids. The bind runs once per run against the local pg
 * and the body once per row against the local off. Each handle is rebuilt from the first one of
 * its run.
 */
export function compileEntityRunLoop(bind: string, needsId: boolean, body: string) {
  return compileRunLoop(
    'var base = entities[first] - start;',
    bind,
    '(base + row) | 0',
    needsId,
    'var off = row;',
    body
  );
}

/** The loop every run walk shares. Storage fills in how a run binds and how a row is found. */
export function compileRunLoop(
  enter: string,
  bind: string,
  entity: string,
  needsId: boolean,
  seek: string,
  body: string
) {
  return `var first = 0;
    for (var r = 0; r < runs.length; r += 3) {
      var pg = runs[r], start = runs[r + 1], end = runs[r + 2];
      var delta = first - start, limit = end - delta;
      ${enter}
      ${bind}
      for (var row = start; row < limit; row = (row + 1) | 0) {
        var i = (row + delta) | 0, entity = ${entity};
        ${needsId ? `var eid = entity & ${ENTITY_ID_MASK};` : ''}
        ${seek}
        ${body}
      }
      first = end;
    }`;
}
