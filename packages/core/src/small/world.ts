// @ts-nocheck
import { $internal } from '../internal';
import { ID, isAlive, put, space } from './space';
import {
  BITS,
  TARGET,
  addPage,
  dropPage,
  compile,
  emitClear,
  emitCopy,
  emitDefaults,
  emitWrite,
  growPage,
  lower,
  raise,
  stamp,
  trait,
} from './trait';
import { Branch, createQueries } from './query';

/**
 * An archetype is a table of entities. A trait is there for every row, for some rows, which bits
 * say, or for none. Gaining or losing a trait either crosses to another archetype or flips a bit.
 */
export class Archetype {
  constructor(world, defs) {
    this.id = space.freeArchetypes.pop() ?? space.archetypes.length;
    space.archetypes[this.id] = this;
    this.world = world;
    /** The traits every row holds, then those some rows hold. */
    this.defs = defs;
    this.pages = [];
    this.loose = [];
    this.loosePages = [];
    this.entities = [];
    this.capacity = 32;
    /** Moves when the columns are replaced. */
    this.revision = 0;
    this.plans = { next: [], plan: undefined };
    for (const def of defs) this.pages.push(addPage(def, this, false));
  }
  /** The page of a loose trait, made when the first entity here gains it. */
  loosen(def) {
    register(this.world, def);
    const page = addPage(def, this, true);
    this.loose.push(def);
    this.loosePages.push(page);
    this.world.queries.bind(this);
    return page;
  }
  get count() {
    return this.entities.length;
  }
  grow() {
    this.revision++;
    this.capacity *= 2;
    for (let i = 0; i < this.defs.length; i++)
      growPage(this.defs[i], this.pages[i], this.capacity, this.id);
    for (let i = 0; i < this.loose.length; i++)
      growPage(this.loose[i], this.loosePages[i], this.capacity, this.id);
  }
}

export const IsExcluded = trait();
const excluded = IsExcluded[$internal];

/** Whether a row holds the trait of a page. */
export function holds(page, row) {
  return page !== undefined && (page[BITS] === null || (page[BITS][row >>> 5] & (1 << row)) !== 0);
}

export function has(entity, def) {
  const s = (entity & ID) << 1;
  const bits = def.bits[space.at[s]];
  if (bits === null) return true;
  if (bits === undefined) return false;
  const row = space.at[s + 1];
  return (bits[row >>> 5] & (1 << row)) !== 0;
}

const keyOf = (defs) =>
  defs
    .map((def) => def.id)
    .sort((a, b) => a - b)
    .join();

function findArchetype(world, defs) {
  const key = keyOf(defs);
  let found = world.archetypes.get(key);
  if (found === undefined) {
    world.archetypes.set(key, (found = new Archetype(world, defs)));
    world.queries.bind(found);
  }
  return found;
}

function findPlan(world, s, adds, drops) {
  const from = space.archetypes[space.at[s]] ?? world.nowhere;
  let node = from.plans;
  for (let i = 0; i < adds.length; i++) node = step(node, adds[i].id << 1);
  for (let i = 0; i < drops.length; i++) node = step(node, (drops[i].id << 1) | 1);
  if (node.plan?.layout === space.layout) return node.plan;
  for (const def of adds) register(world, def);
  if (world.archetypes.size >= world.reviewAt) {
    reviewTables(world);
    return findPlan(world, s, adds, drops);
  }
  const defs = new Set(from.defs);
  for (const def of drops) defs.delete(def);
  for (const def of adds) if (!def.loose) defs.add(def);
  return (node.plan = compileChange(world, from, findArchetype(world, [...defs]), adds, drops));
}

/**
 * Writes out a change of an entity of one archetype. A spawn is a change from nowhere and a
 * destroy is one to nowhere. Either the row crosses to another table, whose last row then fills
 * the gap, or it stays and bits flip.
 */
function compileChange(world, from, to, adds, drops) {
  const bound = [];
  const bind = (value) => `b[${bound.push(value) - 1}]`;
  const init = [`const from = ${bind(from)}, to = ${bind(to)};`];
  const body = [];
  const page = (def, archetype) => {
    const at = `p${init.length}`;
    init.push(`const ${at} = ${bind(def.pages[archetype.id] ?? archetype.loosen(def))};`);
    return at;
  };
  for (const def of drops)
    if (def.unlink) body.push(`${bind(def.unlink)}(${page(def, from)}, row, entity, world);`);
  if (to !== from) {
    const left = from.defs.map((def) => [def, page(def, from)]);
    if (to.id !== 0) {
      body.push(
        `const next = to.entities.length; if (next === to.capacity) to.grow(); to.entities.push(entity);`
      );
      for (const [def, at] of left)
        if (to.defs.includes(def)) body.push(emitCopy(def, at, 'row', page(def, to), 'next'));
      if (from.id !== 0)
        body.push(`if (from.loose.length !== 0) carry(from, row, to, next, ${bind(drops)});`);
    }
    if (from.id !== 0)
      body.push(`const moved = from.entities.pop(), last = from.entities.length;
      if (row !== last) { ${left.map(([def, at]) => emitCopy(def, at, 'last', at, 'row')).join(' ')}
        from.entities[row] = moved; space.at[((moved & ${ID}) << 1) + 1] = row; }
      ${left.map(([def, at]) => emitClear(def, at, 'last')).join(' ')}
      if (from.loose.length !== 0) closeGap(from, row, last);`);
    body.push(`space.at[s] = ${to.id === 0 ? '0' : 'to.id'};`);
    if (to.id !== 0) body.push('space.at[s + 1] = row = next;');
  } else for (const def of drops) body.push(`lower(${bind(def)}, ${page(def, from)}, row);`);
  adds.forEach((def, i) => {
    const at = page(def, to);
    if (def.loose) body.push(`raise(${bind(def)}, ${at}, row);`);
    if (def.link !== undefined)
      body.push(
        `${bind(def)}.write(${at}, row, values[${i}]); ${bind(def)}.link(${at}, row, entity, values[${i}], world);`
      );
    else if (def.columns.length !== 0) {
      init.push(emitDefaults(def, `d${i}_`, bind));
      body.push(`{ const value = values[${i}]; ${emitWrite(def, at, 'row', 'value', `d${i}_`)} }`);
    }
    if (def.tracked) body.push(`stamp(${at}, row, true);`);
    if (def.loss !== undefined)
      body.push(
        `if (holds(${page(def.loss, to)}, row)) lower(${bind(def.loss)}, p${init.length - 1}, row);`
      );
  });
  for (const { loss } of drops.filter(
    (def) => def.loss !== undefined && to.id !== 0 && !adds.includes(def)
  )) {
    const at = page(loss, to);
    body.push(`raise(${bind(loss)}, ${at}, row); stamp(${at}, row, true);`);
  }
  const apply = compile(
    'b, space, carry, closeGap, holds, raise, lower, stamp',
    `${init.join('\n')}
    return function change(world, entity, s, row, values) { ${body.join('\n')} };`
  )(bound, space, carry, closeGap, holds, raise, lower, stamp);
  return { layout: space.layout, to, apply };
}

/** Takes along the traits a row holds as bits. */
function carry(from, row, to, next, drops) {
  const { loose, loosePages } = from;
  for (let i = 0; i < loose.length; i++) {
    const def = loose[i];
    if (!holds(loosePages[i], row) || drops.includes(def)) continue;
    give(def, loosePages[i], row, to, next);
  }
}

/** Copies a trait to a row of another table, which may hold it as a bit. */
function give(def, page, row, to, next) {
  const target = def.pages[to.id] ?? to.loosen(def);
  if (target[BITS] !== null) raise(def, target, next);
  copyRow(def)(page, row, target, next);
}

/** Moves the bits of the last row to the one it took the place of. */
function closeGap({ loose, loosePages }, row, last) {
  for (let i = 0; i < loose.length; i++) {
    const page = loosePages[i];
    const bits = page[BITS];
    if (holds(page, row)) ((bits[row >>> 5] &= ~(1 << row)), page.held--);
    if (row === last || !holds(page, last)) continue;
    bits[last >>> 5] &= ~(1 << last);
    bits[row >>> 5] |= 1 << row;
    copyRow(loose[i])(page, last, page, row);
  }
}

const copyRow = (def) => {
  if (def.copiedAt !== def.tracked) {
    def.copiedAt = def.tracked;
    def.copy = compile('a, f, b, t', emitCopy(def, 'a', 'f', 'b', 't'));
  }
  return def.copy;
};

/** A world knows a trait from its first use, by an entity or by a query. */
export function register(world, def) {
  if (world.traits.has(def.trait)) return;
  world.traits.add(def.trait);
  if (def.kind === 'relation') {
    world.relations.push(def);
    world.relations.sort((a, b) => a.id - b.id);
  }
  callAll(world.hooks.register, def.trait);
}

const step = (node, edge) => node.next[edge] ?? put(node.next, edge, { next: [], plan: undefined });

export const NONE = [];
export const QUERIES = 3;
/** The value of a trait named without one. */
export const BARE = [undefined];

/**
 * The one change there is. An entity gains some traits and loses others, and a spawn and a
 * destroy are the changes from and to nowhere.
 *
 * 1. Remove hooks run while the entity holds everything.
 * 2. The row crosses to its new archetype or its bits flip, and the new values are written.
 * 3. Followed queries are told.
 * 4. Add hooks run once the entity holds everything.
 */
export function change(world, entity, adds, values, drops) {
  const s = (entity & ID) << 1;
  const id = space.at[s];
  let heard = id === 0 ? world.queries.followed.length : 0;
  for (let i = 0; i < adds.length; i++) heard += adds[i].heard;
  for (let i = 0; i < drops.length; i++) {
    const def = drops[i];
    heard += def.heard;
    if (++def.removes === def.reviewAt) reviewTrait(world, def);
  }
  if (heard === 0)
    return findPlan(world, s, adds, drops).apply(world, entity, s, space.at[s + 1], values);
  const plan = findPlan(world, s, adds, drops);
  for (let i = 0; i < drops.length; i++) emitEach(world, entity, drops[i], LOSE);
  plan.apply(world, entity, s, space.at[s + 1], values);
  if (id === 0) world.queries.recheckAll(entity);
  else world.queries.recheck(entity, adds, drops);
  for (let i = 0; i < adds.length; i++) {
    emitEach(world, entity, adds[i], GAIN);
    emitEach(world, entity, adds[i], CHANGE);
  }
}

/**
 * A change of one trait that makes no value runs no code of the app but its listeners, whom it
 * tells itself. A loose trait the table has room for is one bit. Otherwise the last plan is kept
 * with the trait, since such changes come in runs.
 */
export function changeOne(world, entity, def, value, gains) {
  const s = (entity & ID) << 1;
  const id = space.at[s];
  const row = space.at[s + 1];
  const bits = def.bits[id];
  // An entity that holds the trait gains nothing, and one without it loses nothing.
  if (gains === (bits === null || (bits !== undefined && (bits[row >>> 5] & (1 << row)) !== 0)))
    return;
  if (def.heard === 0) return flip(world, entity, def, value, gains, s, id, row, bits);
  tellOne(world, entity, def, value, gains, s, id, row, bits);
}

/** The same once the scope the world is in has ended, for an entity that is still there. */
export const gainLater = (world, entity, def, value) =>
  isAlive(entity) && changeOne(world, entity, def, value, true);
export const loseLater = (world, entity, def) =>
  isAlive(entity) && changeOne(world, entity, def, undefined, false);

/** Tells of the change of one trait. A change that waited is told in the scope it waited for. */
function tellOne(world, entity, def, value, gains, s, id, row, bits) {
  const outermost = world.depth === 0;
  if (outermost) world.depth = 1;
  try {
    const heard = world.heard;
    const at = heardAt(def, 0);
    let hook;
    if (gains === false && (hook = heard[at | LOSE]) !== undefined) tell(hook, entity);
    flip(world, entity, def, value, gains, s, id, row, bits);
    if (heard[at | QUERIES] !== undefined)
      world.queries.recheck(
        entity,
        gains === true ? def.alone : NONE,
        gains === true ? NONE : def.alone
      );
    if (gains === true) {
      if ((hook = heard[at | GAIN]) !== undefined) tell(hook, entity);
      if ((hook = heard[at | CHANGE]) !== undefined) tell(hook, entity);
    }
  } finally {
    if (outermost) leave(world);
  }
}

function flip(world, entity, def, value, gains, s, id, row, bits) {
  if (bits != null && def.loss === undefined && !def.tracked) {
    const page = def.pages[id];
    if (gains === false) return lower(def, page, row);
    raise(def, page, row);
    if (def.type !== 'tag') def.write(page, row, value);
    return;
  }
  cross(world, entity, def, value, gains, s, id);
}

/** The row of an entity crosses to the table that gains or loses one trait. */
function cross(world, entity, def, value, gains, s, id) {
  // Only a row that crosses tables counts toward keeping the trait as a bit.
  if (!gains && ++def.removes === def.reviewAt) reviewTrait(world, def);
  const kept = gains ? def.gain : def.lose;
  if (kept.from !== id || kept.plan?.layout !== space.layout) {
    kept.plan = undefined;
    kept.plan = gains ? findPlan(world, s, def.alone, NONE) : findPlan(world, s, NONE, def.alone);
    // Finding a plan can move the row to another table.
    kept.from = space.at[s];
  }
  kept.plan.apply(world, entity, s, space.at[s + 1], [value]);
}

/** Takes an entity out of the world. Its queries hear of it once it is nowhere to be found. */
export function vanish(world, entity) {
  const s = (entity & ID) << 1;
  let from = space.archetypes[space.at[s]];
  let heard = world.queries.followed.length;
  let bits = NONE;
  for (let i = 0; i < from.defs.length; i++) heard += from.defs[i].heard;
  for (let i = 0; i < from.loose.length; i++) {
    if (!holds(from.loosePages[i], space.at[s + 1])) continue;
    if (bits === NONE) bits = [];
    bits.push(from.loose[i]);
    heard += from.loose[i].heard;
  }
  if (heard !== 0)
    for (const def of [...from.defs, ...bits].sort((a, b) => a.id - b.id))
      emitEach(world, entity, def, LOSE);
  try {
    // Exit hooks can read the values that are leaving, so the row waits where no query looks.
    if (world.queries.followed.length !== 0) {
      const gone = [...from.defs, ...bits].filter(
        (def) => def.unlink !== undefined || def.machine !== undefined
      );
      const plan = findPlan(world, s, from.defs.includes(excluded) ? NONE : [excluded], gone);
      plan.apply(world, entity, s, space.at[s + 1], BARE);
      from = plan.to;
      bits = NONE;
      world.queries.recheckAll(entity, true);
    }
  } finally {
    for (const def of bits)
      if (def.unlink !== undefined) def.unlink(def.pages[from.id], space.at[s + 1], entity, world);
    if (from.end?.layout !== space.layout)
      from.end = compileChange(world, from, world.nowhere, NONE, from.defs);
    from.end.apply(world, entity, s, space.at[s + 1], NONE);
  }
}

/** A trait that leaves more often than it stays is kept as a bit from then on. */
function reviewTrait(world, def) {
  let held = 0;
  for (const archetype of world.archetypes.values())
    if (def.pages[archetype.id]?.[BITS] === null) held += archetype.entities.length;
  def.reviewAt = Math.max(def.removes, held) * 2;
  if (def.removes >= held * 2) keepAs(world, def, true);
}

/** Tags that split entities with the same values over many small tables become bits too. */
function reviewTables(world) {
  const splits = (def) =>
    def.type === 'tag' && def.kind === 'trait' && def !== excluded && def.reviewAt !== 0;
  const shapes = new Map();
  let count = 0;
  for (const { entities, defs } of world.archetypes.values()) {
    count += entities.length;
    const key = keyOf(defs.filter((def) => !splits(def)));
    shapes.set(key, [...(shapes.get(key) ?? []), defs]);
  }
  if (count < world.archetypes.size * 64)
    for (const tables of shapes.values())
      for (const def of new Set(tables.flat()))
        if (splits(def) && !def.loose && !tables.every((defs) => defs.includes(def)))
          keepAs(world, def, true);
  world.reviewAt = Math.max(16, world.archetypes.size * 2);
}

/**
 * Keeps a trait as a column of tables where every row holds it, or as a bit and a column some
 * rows use. Its rows cross to the tables that fit. Code that reads whole columns asks for the
 * first.
 */
export function keepAs(world, def, loose) {
  def.loose = loose;
  if (!loose) def.reviewAt = 0;
  space.layout++;
  for (const from of [...world.archetypes.values()]) {
    const page = def.pages[from.id];
    if (page === undefined || (page[BITS] === null) !== loose) continue;
    const to = findArchetype(
      world,
      loose ? from.defs.filter((other) => other !== def) : [...from.defs, def]
    );
    const plan = compileChange(world, from, to, NONE, NONE);
    for (let row = from.entities.length - 1; row >= 0; row--) {
      if (!holds(page, row)) continue;
      const entity = from.entities[row];
      if (loose) {
        if (to.entities.length === to.capacity) to.grow();
        give(def, page, row, to, to.entities.length);
      }
      plan.apply(world, entity, (entity & ID) << 1, row, NONE);
    }
    if (loose) {
      retire(world, from);
      continue;
    }
    from.loose.splice(from.loose.indexOf(def), 1);
    from.loosePages.splice(from.loosePages.indexOf(page), 1);
    dropPage(def, from.id);
    world.queries.bind(from);
  }
}

/** Ends a table nobody is in, whose number then goes to another. */
export function retire(world, archetype) {
  const { id, defs, loose } = archetype;
  for (const def of [...defs, ...loose]) dropPage(def, id);
  world.archetypes.delete(keyOf(defs));
  world.queries.unbind(archetype);
  space.archetypes[id] = null;
  space.freeArchetypes.push(id);
}

/* Listening */

/** What can happen to a trait of an entity. */
export const GAIN = 0;
export const LOSE = 1;
export const CHANGE = 2;

/**
 * A world has four slots for each trait. Three hold who hears of what can happen to it, and the
 * last holds the queries that read it.
 */
export const heardAt = (def, event) => (def.id << 2) | event;

/**
 * A list of callbacks starts with the entity it is for, or 0 when it is for all. One that leaves
 * gives up its place, which the next to join takes, so a list is as long as it ever was full and
 * a walk of it never calls what has left.
 */
export function join(holder, key, callback, owner = 0) {
  let list = holder[key];
  // A new list has room for the one who joins and no more, since most stay that long.
  if (list === undefined || list[0] !== owner) list = holder[key] = [owner, idle];
  if (list.includes(callback)) return;
  const free = list.indexOf(idle);
  if (free === -1) list.push(callback);
  else list[free] = callback;
  let live = true;
  return () => {
    const was = live;
    if (live) list[list.indexOf(callback)] = idle;
    live = false;
    return was;
  };
}
const idle = () => {};

export function callAll(calls, entity, target) {
  for (let i = 1; i < calls.length; i++)
    if (target === undefined) calls[i](entity);
    else calls[i](entity, target);
}

/**
 * Hears of a trait of every entity, or of one. The lists of single entities are kept by id in
 * pages of 1024, and the list of an entity that is gone is passed by until its id is used again.
 */
export function subscribe(world, def, event, entity, callback) {
  if (entity !== undefined && !isAlive(entity)) return idle;
  const hook =
    world.heard[heardAt(def, event)] ??
    put(world.heard, heardAt(def, event), { every: [0], one: [] });
  let quit;
  if (entity === undefined) quit = join(hook, 'every', callback);
  else {
    const page = (entity & ID) >>> 10;
    while (hook.one.length <= page) hook.one.push(undefined);
    quit = join((hook.one[page] ??= Array(1024).fill(undefined)), entity & 1023, callback, entity);
  }
  if (quit === undefined) return idle;
  def.heard++;
  if (event === CHANGE) def.watched++;
  return () => {
    if (!quit()) return;
    def.heard--;
    if (event === CHANGE) def.watched--;
  };
}

/** Tells of a trait of an entity. A pair is told with its target. */
export function emit(world, entity, def, event, target) {
  const hook = world.heard[heardAt(def, event)];
  if (hook !== undefined) tell(hook, entity, target);
}

function tell(hook, entity, target) {
  callAll(hook.every, entity, target);
  const calls = hook.one[(entity & ID) >>> 10]?.[entity & 1023];
  if (calls !== undefined && calls[0] === entity) callAll(calls, entity, target);
}

/** A relation that holds several targets tells of each. */
function emitEach(world, entity, def, event) {
  if (def.relation === undefined || world.heard[heardAt(def, event)] === undefined)
    return emit(world, entity, def, event);
  const s = (entity & ID) << 1;
  const targets = def.pages[space.at[s]][TARGET][space.at[s + 1]];
  if (typeof targets !== 'object') emit(world, entity, def, event, targets);
  else for (const target of targets.slice()) emit(world, entity, def, event, target);
}

/** Stamps a write in place and asks the queries that read the trait again. */
function mark(world, entity, def) {
  const s = (entity & ID) << 1;
  if (def.tracked) stamp(def.pages[space.at[s]], space.at[s + 1], false);
  if (world.heard[heardAt(def, QUERIES)] !== undefined)
    world.queries.recheck(entity, def.alone, NONE);
}

/** Tells of a write in place. */
export function wrote(world, entity, def, target) {
  world.depth++;
  try {
    mark(world, entity, def);
    emit(world, entity, def, CHANGE, target);
  } finally {
    leave(world);
  }
}

/**
 * Tells of the writes of a walk once all of them are there to see. Entities take turns with the
 * place their trait has among those of the walk. A walk writes few traits, so what a trait asks
 * for is looked up only when the trait is not the one before.
 */
export function wroteAll(world, writes, count, defs) {
  world.depth++;
  try {
    for (let i = 0, last = -1, def, marks; i < count; i += 2) {
      if (writes[i + 1] !== last) {
        def = defs[(last = writes[i + 1])];
        marks = def.tracked || world.heard[heardAt(def, QUERIES)] !== undefined;
      }
      if (marks) mark(world, writes[i], def);
    }
    for (let i = 0, last = -1, hook; i < count; i += 2) {
      if (writes[i + 1] !== last) hook = world.heard[heardAt(defs[(last = writes[i + 1])], CHANGE)];
      if (hook !== undefined) tell(hook, writes[i]);
    }
  } finally {
    leave(world);
  }
}

/* Commands */

/** Applies a change now, or once the outermost walk, hook or defer has ended. */
export function run(world, command, a, b, c) {
  if (world.depth !== 0) {
    world.commands.push(command, a, b, c);
    return;
  }
  world.depth = 1;
  try {
    command(world, a, b, c);
  } finally {
    leave(world);
  }
}

/** Ends a scope. The outermost one runs what was put off, wave by wave. */
export /* @inline */ function leave(world) {
  if (world.depth === 1 && world.commands.length + world.waiting !== 0) settle(world);
  else world.depth--;
}

function settle(world) {
  const { commands, settled } = world;
  let failure;
  let waves = 0;
  let rounds = 0;
  let next = 0;
  try {
    for (;;) {
      if (commands.length !== 0) {
        for (let head = 0; head < commands.length;) {
          if (++waves > 100000)
            throw new Error(
              'Koota: Deferred changes did not settle after 100000 waves. A hook is likely undoing the change it observes.'
            );
          for (const end = commands.length; head < end; head += 4) {
            try {
              commands[head](world, commands[head + 1], commands[head + 2], commands[head + 3]);
            } catch (error) {
              failure ??= { error };
            }
          }
        }
        commands.length = 0;
        if (world.reserved.length !== 0) world.reserved.length = 0;
      }
      if (world.waiting === 0) break;
      if (rounds++ === 100)
        throw new Error(
          'Koota: Callbacks did not settle after 100 rounds. A callback is likely triggering itself.'
        );
      // Callbacks told while these run wait for the next round, past the ones of this round.
      world.round++;
      for (const end = world.waiting; next < end;) {
        const callback = settled[next];
        settled[next++] = undefined;
        try {
          callback();
        } catch (error) {
          failure ??= { error };
        }
      }
      if (next === world.waiting) next = world.waiting = 0;
    }
  } finally {
    if (commands.length !== 0) commands.length = 0;
    if (world.waiting !== 0) {
      world.waiting = 0;
      world.round++;
      settled.fill(undefined);
    }
    world.depth--;
  }
  if (failure) throw failure.error;
}

/** What a world starts with, and again after a reset. */
export class World {
  constructor() {
    this.id = nextWorld++;
    this.begin();
  }
  begin() {
    this.depth = 0;
    this.destroyed = false;
    this.entity = null;
    this.system = undefined;
    this.commands = [];
    /** Callbacks that wait for the world to settle, how many do, and the round they wait in. */
    this.settled = [];
    this.waiting = 0;
    this.round = 0;
    this.reserved = [];
    this.archetypes = new Map();
    /** How many tables there are before the tags that make them are looked at again. */
    this.reviewAt = 16;
    this.nowhere = {
      id: 0,
      defs: [],
      pages: [],
      loose: [],
      loosePages: [],
      plans: { next: [], plan: undefined },
    };
    /** Who hears of each trait, four slots for each. */
    this.heard = [];
    this.hooks = { spawn: [0], destroy: [0], register: [0] };
    this.transitions = new Map();
    this.traits = new Set();
    this.relations = [];
    this.keys = [];
    this.pages = [];
    this.freeIds = [];
    this.nextId = 0;
    this.views = new Branch();
    this.queries = createQueries(this);
  }
  get entities() {
    const list = [];
    for (const { entities } of this.archetypes.values())
      for (const entity of entities) list.push(entity);
    return list;
  }
}
let nextWorld = 0;
