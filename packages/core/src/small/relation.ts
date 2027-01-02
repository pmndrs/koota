// @ts-nocheck
import { $internal } from '../internal';
import { ID, isAlive, space } from './space';
import { $read, TARGET, define, stamp } from './trait';
import { CHANGE, GAIN, LOSE, NONE, emit as emitPair, has, run, wrote } from './world';
import { addNow, removeNow } from './commands';
import { same } from './query';
import { ListView, Walker } from './view';

const SLOT = 'slot';
const SCOPE = 'scope';
const VALUES = 'values';

/**
 * A pair is a trait with a target. Two more columns hold the target and the entity's place in the
 * list of that target's sources. Linking a row adds it to the list and unlinking takes it out.
 * A trait with many targets has a list in each of those columns and one record for each target.
 *
 * A relation points at entities and an identifier at keys. They differ in the index alone.
 */
export function definePairs(store, { exclusive, sources, scope, ...extra }) {
  const hidden = scope === undefined ? [TARGET, SLOT] : [TARGET, SLOT, SCOPE];
  const base = define(store, {
    hidden,
    scope,
    exclusive,
    sources,
    lists: [],
    many: !exclusive,
    ...extra,
  });
  const def = base[$internal];
  const { write, make } = def;
  const slotOf = (page, row, target) =>
    exclusive ? page[SLOT][row] : page[SLOT][row][page[TARGET][row].indexOf(target)];

  function place(
    page,
    row,
    entity,
    { target, value },
    world,
    parent = scope && targetOf(entity, scope)
  ) {
    const list = sources.ensure(world, target, parent);
    if (scope !== undefined) page[SCOPE][row] = parent;
    if (exclusive) {
      page[TARGET][row] = target;
      page[SLOT][row] = list.length;
    } else {
      page[TARGET][row].push(target);
      page[SLOT][row].push(list.length);
      page[VALUES][row].push(make(value));
    }
    list.push(entity);
    for (const ordered of def.lists) ordered.gained(world, target, entity);
    if (def.scoped !== undefined) def.moveScope(world, entity, target);
  }
  function displace(page, row, entity, target, world) {
    const list = sources.of(world, target, scope && page[SCOPE][row]);
    const slot = slotOf(page, row, target);
    if (!exclusive) {
      const i = page[TARGET][row].indexOf(target);
      for (const key of def.hidden) page[key][row].splice(i, 1);
    }
    const last = list.pop();
    if (slot < list.length) {
      list[slot] = last;
      const s = (last & ID) << 1;
      const other = def.pages[space.at[s]];
      const at = space.at[s + 1];
      if (exclusive) other[SLOT][at] = slot;
      else other[SLOT][at][other[TARGET][at].indexOf(target)] = slot;
    }
    for (const ordered of def.lists) ordered.lost(world, target, entity);
  }

  def.write = exclusive
    ? (page, row, pair) => write(page, row, pair.value)
    : (page, row) => {
        for (const key of def.hidden) page[key][row] = [];
      };
  def.link = exclusive
    ? place
    : (page, row, entity, pairs, world) => {
        for (const pair of pairs)
          if (!page[TARGET][row].includes(pair.target)) place(page, row, entity, pair, world);
      };
  def.unlink = (page, row, entity, world) => {
    const held = page[TARGET][row];
    if (exclusive) displace(page, row, entity, held, world);
    else for (const target of held.slice()) displace(page, row, entity, target, world);
  };
  if (!exclusive) {
    def.columns = [];
    def.hidden = [TARGET, SLOT, VALUES];
  }

  /** Keys given within a parent follow their entity to another. */
  def.moveScope = (world, entity, parent) => {
    const s = (entity & ID) << 1;
    for (const id of def.scoped)
      if (has(entity, id)) id.replace(id.pages[space.at[s]], space.at[s + 1], entity, world, parent);
  };
  def.checkScope = (world, entity, parent) => {
    for (const id of def.scoped)
      if (has(entity, id)) id.check(world, entity, targetOf(entity, id), parent);
  };
  def.replace = (page, row, entity, world, parent) => {
    const target = page[TARGET][row];
    displace(page, row, entity, target, world);
    place(page, row, entity, { target }, world, parent);
  };
  /** Replaces the target of an entity that has one, or adds another. */
  def.attach = (world, entity, pair) => {
    const s = (entity & ID) << 1;
    const page = def.pages[space.at[s]];
    const row = space.at[s + 1];
    const held = page[TARGET][row];
    const { target } = pair;
    if (exclusive ? held === target : held.includes(target)) return;
    def.check(world, entity, target, scope && targetOf(entity, scope));
    if (def.scoped !== undefined) def.checkScope(world, entity, target);
    if (def.makes) pair = { ...pair, value: make(pair.value) };
    if (exclusive) {
      if (def.heard && def.kind === 'relation') emitPair(world, entity, def, LOSE, held);
      displace(page, row, entity, held, world);
      def.write(page, row, pair);
    }
    place(page, row, entity, pair, world);
    if (def.tracked) stamp(page, row, def.kind === 'relation');
    if (def.heard === 0) return;
    world.queries.recheck(entity, [def], NONE);
    if (exclusive && def.kind !== 'relation') emitPair(world, entity, def, LOSE, held);
    emitPair(world, entity, def, GAIN, target);
    emitPair(world, entity, def, CHANGE, target);
  };
  /** Takes one of several targets. */
  def.detach = (world, entity, target) => {
    const s = (entity & ID) << 1;
    if (def.heard) emitPair(world, entity, def, LOSE, target);
    displace(def.pages[space.at[s]], space.at[s + 1], entity, target, world);
    if (def.heard) world.queries.recheck(entity, [def], NONE);
  };
  return def;
}

export function relation({ store = {}, exclusive = false, autoDestroy = false } = {}) {
  const def = definePairs(store, {
    kind: 'relation',
    exclusive,
    sources: byEntity(),
    autoDestroy: autoDestroy === true ? 'orphan' : autoDestroy,
    check: (world, _, target) => world.expect(target),
  });
  const any = { relation: relate };
  const filtered = new Map();
  function relate(target, value) {
    if (typeof target === 'number') return new Pair(relate, target, value);
    if (target === '*') return any;
    if (target === undefined) throw new Error('Koota: Relation target is undefined');
    const terms = target.parameters ?? [...arguments];
    let kept = filtered.get(terms[0]);
    if (kept === undefined) filtered.set(terms[0], (kept = []));
    for (const pair of kept)
      if (pair.terms.length === terms.length && terms.every((term, i) => same(term, pair.terms[i])))
        return pair;
    const pair = { relation: relate, terms };
    kept.push(pair);
    return pair;
  }
  return finish(def, relate);
}

/** Made for every pair an app writes out, so it is kept small. */
class Pair {
  constructor(relation, target, value) {
    this.relation = relation;
    this.target = target;
    this.value = value;
    this.exact = true;
  }
  [$read](entity, out) {
    return getPair(entity, this, out);
  }
}

/** A key an entity is found by, in the world or within its parent. */
export function identifier({ exclusive = true, scope } = {}) {
  const parents = scope?.[$internal].def;
  if (parents && !parents.exclusive)
    throw new Error('Koota: [IDENTIFIER_SCOPE] A scoping relation must be exclusive.');
  const isTaken = (world, entity, key, parent) =>
    exclusive && def.sources.of(world, key, parent).some((owner) => owner !== entity);
  const def = definePairs(
    {},
    {
      kind: 'identifier',
      exclusive: true,
      scope: parents,
      sources: {
        of: (world, key, parent) => world.keys[def.id]?.get(parents && parent)?.get(key) ?? NONE,
        ensure(world, key, parent) {
          const scopes = (world.keys[def.id] ??= new Map());
          let keys = scopes.get(parents && parent);
          if (keys === undefined) scopes.set(parents && parent, (keys = new Map()));
          let list = keys.get(key);
          if (list === undefined) keys.set(key, (list = []));
          return list;
        },
      },
      isTaken,
      check(world, entity, key, parent) {
        if (isTaken(world, entity, key, parent))
          throw new Error(`Koota: [IDENTIFIER_TAKEN] Another entity has the key ${key}.`);
      },
    }
  );
  if (parents) (parents.scoped ??= []).push(def);
  return finish(def, (key) => {
    if (typeof key !== 'string' && !Number.isFinite(key))
      throw new Error('Koota: Identifier keys must be strings or finite numbers.');
    return new Pair(def.relation, key);
  });
}

/** The term a view of one target's sources asks its query for, whatever the target. */
function finish(def, relate) {
  relate[$internal] = { def, held: { held: def } };
  // An identifier reads as its key, and a relation with no target as nothing.
  relate[$read] = (entity) => (def.kind === 'identifier' ? targetOf(entity, def) : undefined);
  Object.defineProperty(relate, 'id', { value: def.id, enumerable: true });
  def.relation = relate;
  return relate;
}

/** Entity ids are unique across worlds, so one index serves them all. */
function byEntity() {
  const pages = [];
  return {
    of: (_, target) =>
      (isAlive(target) ? pages[(target & ID) >>> 10]?.[target & 1023] : undefined) ?? NONE,
    ensure(_, target) {
      const id = target & ID;
      while (pages.length <= id >>> 10) pages.push(undefined);
      const page = (pages[id >>> 10] ??= Array(1024).fill(undefined));
      return (page[id & 1023] ??= []);
    },
  };
}

export const defOf = (relation) => relation[$internal].def;

/** The target an entity has, or the list of them. */
export function targetsOf(entity, def) {
  const s = (entity & ID) << 1;
  return has(entity, def) ? def.pages[space.at[s]][TARGET][space.at[s + 1]] : NONE;
}

/** The first of them, or undefined. */
export function targetOf(entity, def) {
  const held = targetsOf(entity, def);
  return typeof held === 'object' ? held[0] : held;
}
export const targetFor = (entity, relation) => targetOf(entity, defOf(relation));

export function targetsFor(entity, relation) {
  const held = targetsOf(entity, defOf(relation));
  return typeof held === 'object' ? held.slice() : [held];
}

export function hasPair(entity, pair) {
  const def = defOf(pair.relation);
  if (pair.exact === undefined) return has(entity, def);
  const held = targetsOf(entity, def);
  return typeof held === 'object' ? held.includes(pair.target) : held === pair.target;
}

export function getPair(entity, pair, out) {
  const def = defOf(pair.relation);
  if (def.type === 'tag' || !hasPair(entity, pair)) return undefined;
  const s = (entity & ID) << 1;
  const page = def.pages[space.at[s]];
  const row = space.at[s + 1];
  if (def.exclusive) return out === undefined ? def.read(page, row) : def.fill(page, row, out);
  const held = page[VALUES][row][page[TARGET][row].indexOf(pair.target)];
  return def.type === 'aos' ? held : Object.assign(out ?? {}, held);
}

export function setPair(world, entity, pair, value) {
  const def = defOf(pair.relation);
  const check = () => {
    if (pair.exact && def.kind === 'relation') world.expect(pair.target);
    if (!hasPair(entity, pair))
      throw new Error(
        `Koota: [RELATION_PRESENT] The entity does not have this pair. Entity ${entity}.`
      );
  };
  check();
  if (typeof value === 'function') {
    value = value(getPair(entity, pair));
    check();
  }
  const s = (entity & ID) << 1;
  const page = def.pages[space.at[s]];
  const row = space.at[s + 1];
  if (def.exclusive) def.set(page, row, value);
  else {
    const i = page[TARGET][row].indexOf(pair.target);
    if (def.type === 'aos') page[VALUES][row][i] = value;
    else Object.assign(page[VALUES][row][i], value);
  }
  wrote(world, entity, def, pair.target);
}

/** The sources of a relation's target, as a list the entity holds and can put in order. */
export function ordered(relation) {
  const source = defOf(relation);
  const trait = define(() => undefined, { kind: 'ordered' });
  const def = trait[$internal];
  def.make = (value) => {
    if (value !== undefined) throw new Error('Koota: Ordered traits create their own views.');
    return new OrderedList();
  };
  def.link = (_, _row, entity, list, world) =>
    Object.assign(list, {
      world,
      parent: entity,
      trait,
      relation,
      walker: new Walker(world, null, []),
      held: source.sources.of(world, entity).slice(),
    });
  def.unlink = (page, row) => (page.columns['$:value'][row].parent = undefined);
  const find = (target) => {
    const s = (target & ID) << 1;
    return has(target, def) ? def.pages[space.at[s]].columns['$:value'][space.at[s + 1]] : undefined;
  };
  // A change of members is told once the change that made it is over.
  const changed = (world, target) =>
    def.watched !== 0 && run(world, () => has(target, def) && wrote(world, target, def));
  source.lists.push({
    gained(world, target, entity) {
      const held = find(target)?.held;
      if (held === undefined) return;
      held.push(entity);
      changed(world, target);
    },
    lost(world, target, entity) {
      const held = find(target)?.held;
      const i = held === undefined ? -1 : held.indexOf(entity);
      if (i === -1) return;
      held.splice(i, 1);
      changed(world, target);
    },
  });
  return trait;
}

class OrderedList extends ListView {
  constructor() {
    super(null, null, null, () => this.held);
    this.held = [];
  }
  derive(walker) {
    return new ListView(this.world, null, walker, this.read);
  }
  indexOf(entity) {
    return this.held.indexOf(entity);
  }
  edit(work) {
    if (this.parent === undefined)
      throw new Error('Koota: The ordered view is no longer attached to its owner.');
    run(this.world, () => this.parent !== undefined && isAlive(this.parent) && work());
    return this;
  }
  changed() {
    wrote(this.world, this.parent, this.trait[$internal]);
  }
  add(entity) {
    return this.edit(() => addNow(this.world, entity, [this.relation(this.parent)]));
  }
  remove(entity) {
    const present = this.held.includes(entity);
    this.edit(() => removeNow(this.world, entity, [this.relation(this.parent)]));
    return present;
  }
  insert(entity, index) {
    if (!isAlive(entity))
      throw new Error('Koota: Ordered views require live entities in the same world.');
    return this.add(entity).edit(() => this.place(entity, index));
  }
  moveTo(entity, index) {
    return this.edit(() => this.place(entity, index));
  }
  place(entity, index) {
    const { held } = this;
    const from = held.indexOf(entity);
    if (from === -1) throw new Error('Koota: Entity is not in the ordered view.');
    index = Math.trunc(index) || 0;
    index = index < 0 ? Math.max(0, held.length + index) : Math.min(index, held.length - 1);
    if (from === index) return;
    held.splice(index, 0, held.splice(from, 1)[0]);
    this.changed();
  }
  sort(compare = (a, b) => (a & ID) - (b & ID)) {
    return this.edit(() => (this.held.sort(compare), this.changed()));
  }
  reverse() {
    return this.edit(() => (this.held.reverse(), this.changed()));
  }
  clear() {
    this.edit(() =>
      this.held
        .slice()
        .forEach((entity) => removeNow(this.world, entity, [this.relation(this.parent)]))
    );
  }
}
