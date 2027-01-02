// @ts-nocheck
import { assertsEnabled } from '../build-flags';
import { $internal } from '../internal';
import { bindCursor, createCursor, seekCursor } from './cursor';
import { ID, isAlive, space } from './space';
import { BITS, TARGET, WHOLE, growPage } from './trait';
import { addNow, destroyNow, removeNow } from './commands';
import {
  CHANGE,
  GAIN,
  LOSE,
  has,
  holds,
  join,
  keepAs,
  leave,
  run,
  subscribe,
  wrote,
  wroteAll,
} from './world';
import { Branch, Read, Self, next, pass, sift, stepTo } from './query';

const NO_TARGETS = Object.freeze([]);
const NO_GATES = { gates: NO_TARGETS };
const name = JSON.stringify;

/**
 * The values a list of terms hands a callback. Each is an expression on the row at hand, with
 * the source that binds it to a table and the source that moves it to a row.
 */
function project(params) {
  const values = [];
  const add = (value) => values.push(value) - 1;
  const visit = (param, read, optional) => {
    if (typeof param === 'function') {
      const def = param[$internal];
      if (def.type !== 'tag') add({ kind: 'trait', def, read });
    } else if (param.relation !== undefined) {
      const { def } = param.relation[$internal];
      // A pair reads as its target where the query leaves that open, and as its key never.
      if (param.exact === undefined && def.kind === 'relation' && !optional)
        add({ kind: 'target', def, pair: param });
    } else if (param.type === 'read') param.inputs.forEach((input) => visit(input, true));
    else if (param.type === 'global') {
      for (const trait of param.inputs)
        if (trait[$internal].type !== 'tag') add({ kind: 'global', def: trait[$internal], read });
    } else if (param.type === 'or' || param.type === 'added' || param.type === 'changed')
      param.inputs.forEach((input) => visit(input, read, true));
    else if (['self', 'index', 'row', 'archetype'].includes(param.type)) add({ kind: param.type });
  };
  params.forEach((param) => visit(param, false));
  return values;
}

/**
 * Writes out a walk. There is one body and two ways to reach a row: table by table, or by looking
 * up each entity of a list. An observed walk notes the rows its callback wrote.
 */
function compileWalk(view, listed, observed) {
  const { values, query } = view;
  const bound = [];
  const param = (value) => `b[${bound.push(value) - 1}]`;
  const init = [];
  const bind = [];
  const seek = [];
  const before = [];
  const after = [];
  const start = [];
  const ended = [];
  const args = values.map(({ kind, def, read, pair }, j) => {
    // A note is an entity and the place of the value it wrote, two integers in a list of them.
    const note = (entity) => `{ notes[noted++] = ${entity}; notes[noted++] = ${j}; }`;
    const self = listed ? 'entity' : 'members[row]';
    const watched = (observed & (1 << j)) !== 0;
    if (kind === 'self') return self;
    if (kind === 'index') return 'index';
    if (kind === 'row') return 'row';
    if (kind === 'archetype') return 'archetype';
    if (kind === 'global') {
      // The world's values are in its own row, which stays put during a walk.
      const page = `${param(def.pages)}[at[own]]`;
      if (read) {
        start.push(`const g${j} = Object.freeze(${param(def)}.read(${page}, at[own + 1]));`);
        return `g${j}`;
      }
      if (def.type === 'aos') {
        start.push(`const g${j} = ${page}.columns[${name(WHOLE)}][at[own + 1]];`);
        if (watched)
          (start.push(`const k${j} = snapshot(g${j});`),
            ended.push(`if (differs(g${j}, k${j})) ${note('world.entity')}`));
        return `g${j}`;
      }
      init.push(`const c${j} = ${param(createCursor(def, watched ? 'write' : 'plain'))};`);
      start.push(`${bindCursor(def, `c${j}`, page)} ${seekCursor(def, `c${j}`, 'at[own + 1]')}`);
      if (watched) ended.push(`if (c${j}.$d === true) { c${j}.$d = false; ${note('world.entity')} }`);
      return `c${j}`;
    }
    init.push(`const pages${j} = ${param(def.pages)};`);
    // A term the query does not require can be missing from a row, which then reads a spare one.
    const sure = query !== null && !query.tracks && requires(query.params, def);
    if (kind === 'target') {
      bind.push(`const t${j} = pages${j}[archetype.id];`);
      const none = def.exclusive ? '-1' : `${param(NO_TARGETS)}`;
      const held = `t${j}[${name(TARGET)}][row]`;
      const value = sure ? held : `(holds(t${j}, row) ? ${held} : ${none})`;
      if (def.exclusive || pair.terms === undefined) return value;
      return `${param((targets) => targets.filter((target) => view.world.queries.find(pair.terms).has(target)))}(${value})`;
    }
    if (def.type === 'aos') {
      bind.push(`const p${j} = pages${j}[archetype.id];`);
      seek.push(
        `const v${j} = ${sure ? '' : `!holds(p${j}, row) ? undefined : `}p${j}.columns[${name(WHOLE)}][row];`
      );
      if (watched) {
        before.push(`const k${j} = snapshot(v${j});`);
        after.push(`if (differs(v${j}, k${j})) ${note(self)}`);
      }
      return `v${j}`;
    }
    init.push(
      `const c${j} = ${param(createCursor(def, read ? 'read' : watched ? 'write' : 'plain'))};`
    );
    const columnsOf = (page) => bindCursor(def, `c${j}`, page);
    const rowOf = (row) => seekCursor(def, `c${j}`, row);
    if (sure) {
      bind.push(`const p${j} = pages${j}[archetype.id]; ${columnsOf(`p${j}`)}`);
      seek.push(rowOf('row'));
    } else {
      // A row without the trait has a spare one in its place, which only changes within a table
      // where some rows hold the trait.
      init.push(`const spare${j} = ${param(sparePage(def))};`);
      bind.push(
        `const p${j} = pages${j}[archetype.id], some${j} = p${j} !== undefined && p${j}[${name(BITS)}] !== null; let q${j} = p${j} ?? spare${j}; ${columnsOf(`q${j}`)}`
      );
      seek.push(
        `if (some${j}) { const q = holds(p${j}, row) ? p${j} : spare${j}; if (q !== q${j}) { q${j} = q; ${columnsOf('q')} } } ${rowOf(`(q${j} === spare${j} ? 0 : row)`)}`
      );
    }
    if (watched)
      after.push(
        `if (c${j}.$d === true) { c${j}.$d = false; ${sure ? '' : `if (q${j} !== spare${j}) `}${note(self)} }`
      );
    return `c${j}`;
  });
  const counts = values.some((value) => value.kind === 'index');
  const body = query?.ofWorld
    ? ''
    : `${seek.join(' ')} ${before.join(' ')}
    callback(${args.join(', ')});
    ${counts ? 'index++;' : ''} ${after.join(' ')}`;
  const step = (row) => `${row} = (${row} + 1) | 0`;
  // The list of notes is given room ahead of a run of rows, so a loop over rows calls nothing of
  // its own and V8 keeps the list where the loop finds it at once.
  let most = 0;
  for (let bits = observed; bits !== 0; bits &= bits - 1) most += 2;
  const room = (rows) =>
    most === 0
      ? ''
      : `if (notes.length - noted < ${most * rows}) notes = more(notes, noted + ${most * rows});`;
  // Rows are walked in blocks, and the first row of a block runs before its loop. V8 takes the
  // checks and loads of a row out of a loop only when it can run one turn ahead of it, which a
  // callback with a way out of its own prevents. After a row written out ahead they are known.
  const tables = `
    for (let n = 0; n < source.length; ${step('n')}) {
      const { archetype, filter } = source[n];
      const members = archetype.entities, length = members.length;
      if (length === 0 || filter === false) continue;
      const mask = filter === true ? undefined : sift(source[n], length);
      if (mask === undefined && filter !== true) continue;
      ${bind.join(' ')}
      if (filter === true) {
        for (let at = 0, end = 0; at < length; at = end) {
          end = length - at > 1024 ? at + 1024 : length;
          ${room(1024)}
          let row = at;
          { ${body} }
          for (row = (at + 1) | 0; row < end; ${step('row')}) { ${body} }
        }
      } else for (let w = 0; w << 5 < length; ${step('w')}) {
        ${room(32)}
        for (let m = mask[w]; m !== 0; m &= m - 1) {
          const row = (w << 5) + 31 - Math.clz32(m & -m);
          ${body}
        }
      }
    }`;
  // The binds are in their own scope, so a list runs each stretch of one archetype as a block.
  const list = `
    ${start.length === 0 ? 'const { at } = space;' : ''}
    for (let i = 0; i < source.length; ) {
      let entity = source[i], s = (entity & ${ID}) << 1;
      const id = at[s], entry = entries === null ? undefined : entries[id];
      const archetype = space.archetypes[id], filter = entries === null ? true : entry === undefined ? false : entry.filter;
      if (archetype === null || filter === false) { i++; continue; }
      ${bind.join(' ')}
      do {
        const row = at[s + 1];
        if (filter === true || pass(filter, row >>> 5, 1 << row) !== 0) { ${room(1)} ${body} }
        if (++i === source.length) break;
        entity = source[i]; s = (entity & ${ID}) << 1;
      } while (at[s] === id);
    }`;
  return new Function(
    'b',
    'space',
    'holds',
    'pass',
    'sift',
    'snapshot',
    'differs',
    'end',
    'more',
    `'use strict'; // ${serial++}
    ${init.join('\n')}
    // The list of notes is kept for the next run. A run within the telling of another makes its own.
    ${observed === 0 ? '' : 'let kept = null;'}
    return function walk(world, source, callback, entries, walker) {
      ${observed === 0 ? '' : 'let notes = kept ?? new Int32Array(64), noted = 0; kept = null;'}
      world.depth++;
      try {
        ${start.length === 0 ? '' : `const { at } = space, own = (world.entity & ${ID}) << 1; ${start.join('\n')}`}
        ${counts ? 'let index = 0;' : ''}
        ${query?.ofWorld ? `callback(${args.join(', ')});` : listed ? list : tables}
        ${ended.length === 0 ? '' : room(1)} ${ended.join(' ')}
      } finally {
        walker.open--;
        ${observed === 0 ? 'end(world, undefined, 0);' : `end(world, notes, noted, ${param(values.map((value) => value.def))}); kept = notes;`}
      }
    };`
  )(bound, space, holds, pass, sift, snapshot, differs, endWalk, (notes, length) => {
    const grown = new Int32Array(Math.max(length, notes.length * 2));
    grown.set(notes);
    return grown;
  });
}

/** Tells of what a walk wrote and ends its scope. */
function endWalk(world, notes, noted, defs) {
  try {
    if (noted !== 0) wroteAll(world, notes, noted, defs);
  } finally {
    leave(world);
  }
}
let serial = 0;

const requires = (params, def) =>
  params.some(
    (param) =>
      param === def.trait ||
      param.held === def ||
      param.relation?.[$internal].def === def ||
      (['read', 'added', 'changed'].includes(param.type) && requires(param.inputs, def))
  );

/** Writes out a lookup of one entity. Its cursors move to the entity found last. */
function compileFinder(walker) {
  const { values, world } = walker;
  const bound = [];
  const param = (value) => `b[${bound.push(value) - 1}]`;
  const init = [];
  const seek = [];
  const found = values
    .filter(({ kind }) => kind !== 'self' && kind !== 'index')
    .map(({ kind, def, read }, j) => {
      if (kind === 'row') return 'row';
      if (kind === 'archetype') return 'space.archetypes[id]';
      init.push(`const pages${j} = ${param(def.pages)};`);
      if (kind === 'target') return `pages${j}[id][${name(TARGET)}][row]`;
      if (def.type === 'aos') return `pages${j}[id].columns[${name(WHOLE)}][row]`;
      // A cursor that tells of its writes is too large for V8 to fit its setters into a loop,
      // so a trait nobody watches is written through a plain one.
      const tell = (row, id) => wrote(world, space.archetypes[id].entities[row], def);
      const cursor = (kind) => param(createCursor(def, kind, tell));
      init.push(
        read
          ? `const c${j} = ${cursor('read')};`
          : `const d${j} = ${param(def)}, p${j} = ${cursor('plain')}, t${j} = ${cursor('tell')};`
      );
      seek.push(
        `${read ? '' : `const c${j} = d${j}.watched === 0 ? p${j} : t${j};`} c${j}.$i = id; c${j}.$o = row;`
      );
      return `c${j}`;
    });
  const find = new Function(
    'b',
    'space',
    `'use strict'; // ${serial++}
    ${init.join(' ')}
    return function get(entity) {
      const s = (entity & ${ID}) << 1, id = space.at[s], row = space.at[s + 1];
      ${seek.join(' ')}
      return ${found.length === 1 ? found[0] : `[${found}]`};
    };`
  )(bound, space);
  return (walker.finder = assertsEnabled ? checkFinder(walker, find) : find);
}

function checkFinder({ values, query }, find) {
  return (entity) => {
    if (values.length === 0) throw new Error('Koota: [VIEW_GET] The view selects no data to get.');
    if (query !== null && !query.tracks && !query.has(entity))
      throw new Error(`Koota: [VIEW_MEMBER] The entity is not in the view. Entity ${entity}.`);
    for (const { kind, def } of values)
      if (kind === 'trait' && !has(entity, def))
        throw new Error(
          `Koota: [TRAIT_PRESENT] The entity does not have the trait. Entity ${entity}, trait ${def.id}.`
        );
    return find(entity);
  };
}

/** One row nobody has, for a callback to read and write in place of a trait an entity lacks. */
function sparePage(def) {
  const page = def.page(null);
  growPage(def, page, 1);
  if (!def.makes) def.write(page, 0, undefined);
  return page;
}

/** A value the callback can only change in place is compared with what its fields held before. */
const snapshot = (value) => (typeof value === 'object' && value !== null ? { ...value } : value);
function differs(value, kept) {
  if (typeof value !== 'object' || value === null) return false;
  let count = 0;
  for (const key in value) {
    if (value[key] !== kept[key]) return true;
    count++;
  }
  for (const _ in kept) count--;
  return count !== 0;
}

/** The compiled walks of a list of terms. A walk inside another of the same view has its own. */
export class Walker {
  constructor(world, query, params) {
    this.world = world;
    this.query = query;
    this.params = params;
    this.values = project(params);
    this.walks = [];
    this.open = 0;
    this.finder = undefined;
    this.selections = new Branch();
  }
  /** The values a walk has to note the writes of, a bit each. */
  get observed() {
    const { values } = this;
    let observed = 0;
    for (let i = 0; i < values.length; i++) {
      const { def, read } = values[i];
      if (def !== undefined && !read && def.watched !== 0) observed |= 1 << i;
    }
    return observed;
  }
  select(params) {
    let node = this.selections;
    for (const param of params) node = next(node, param);
    return (node.found ??= new Walker(this.world, this.query, params));
  }
}

/**
 * Some entities, and the values to hand out for each. A view of a query reads its tables, and one
 * with a list reads the entities given.
 */
export class View {
  constructor(world, query, walker) {
    this.world = world;
    this.query = query;
    this.walker = walker;
  }
  /** The entities to walk, or undefined for those of the query's tables. */
  get list() {
    return undefined;
  }
  select(...params) {
    return this.derive(this.walker.select(params));
  }
  /**
   * A selection is what code keeps to look entities up in a loop, so its lookup is compiled with
   * it. One compiled at the first lookup would leave a call to the getter in the loop that looked
   * first, and V8 then reads everything in that loop again for every turn.
   */
  derive(walker) {
    if (walker.view === undefined) void (walker.view = new View(this.world, this.query, walker)).get;
    return walker.view;
  }
  get length() {
    const { list } = this;
    if (list === undefined) return this.query.length;
    return this.toArray().length;
  }
  get first() {
    const { list } = this;
    return list === undefined ? this.query.first : this.toArray()[0];
  }
  has(entity) {
    const { list } = this;
    return (
      (list === undefined || list.includes(entity)) && (this.query === null || this.query.has(entity))
    );
  }
  /** A new list of the entities. */
  toArray() {
    const { list, query } = this;
    if (list === undefined) return query.gather();
    return query === null ? list.slice() : list.filter((entity) => query.has(entity));
  }
  [Symbol.iterator]() {
    return this.toArray()[Symbol.iterator]();
  }
  forEach(callback) {
    const { world } = this;
    world.depth++;
    try {
      this.toArray().forEach((entity, i) => callback(entity, i));
    } finally {
      leave(world);
    }
  }
  map(callback) {
    const result = [];
    this.forEach((entity, i) => result.push(callback(entity, i)));
    return result;
  }
  each(callback) {
    const { world, query, list, walker } = this;
    const { gates } = walker.query ?? NO_GATES;
    if (gates.length !== 0 && !walker.query.open) return this;
    const { observed } = walker;
    const kind = (walker.open++ << 2) | (observed === 0 ? 0 : 2) | (list === undefined ? 0 : 1);
    let walk = walker.walks[kind];
    if (walk === undefined || walk.observed !== observed) {
      walk = walker.walks[kind] = compileWalk(walker, list !== undefined, observed);
      walk.observed = observed;
    }
    walk(world, list ?? query.entries, callback, query === null ? null : query.byArchetype, walker);
    return this;
  }
  /** Finds the values of one entity. A function of its own, for code to keep beside a loop. */
  get get() {
    const value = this.walker.finder ?? compileFinder(this.walker);
    Object.defineProperty(this, 'get', { value });
    return value;
  }
  tables() {
    const { query, world } = this;
    const { values } = this.walker;
    const out = [];
    let offset = 0;
    if (!query.open) return out;
    const globals = values
      .filter(({ kind }) => kind === 'global')
      .map(({ def }) => world.get(def.trait));
    // A trait that is only a bit in some rows goes back to the tables to be read as a column.
    for (const def of query.reads)
      if (def.pages.some((page) => page?.[BITS])) keepAs(world, def, false);
    for (const { archetype, filter } of query.entries) {
      const count = archetype.entities.length;
      if (count === 0) continue;
      if (filter === false) continue;
      if (filter !== true)
        throw new Error(
          'Koota: tables() requires whole tables. Use each() when only some rows match.'
        );
      const columns = values
        .filter((value) => value.kind === 'trait')
        .map(({ def }) =>
          def.type === 'aos'
            ? def.pages[archetype.id].columns[WHOLE]
            : def.pages[archetype.id].columns
        );
      const table = {
        count,
        revision: archetype.revision,
        columns: columns.length === 1 ? columns[0] : columns,
      };
      out.push({ table, archetype, offset, globals });
      offset += count;
    }
    return out;
  }
  sort(compare = (a, b) => (a & ID) - (b & ID), deps = NO_TARGETS) {
    return new SortedView(
      this,
      this.walker,
      new Order(this, deps, (entities) => entities.sort(compare))
    );
  }
  /** The same key gives the same view, so a sort can be written inline. */
  sortBy(trait, selector) {
    const node = stepTo(stepTo((this.walker.orders ??= new Branch()), trait), selector);
    return (node.found ??= this.sortKeys(trait[$internal], selector));
  }
  sortKeys(def, selector) {
    const order = new Order(this, [def.trait], (entities) => {
      const keys = new Map();
      const walk = this.select(Self, Read(def.trait));
      walk.each((entity, value) => {
        const key = selector(value);
        if (assertsEnabled && !(typeof key === 'number' && key === key))
          throw new Error('Koota: [SORT_KEY] A sortBy selector must return a number other than NaN.');
        keys.set(entity, key);
      });
      entities.sort((a, b) => keys.get(a) - keys.get(b));
    });
    return new SortedView(this, this.walker, order);
  }
  /** Changes the entities that match once the command runs, in the order of the view. */
  change(command, args, count) {
    run(this.world, () => {
      const list = this.toArray();
      for (let i = 0; i < list.length && i !== count; i++) command(this.world, list[i], args);
    });
  }
  add(...traits) {
    this.change(addNow, traits);
  }
  remove(...traits) {
    this.change(removeNow, traits);
  }
  destroy(count) {
    if (count !== 'all' && !(count >= 0)) throw new Error("Koota: destroy takes a count or 'all'.");
    this.change(destroyNow, undefined, count);
  }
}

/** A view of a list, which its owner hands over each time the view is read. */
export class ListView extends View {
  constructor(world, query, walker, read) {
    super(world, query, walker);
    this.read = read;
  }
  get list() {
    return this.read();
  }
  at(index) {
    return this.list.at(index);
  }
  derive(walker) {
    return new ListView(this.world, this.query, walker, this.read);
  }
}

/** An order of a view, kept until an entity comes or goes or a trait it depends on changes. */
class Order {
  constructor(view, deps, sort) {
    this.view = view;
    this.sort = sort;
    this.list = [];
    this.stale = true;
    /** Walks of the list, which stays as it is until they end. */
    this.walks = 0;
    this.follows = deps.length !== 0;
    if (!this.follows) return;
    const { query, world } = view;
    const callback = () => (this.stale = true);
    query.follow();
    for (const event of ['enters', 'exits']) join(query, event, callback);
    for (const dep of deps)
      for (const event of [GAIN, LOSE, CHANGE])
        subscribe(world, dep[$internal], event, undefined, callback);
  }
  read() {
    if ((this.stale || !this.follows) && this.walks === 0) {
      this.stale = false;
      const list = this.view.toArray();
      try {
        this.sort(list);
      } catch (error) {
        this.stale = true;
        throw error;
      }
      this.list = list;
    }
    return this.list;
  }
}

class SortedView extends ListView {
  constructor({ world, query }, walker, order) {
    super(world, query, walker, () => order.read());
    this.order = order;
  }
  get entities() {
    return this.order.read();
  }
  derive(walker) {
    return new SortedView(this, walker, this.order);
  }
  invalidate() {
    this.order.stale = true;
  }
  each(callback) {
    return this.hold(() => super.each(callback));
  }
  forEach(callback) {
    return this.hold(() => super.forEach(callback));
  }
  hold(walk) {
    this.order.read();
    this.order.walks++;
    try {
      return walk();
    } finally {
      this.order.walks--;
    }
  }
}

/** What a tracking query last reported, in every view of it there is. */
export class TrackingView extends ListView {
  constructor(world, query, walker) {
    super(world, null, walker, () => query.result.filter(isAlive));
  }
}

/** The sources of one target. Views of every target of a relation share their walks. */
export class SourcesView extends View {
  constructor(world, query, walker, def, target) {
    super(world, query, walker);
    this.def = def;
    this.target = target;
  }
  get list() {
    return this.def.sources.of(this.world, this.target);
  }
  derive(walker) {
    return new SourcesView(this.world, this.query, walker, this.def, this.target);
  }
}
