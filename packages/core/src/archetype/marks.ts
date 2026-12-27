import { compileFunction } from '../compile-function';
import { getEntityId } from '../entity/handle';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { compileRowBlocks } from './row-blocks';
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
 *
 * An archetype's count of marks changes with a row, which advances the graph's revision, or on
 * a row that stays, which advances the trait's count of changes. A reader keeps what it worked
 * out of the counts under the two.
 */

/**
 * Sets the mark of a row in one of an archetype's columns. The head of its word is only written
 * when the word had no mark before, so marking among other marks touches one word.
 */
function setMark(archetype: Archetype, slot: number, row: number) {
  const column = archetype.marks[slot];
  const w = row >>> 5;
  const word = column[w];
  column[w] = word | (1 << row);
  if (word === 0) archetype.markHeads[slot][w >>> 5] |= 1 << w;
}

/** Clears the mark of a row, and the head of its word when that was the word's last mark. */
function clearMark(archetype: Archetype, slot: number, row: number) {
  const column = archetype.marks[slot];
  const w = row >>> 5;
  const word = column[w] & ~(1 << row);
  column[w] = word;
  if (word === 0) archetype.markHeads[slot][w >>> 5] &= ~(1 << w);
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
    const column = new Int32Array((capacity + 31) >>> 5);
    node.marks.push(column);
    node.markHeads.push(new Int32Array((column.length + 31) >>> 5));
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
  instance.marks = { slot, changes: 0, rows: graph.rows, byId: graph.byId };
  return slot;
}

const noRow = { marks: new Int32Array(0) };
const everyRow = { marks: new Int32Array(0) };

/** The marks of an archetype whose rows all hold a trait, or of one in which none does. */
function uniformMarks(kept: { marks: Int32Array }, word: number, { capacity }: Archetype) {
  if (kept.marks.length << 5 < capacity) {
    kept.marks = new Int32Array(Math.max(32, kept.marks.length << 1, (capacity + 31) >>> 5));
    kept.marks.fill(word);
  }
  return kept.marks;
}

/**
 * Reads which rows of an archetype hold each trait, for a walk that asks its own entity. A trait
 * stored by entity id is marked from here on. A table trait is held by every row or by none, and
 * a trait the world has not met by none. The marks are good until the walk ends.
 */
export function readRowMarks(ctx: WorldContext, traits: Trait[], id: number, out: Int32Array[]) {
  const archetype = ctx.archetypes.byId[id];
  for (let i = 0; i < traits.length; i++) {
    const instance = getTraitInstance(ctx.traitInstances, traits[i]);
    if (instance !== undefined && !instance.splits) {
      out[i] = archetype.marks[ensureMarks(ctx.archetypes, instance)];
    } else {
      const held = instance !== undefined && instance.inArchetype[id] === true;
      out[i] = uniformMarks(held ? everyRow : noRow, held ? -1 : 0, archetype);
    }
  }
  return out;
}

/** Gives a new archetype a column for every marked trait. It has no rows, so they are empty. */
export function addMarkColumns(graph: ArchetypeGraph, archetype: Archetype) {
  for (let i = 0; i < graph.marked.length; i++) {
    archetype.marks.push(new Int32Array(0));
    archetype.markHeads.push(new Int32Array(0));
    archetype.markCounts.push(0);
  }
}

/** Makes every column of marks, and its heads, as long as the archetype's rows have room for. */
export function growMarks(archetype: Archetype) {
  const { marks, markHeads, capacity } = archetype;
  for (let i = 0; i < marks.length; i++) {
    const column = new Int32Array((capacity + 31) >>> 5);
    column.set(marks[i]);
    marks[i] = column;
    const heads = new Int32Array((column.length + 31) >>> 5);
    heads.set(markHeads[i]);
    markHeads[i] = heads;
  }
}

/** Marks the row of an entity that gained the trait. */
export function markRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid << 22) >>> 21;
  const archetype = marks.byId[ids[slot]];
  const markSlot = marks.slot;
  const row = ids[slot + 1];
  const column = archetype.marks[markSlot];
  const w = row >>> 5;
  const word = column[w];
  column[w] = word | (1 << row);
  if (word === 0) archetype.markHeads[markSlot][w >>> 5] |= 1 << w;
  archetype.markCounts[markSlot]++;
  archetype.markCount++;
  marks.changes++;
}

/** Clears the mark on the row of an entity that lost the trait. */
export function unmarkRow(marks: RowMarks, eid: number) {
  const ids = marks.rows[eid >>> 10];
  const slot = (eid << 22) >>> 21;
  const archetype = marks.byId[ids[slot]];
  const markSlot = marks.slot;
  const row = ids[slot + 1];
  const column = archetype.marks[markSlot];
  const w = row >>> 5;
  const word = column[w] & ~(1 << row);
  column[w] = word;
  if (word === 0) archetype.markHeads[markSlot][w >>> 5] &= ~(1 << w);
  archetype.markCounts[markSlot]--;
  archetype.markCount--;
  marks.changes++;
}

/**
 * A row that moves to another archetype takes its marks along. The caller has seen that the
 * archetype it leaves has marks set. An archetype with none has nothing to carry, which is every
 * archetype whose entities hold no marked trait.
 */
export function carryMarks(from: Archetype, old: number, to: Archetype, row: number) {
  const left = from.marks;
  const marks = to.marks;
  const held = 1 << old;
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
    const held = (column[last >>> 5] & (1 << last)) !== 0;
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

/** Clears every mark of an archetype whose rows all go at once. */
export function clearMarks(archetype: Archetype) {
  const { marks, markHeads, markCounts } = archetype;
  for (let i = 0; i < marks.length; i++) {
    marks[i].fill(0);
    markHeads[i].fill(0);
    markCounts[i] = 0;
  }
  archetype.markCount = 0;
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
  const full: string[] = [];
  let bind = 'var mka = ctx.archetypes.byId[pg], mk = mka.marks, mh = mka.markHeads;';
  test.required.forEach((slot, k) => {
    bind += ` var mr${k} = mk[${slot}], hr${k} = mh[${slot}];`;
    terms.push(`mr${k}[w]`);
    heads.push(`hr${k}[h]`);
    full.push(`mc[${slot}] === mka.entities.length`);
  });
  test.forbidden.forEach((slot, k) => {
    bind += ` var mf${k} = mk[${slot}];`;
    terms.push(`~mf${k}[w]`);
    full.push(`mc[${slot}] === 0`);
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
    full.push(tables.length !== 0 ? 'mo !== 0' : 'false');
  }
  // The archetype counts the marks of each trait, which says when every row passes.
  bind += ` var mc = mka.markCounts, mfull = ${full.join(' && ')};`;
  const word = terms.length === 1 ? terms[0] : terms.join(' & ');
  const head = heads.length === 1 ? heads[0] : heads.join(' & ');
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
  // An archetype whose rows all pass is walked as a count and reads no bits, which is what a
  // trait that every entity of the archetype holds gives.
  const rows = (body: string) => `if (mfull) {
        ${compileRowBlocks('row', 'start', 'limit', body)}
      } else {
        ${words(`while (word !== 0) {
            var row = ((w << 5) + 31 - Math.clz32(word & -word)) | 0;
            word &= word - 1;
            ${body}
          }`)}
      }`;
  return { bind, words, rows };
}

/**
 * Compiles what reads the marked rows of a list of archetypes without walking them with a
 * callback: how many there are, their entities and the first of them. Each uses the loops the
 * walk uses, so the walk and these readers agree by construction.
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
  return compileFunction(`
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
      forEach: function forEach(ctx, nodes, callback) {
        var n = 0, leaving = ctx.archetypes.leaving;
        ${scan(marked.rows('var entity = entities[row]; if (entity !== leaving) callback(entity, n++);'))}
      },
      first: function first(ctx, nodes) {
        var leaving = ctx.archetypes.leaving;
        ${scan(marked.rows('var entity = entities[row]; if (entity !== leaving) return entity;'))}
        return undefined;
      },
    };`)() as MarkReaders;
}
