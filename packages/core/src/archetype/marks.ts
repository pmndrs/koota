import { getEntityId } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import type { Archetype, ArchetypeGraph, MarkReaders, MarkTest, RowMarks } from './types';

/**
 * A trait stored by entity id leaves an entity's row where it is, so a row does not say whether
 * its entity holds one. For each such trait that a query tests, every archetype keeps a column
 * of marks: one bit per row, set while the row's entity holds the trait. A walk of rows then
 * visits the marked rows alone, and several traits are tested 32 rows at a time by combining
 * their words.
 *
 * The entity's mask stays the record of what it holds. The marks are an index over it in row
 * order, which follows every change of the trait and every row that moves. A bit past the last
 * row is always zero.
 */

/**
 * Starts marking the rows of a trait stored by entity id and returns the trait's place among an
 * archetype's columns of marks. Every archetype gets a column, filled from what its entities
 * hold now.
 */
export function ensureMarks(graph: ArchetypeGraph, instance: TraitInstance): number {
  if (instance.marks !== null) return instance.marks.slot;
  const slot = graph.marked.push(instance) - 1;
  const { masks, bitflag } = instance;
  const nodes = graph.nodes;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const { entities, capacity, marks } = node;
    const column = new Uint32Array((capacity + 31) >>> 5);
    let count = 0;
    for (let row = 0; row < entities.length; row++) {
      const eid = getEntityId(entities[row]);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) !== 0) {
        column[row >>> 5] |= 1 << (row & 31);
        count++;
      }
    }
    marks.push(column);
    node.markCounts.push(count);
    node.markCount += count;
  }
  instance.marks = { slot, rows: graph.rows, byId: graph.byId };
  return slot;
}

/** Gives a new archetype a column for every marked trait. It has no rows, so they are empty. */
export function addMarkColumns(graph: ArchetypeGraph, archetype: Archetype) {
  for (let i = 0; i < graph.marked.length; i++) {
    archetype.marks.push(new Uint32Array(0));
    archetype.markCounts.push(0);
  }
}

/** Makes every column of marks as long as the archetype's rows have room for. */
export function growMarks(archetype: Archetype) {
  const { marks, capacity } = archetype;
  for (let i = 0; i < marks.length; i++) {
    const grown = new Uint32Array((capacity + 31) >>> 5);
    grown.set(marks[i]);
    marks[i] = grown;
  }
}

/** Marks the row of an entity that gained the trait. */
export function markRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const row = ids[slot + 1];
  const archetype = marks.byId[ids[slot]];
  archetype.marks[marks.slot][row >>> 5] |= 1 << (row & 31);
  archetype.markCounts[marks.slot]++;
  archetype.markCount++;
}

/** Clears the mark on the row of an entity that lost the trait. */
export function unmarkRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const row = ids[slot + 1];
  const archetype = marks.byId[ids[slot]];
  archetype.marks[marks.slot][row >>> 5] &= ~(1 << (row & 31));
  archetype.markCounts[marks.slot]--;
  archetype.markCount--;
}

/**
 * A row that moves to another archetype takes its marks along. The caller has seen that the
 * archetype it leaves has marks set. An archetype with none has nothing to carry, which is every
 * archetype whose entities hold no marked trait.
 */
export function carryMarks(from: Archetype, old: number, to: Archetype, row: number) {
  const left = from.marks;
  const marks = to.marks;
  const held = 1 << (old & 31);
  for (let i = 0; i < marks.length; i++) {
    if ((left[i][old >>> 5] & held) === 0) continue;
    marks[i][row >>> 5] |= 1 << (row & 31);
    to.markCounts[i]++;
    to.markCount++;
  }
}

/**
 * The last row of an archetype fills a vacated one, and its marks go with it. The marks of the
 * vacated row are gone. The caller has seen that the archetype has marks set.
 */
export function swapMarks(archetype: Archetype, row: number, last: number) {
  const marks = archetype.marks;
  const from = 1 << (last & 31);
  const to = 1 << (row & 31);
  for (let i = 0; i < marks.length; i++) {
    const column = marks[i];
    const held = (column[last >>> 5] & from) !== 0;
    if (held) column[last >>> 5] &= ~from;
    if (row === last) {
      if (held) {
        archetype.markCounts[i]--;
        archetype.markCount--;
      }
      continue;
    }
    const vacated = (column[row >>> 5] & to) !== 0;
    if (vacated) {
      archetype.markCounts[i]--;
      archetype.markCount--;
    }
    if (held !== vacated) column[row >>> 5] ^= to;
  }
}

/**
 * Source for a walk that visits the marked rows of an archetype. The bind runs once per
 * archetype, whose id is in the local pg. The word is an expression for the rows of the 32 the
 * local w counts that pass the test: marked for every required trait, for no forbidden one and
 * for one of the alternatives. An archetype that holds a table trait among the alternatives
 * passes every row for them, which the bind works out.
 */
export function compileMarkedRows(test: MarkTest): { bind: string; word: string } {
  const terms: string[] = [];
  let bind = 'var mk = ctx.archetypes.byId[pg].marks;';
  test.required.forEach((slot, k) => {
    bind += ` var mr${k} = mk[${slot}];`;
    terms.push(`mr${k}[w]`);
  });
  test.forbidden.forEach((slot, k) => {
    bind += ` var mf${k} = mk[${slot}];`;
    terms.push(`~mf${k}[w]`);
  });
  if (test.either.length !== 0) {
    const any = test.either.map((slot, k) => {
      bind += ` var me${k} = mk[${slot}];`;
      return `me${k}[w]`;
    });
    const tables = test.eitherTables;
    if (tables.length !== 0) {
      const held: string[] = [];
      for (let i = 0; i < tables.length; i += 2) held.push(`(mw[${tables[i]}] & ${tables[i + 1]})`);
      bind += ` var mw = ctx.archetypes.byId[pg].words; var mo = (${held.join(' | ')}) !== 0 ? -1 : 0;`;
      any.unshift('mo');
    }
    terms.push(`(${any.join(' | ')})`);
  }
  // A single column is read as an unsigned number, which the loop wants as an integer.
  return { bind, word: terms.length === 1 ? `${terms[0]} | 0` : terms.join(' & ') };
}

/**
 * Compiles what reads the marked rows of a list of archetypes without walking them with a
 * callback: how many there are, their entities and the first of them. Each is the same loop over
 * the words of the test, so the walk and these readers agree by construction. A test that
 * requires nothing passes rows the archetype does not have, so the last word is cut to the rows
 * there are. A dying entity whose row still waits is left out of the entities.
 */
export function compileMarkReaders(test: MarkTest): MarkReaders {
  const { bind, word } = compileMarkedRows(test);
  const words = (body: string) => `
    for (var a = 0; a < nodes.length; a++) {
      var node = nodes[a], entities = node.entities, rows = entities.length;
      if (rows === 0) continue;
      var pg = node.id;
      ${bind}
      var last = (rows - 1) >>> 5;
      for (var w = 0; w <= last; w = (w + 1) | 0) {
        var word = ${word};
        if (w === last) word &= -1 >>> (31 - ((rows - 1) & 31));
        ${body}
      }
    }`;
  // A dying entity whose row still waits is left out. That is rare, so the usual loop does not
  // test for it.
  const each = (body: string, tested: boolean) =>
    words(`while (word !== 0) {
          var entity = entities[(w << 5) + 31 - Math.clz32(word & -word)];
          word &= word - 1;
          ${tested ? `if (entity !== leaving) { ${body} }` : body}
        }`);
  // A test of one required trait is counted by the archetype already. Any other is counted from
  // the bits, which are added up in pairs, then fours, then bytes.
  const single = test.required.length === 1 && test.forbidden.length + test.either.length === 0;
  const counted = single
    ? `for (var a = 0; a < nodes.length; a++) total = (total + nodes[a].markCounts[${test.required[0]}]) | 0;`
    : words(`word -= (word >>> 1) & 0x55555555;
        word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
        total = (total + (Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24)) | 0;`);
  return new Function(`'use strict';
    return {
      count: function count(ctx, nodes) {
        var total = 0;
        ${counted}
        return total;
      },
      append: function append(ctx, nodes, out) {
        var n = 0, leaving = ctx.archetypes.leaving;
        if (leaving === undefined) {
          ${each('out[n] = entity; n = (n + 1) | 0;', false)}
          return n;
        }
        ${each('out[n] = entity; n = (n + 1) | 0;', true)}
        return n;
      },
      first: function first(ctx, nodes) {
        var leaving = ctx.archetypes.leaving;
        ${each('return entity;', true)}
        return undefined;
      },
    };`)() as MarkReaders;
}
