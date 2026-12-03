import { getEntityId } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import type { Archetype, ArchetypeGraph, MarkedRows, MarkReaders, MarkTest, RowMarks } from './types';

/**
 * A trait stored by entity id leaves an entity's row where it is, so a row does not say whether
 * its entity holds one. For each such trait that a query tests, every archetype keeps a column
 * of marks: one bit per row, set while the row's entity holds the trait. A walk of rows then
 * visits the marked rows alone, and several traits are tested 32 rows at a time by combining
 * their words.
 *
 * A column has a second level, its heads: one bit per word, set while the word has a mark. A
 * walk reads the heads first, so where nothing is marked it passes over 1024 rows at a time, and
 * a trait few entities hold costs little to walk by however many rows there are.
 *
 * The entity's mask stays the record of what it holds. The marks are an index over it in row
 * order, which follows every change of the trait and every row that moves. A bit past the last
 * row is always zero.
 */

/**
 * Sets the mark of a row in one of an archetype's columns. The head of its word is only written
 * when the word had no mark before, so marking among other marks touches one word.
 */
function setMark(archetype: Archetype, slot: number, row: number) {
  const column = archetype.marks[slot];
  const w = row >>> 5;
  const word = column[w];
  column[w] = word | (1 << (row & 31));
  if (word === 0) archetype.markHeads[slot][w >>> 5] |= 1 << (w & 31);
}

/** Clears the mark of a row, and the head of its word when that was the word's last mark. */
function clearMark(archetype: Archetype, slot: number, row: number) {
  const column = archetype.marks[slot];
  const w = row >>> 5;
  const word = column[w] & ~(1 << (row & 31));
  column[w] = word;
  if (word === 0) archetype.markHeads[slot][w >>> 5] &= ~(1 << (w & 31));
}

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
    const { entities, capacity } = node;
    const column = new Uint32Array((capacity + 31) >>> 5);
    node.marks.push(column);
    node.markHeads.push(new Uint32Array((column.length + 31) >>> 5));
    let count = 0;
    for (let row = 0; row < entities.length; row++) {
      const eid = getEntityId(entities[row]);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) !== 0) {
        setMark(node, slot, row);
        count++;
      }
    }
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
    archetype.markHeads.push(new Uint32Array(0));
    archetype.markCounts.push(0);
  }
}

/** Makes every column of marks, and its heads, as long as the archetype's rows have room for. */
export function growMarks(archetype: Archetype) {
  const { marks, markHeads, capacity } = archetype;
  for (let i = 0; i < marks.length; i++) {
    const column = new Uint32Array((capacity + 31) >>> 5);
    column.set(marks[i]);
    marks[i] = column;
    const heads = new Uint32Array((column.length + 31) >>> 5);
    heads.set(markHeads[i]);
    markHeads[i] = heads;
  }
}

/** Marks the row of an entity that gained the trait. */
export function markRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const archetype = marks.byId[ids[slot]];
  setMark(archetype, marks.slot, ids[slot + 1]);
  archetype.markCounts[marks.slot]++;
  archetype.markCount++;
}

/** Clears the mark on the row of an entity that lost the trait. */
export function unmarkRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const archetype = marks.byId[ids[slot]];
  clearMark(archetype, marks.slot, ids[slot + 1]);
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
    setMark(to, i, row);
    to.markCounts[i]++;
    to.markCount++;
  }
}

/**
 * The last row of an archetype fills a vacated one, and its marks go with it. The marks of the
 * vacated row are gone. The caller has seen that the archetype has marks set. Most rows hold no
 * marked trait, so a column is only written when a bit has to change.
 */
export function swapMarks(archetype: Archetype, row: number, last: number) {
  const { marks, markCounts } = archetype;
  for (let i = 0; i < marks.length; i++) {
    const column = marks[i];
    const held = (column[last >>> 5] & (1 << (last & 31))) !== 0;
    if (held) clearMark(archetype, i, last);
    if (row === last) {
      if (held) {
        markCounts[i]--;
        archetype.markCount--;
      }
      continue;
    }
    const vacated = (column[row >>> 5] & (1 << (row & 31))) !== 0;
    if (vacated) {
      markCounts[i]--;
      archetype.markCount--;
    }
    if (held && !vacated) setMark(archetype, i, row);
    else if (vacated && !held) clearMark(archetype, i, row);
  }
}

/**
 * Source for visiting the marked rows of an archetype that pass a test: marked for every
 * required trait, for no forbidden one and for one of the alternatives. An archetype that holds
 * a table trait among the alternatives passes every row for them.
 *
 * The bind runs once per archetype, whose id is in the local pg. The loops then go through the
 * rows from the local start up to the local limit. They read the heads first and skip a stretch
 * of 32 words in which a required trait, or every alternative, has no mark. A test that only
 * forbids has no such stretch to skip, so it goes word by word. A word is cut to the rows asked
 * for, since a walk rarely starts or ends on one and a test that requires nothing passes rows
 * the archetype does not have.
 */
export function compileMarkedRows(test: MarkTest): MarkedRows {
  const terms: string[] = [];
  const heads: string[] = [];
  let bind = 'var mka = ctx.archetypes.byId[pg], mk = mka.marks, mh = mka.markHeads;';
  test.required.forEach((slot, k) => {
    bind += ` var mr${k} = mk[${slot}], hr${k} = mh[${slot}];`;
    terms.push(`mr${k}[w]`);
    heads.push(`hr${k}[h]`);
  });
  test.forbidden.forEach((slot, k) => {
    bind += ` var mf${k} = mk[${slot}];`;
    terms.push(`~mf${k}[w]`);
  });
  if (test.either.length !== 0) {
    const any: string[] = [];
    const anyHead: string[] = [];
    test.either.forEach((slot, k) => {
      bind += ` var me${k} = mk[${slot}], he${k} = mh[${slot}];`;
      any.push(`me${k}[w]`);
      anyHead.push(`he${k}[h]`);
    });
    const tables = test.eitherTables;
    if (tables.length !== 0) {
      const held: string[] = [];
      for (let i = 0; i < tables.length; i += 2) held.push(`(mw[${tables[i]}] & ${tables[i + 1]})`);
      bind += ` var mw = mka.words, mo = (${held.join(' | ')}) !== 0 ? -1 : 0;`;
      any.unshift('mo');
      anyHead.unshift('mo');
    }
    terms.push(`(${any.join(' | ')})`);
    heads.push(`(${anyHead.join(' | ')})`);
  }
  // A single column is read as an unsigned number, which the loops want as an integer.
  const word = terms.length === 1 ? `${terms[0]} | 0` : terms.join(' & ');
  const head = heads.length === 1 ? `${heads[0]} | 0` : heads.join(' & ');
  const each = `var word = ${word};
          if (w === w0) word &= -1 << (start & 31);
          if (w === w1) word &= -1 >>> (31 - ((limit - 1) & 31));`;
  const words = (body: string) =>
    heads.length === 0
      ? `var w0 = start >>> 5, w1 = (limit - 1) >>> 5;
      for (var w = w0; w <= w1; w = (w + 1) | 0) {
        ${each}
        ${body}
      }`
      : `var w0 = start >>> 5, w1 = (limit - 1) >>> 5, h0 = w0 >>> 5, h1 = w1 >>> 5;
      for (var h = h0; h <= h1; h = (h + 1) | 0) {
        var head = ${head};
        if (h === h0) head &= -1 << (w0 & 31);
        if (h === h1) head &= -1 >>> (31 - (w1 & 31));
        while (head !== 0) {
          var w = ((h << 5) + 31 - Math.clz32(head & -head)) | 0;
          head &= head - 1;
          ${each}
          ${body}
        }
      }`;
  const rows = (body: string) =>
    words(`while (word !== 0) {
            var row = ((w << 5) + 31 - Math.clz32(word & -word)) | 0;
            word &= word - 1;
            ${body}
          }`);
  return { bind, words, rows };
}

/**
 * Compiles what reads the marked rows of a list of archetypes without walking them with a
 * callback: how many there are, their entities, the first of them and the runs they form. A run
 * is an archetype's id with a first row and the row after its last, and the set bits of a word
 * are read a stretch at a time. Each uses the loops the walk uses, so the walk and these readers
 * agree by construction.
 */
export function compileMarkReaders(test: MarkTest): MarkReaders {
  const marked = compileMarkedRows(test);
  const scan = (inner: string) => `
    for (var a = 0; a < nodes.length; a++) {
      var node = nodes[a], entities = node.entities, limit = entities.length;
      if (limit === 0) continue;
      var pg = node.id, start = 0;
      ${marked.bind}
      ${inner}
    }`;
  // A test of one required trait is counted by the archetype already. Any other is counted from
  // the bits, which are added up in pairs, then fours, then bytes.
  const single = test.required.length === 1 && test.forbidden.length + test.either.length === 0;
  const counted = single
    ? `for (var a = 0; a < nodes.length; a++) total = (total + nodes[a].markCounts[${test.required[0]}]) | 0;`
    : scan(
        marked.words(`word -= (word >>> 1) & 0x55555555;
        word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
        total = (total + (Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24)) | 0;`)
      );
  // A dying entity whose row still waits is left out. That is rare, so the usual copy does not
  // test for it.
  const append = (tested: boolean) =>
    scan(
      marked.rows(`var entity = entities[row];
            ${tested ? 'if (entity !== leaving) { out[n] = entity; n = (n + 1) | 0; }' : 'out[n] = entity; n = (n + 1) | 0;'}`)
    );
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
          ${append(false)}
          return n;
        }
        ${append(true)}
        return n;
      },
      runs: function runs(ctx, nodes, out) {
        var n = 0;
        ${scan(
          `var base = n;
      ${marked.words(`while (word !== 0) {
            var s = 31 - Math.clz32(word & -word);
            var t = ~(word >>> s);
            var len = t === 0 ? 32 : 31 - Math.clz32(t & -t);
            var from = ((w << 5) + s) | 0;
            if (n !== base && out[n - 1] === from) out[n - 1] = from + len;
            else { out[n] = pg; out[n + 1] = from; out[n + 2] = from + len; n = (n + 3) | 0; }
            word = s + len >= 32 ? 0 : word & ~(((1 << len) - 1) << s);
          }`)}`
        )}
        return n;
      },
      first: function first(ctx, nodes) {
        var leaving = ctx.archetypes.leaving;
        ${scan(marked.rows('var entity = entities[row]; if (entity !== leaving) return entity;'))}
        return undefined;
      },
    };`)() as MarkReaders;
}
