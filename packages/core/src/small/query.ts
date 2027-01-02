// @ts-nocheck
import { $internal } from '../internal';
import { ID, put, space } from './space';
import { ADDED, BITS, CHANGED, NEWEST, TARGET, compile, track, trait } from './trait';
import { IsExcluded, has, listen, register } from './world';

/**
 * A query is its terms. Asked about an archetype, a term says that all of its rows pass (true),
 * that none do (false), or writes out a filter. A filter is an expression over the rows still in
 * question, a bit each for 32 rows, that keeps the bits that pass. And, Or and Not are then the
 * same three operators for every kind of term there is.
 */
const holdsTerm = (def) => (archetype, bind) => {
  const page = def.pages[archetype.id];
  if (page === undefined) return false;
  if (page[BITS] === null) return true;
  return Object.assign((m) => `(${m} & ${bind(page)}[${JSON.stringify(BITS)}][w])`, { page });
};

const not = (term) => (archetype, bind) => {
  const found = term(archetype, bind);
  return typeof found === 'boolean' ? !found : (m) => once(m, bind, (m) => `(${m} & ~${found(m)})`);
};

const all = (terms) => (archetype, bind) => {
  const filters = [];
  for (const term of terms) {
    const found = term(archetype, bind);
    if (found === false) return false;
    if (found !== true) filters.push(found);
  }
  return filters.length < 2
    ? (filters[0] ?? true)
    : (m) => filters.reduce((m, filter) => filter(m), m);
};

const any = (terms) => (archetype, bind) => {
  const filters = [];
  for (const term of terms) {
    const found = term(archetype, bind);
    if (found === true) return true;
    if (found !== false) filters.push(found);
  }
  return filters.length < 2
    ? (filters[0] ?? false)
    : (m) => once(m, bind, (m) => `(${filters.map((filter) => filter(m)).join(' | ')})`);
};

/** Names the rows in question for a term that reads them twice. */
function once(m, bind, use) {
  if (/^\w+$/.test(m)) return use(m);
  const held = bind(0);
  return `(${held} = ${m}, ${use(held)})`;
}

/** The filter of an archetype as a function of the number of a word and its rows in question. */
function compileFilter(term, archetype) {
  const bound = [];
  const found = term(archetype, (value) => `b${bound.push(value) - 1}`);
  if (typeof found === 'boolean') return found;
  const body = found('m');
  const filter = compile(
    'b',
    `${bound.map((_, i) => `let b${i} = b[${i}];`).join(' ')} return (w, m) => ${body};`
  )(bound);
  filter.page = found.page;
  return filter;
}

/** A filter that asks each row in question. */
const rows = (def, test) => (archetype, bind) => {
  const page = def.pages[archetype.id];
  const ask = bind((w, m) => {
    let passed = 0;
    for (; m !== 0; m &= m - 1) {
      const bit = m & -m;
      if (test(page, (w << 5) + 31 - Math.clz32(bit), archetype)) passed |= bit;
    }
    return passed;
  });
  return (m) => `${ask}(w, ${m})`;
};

/**
 * Passes what was stamped since the query last reported the entity. A table where nothing is
 * left over from the last read is passed by until it is stamped again.
 */
const stamped = (query, def, key) => {
  track(def);
  const test = rows(
    def,
    (page, row, { entities }) => page[key][row] >= (query.seen[entities[row] & ID] ?? 0)
  );
  const held = holdsTerm(def);
  return (archetype, bind) => {
    const holding = held(archetype, bind);
    if (holding === false) return false;
    const filter = test(archetype, bind);
    const page = bind(def.pages[archetype.id]);
    const at = bind(query);
    return (m) =>
      once(
        holding === true ? m : holding(m),
        bind,
        (m) =>
          `(${page}[${JSON.stringify(NEWEST)}] < (${at}.quiet[${archetype.id}] ?? 0) ? 0 : ${at}.touch(${filter(m)}))`
      );
  };
};

/** The targets a pair in a query accepts. */
function acceptsTarget(query, pair) {
  if (pair.exact !== undefined) return (target) => target === pair.target;
  if (pair.terms === undefined) return;
  const targets = query.world.queries.find(pair.terms);
  query.targets.push({ def: pair.relation[$internal].def, query: targets });
  return (target) => targets.has(target);
}

const pairTerm = (query, pair) => {
  const def = pair.relation[$internal].def;
  const accepts = acceptsTarget(query, pair);
  if (accepts === undefined) return holdsTerm(def);
  return all([
    holdsTerm(def),
    rows(def, (page, row) => {
      const held = page[TARGET][row];
      return typeof held === 'object' ? held.some(accepts) : accepts(held);
    }),
  ]);
};

function compileTerm(query, param) {
  if (typeof param === 'function' || param.held !== undefined) {
    const def = param.held ?? param[$internal].def ?? param[$internal];
    if (def.kind === 'relation' && param.held === undefined)
      throw new Error(
        "Koota: [RELATION_TARGET] A relation in a query needs a target. Call it with '*' to match any target."
      );
    query.reads.add(def);
    return holdsTerm(def);
  }
  if (param.relation !== undefined) {
    query.reads.add(param.relation[$internal].def);
    return pairTerm(query, param);
  }
  const { type, inputs } = param;
  const each = (make = (input) => compileTerm(query, input)) => inputs.map(make);
  switch (type) {
    case 'read':
      return all(each());
    case 'or':
      return inputs.length === 0 ? () => true : any(each());
    case 'not':
      return all(
        each((input) => {
          if (input.type !== 'global') return not(compileTerm(query, input));
          for (const trait of input.inputs) query.gates.push([trait[$internal], false]);
          return () => true;
        })
      );
    case 'global':
      for (const trait of inputs) query.gates.push([trait[$internal], true]);
      return () => true;
    case 'where': {
      const [{ [$internal]: def }, predicate] = inputs;
      query.reads.add(def);
      let record;
      return all([
        holdsTerm(def),
        rows(def, (page, row) => {
          record = record === undefined ? def.read(page, row) : def.fill(page, row, record);
          return predicate(record);
        }),
      ]);
    }
    case 'added':
    case 'changed':
    case 'removed':
      query.tracks = true;
      return all(
        each((input) => {
          const at = (input.relation ?? input)[$internal];
          const def = at.def ?? at;
          const gained = type === 'removed' ? loss(def) : def;
          query.reads.add(gained);
          query.tracked.add(gained);
          const term = stamped(query, gained, type === 'changed' ? CHANGED : ADDED);
          return input.relation ? all([term, pairTerm(query, input)]) : term;
        })
      );
    default:
      return () => true;
  }
}

/** The tag a living entity holds from losing a trait until it gains it back. */
function loss(def) {
  if (def.loss === undefined) {
    def.loss = trait()[$internal];
    def.loss.loose = true;
    space.layout++;
  }
  return def.loss;
}

const mentions = (params, trait) =>
  params.some((param) => param === trait || (param.inputs && mentions(param.inputs, trait)));

export class Query {
  constructor(world, params) {
    this.world = world;
    this.params = params;
    this.reads = new Set();
    this.gates = [];
    this.targets = [];
    this.tracks = false;
    /** The traits whose gains or writes a tracking query reports, again each time. */
    this.tracked = new Set();
    /** The clock a tracking query last reported each entity at, and last finished each table at. */
    this.seen = new Uint32Array(0);
    this.quiet = [];
    this.touched = 0;
    this.result = [];
    /** The archetypes with rows that may pass, and the same by archetype id. */
    this.entries = [];
    this.byArchetype = [];
    /** Who is in the query, kept only while somebody follows it. */
    this.members = null;
    this.enters = [];
    this.exits = [];
    this.visit = 0;
    // A tracking term sees every row, so one that only fails another term is known to be left over.
    const terms = params
      .toSorted((a, b) => isTracking(b) - isTracking(a))
      .map((param) => compileTerm(this, param));
    if (!mentions(params, IsExcluded)) terms.push(not(holdsTerm(IsExcluded[$internal])));
    this.ofWorld =
      params.length !== 0 &&
      this.gates.length !== 0 &&
      params.every((param) => param.type === 'global' || isGate(param));
    this.term = this.ofWorld ? () => false : all(terms);
    for (const def of this.reads) register(world, def);
    for (const archetype of world.archetypes.values()) this.bind(archetype);
  }
  bind(archetype) {
    const filter = compileFilter(this.term, archetype);
    const entry = this.byArchetype[archetype.id];
    if (entry !== undefined) entry.filter = filter;
    else if (filter !== false) {
      this.entries.push(put(this.byArchetype, archetype.id, { archetype, filter }));
    }
  }
  /** Notes rows that were stamped, whether or not the other terms pass them. */
  touch(passed) {
    this.touched |= passed;
    return passed;
  }
  /** The world passes its own terms. */
  get open() {
    const { entity } = this.world;
    return this.gates.every(([def, held]) => entity !== null && has(entity, def) === held);
  }
  has(entity) {
    const s = (entity & ID) << 1;
    const entry = this.byArchetype[space.at[s]];
    if (entry === undefined || entry.filter === false) return false;
    const row = space.at[s + 1];
    if (entry.archetype.entities[row] !== entity) return false;
    return entry.filter === true || entry.filter(row >>> 5, 1 << row) !== 0;
  }
  get length() {
    let count = 0;
    for (const { archetype, filter } of this.entries) {
      const length = archetype.entities.length;
      if (filter === true) count += length;
      else if (filter.page !== undefined) count += filter.page.held;
      else if (filter !== false)
        for (let w = 0; w << 5 < length; w++) count += countBits(filter(w, wordOf(w, length)));
    }
    return count;
  }
  get first() {
    for (const { archetype, filter } of this.entries) {
      const { entities } = archetype;
      if (filter === true && entities.length !== 0) return entities[0];
      if (typeof filter !== 'boolean')
        for (let w = 0; w << 5 < entities.length; w++) {
          const m = filter(w, wordOf(w, entities.length));
          if (m !== 0) return entities[(w << 5) + 31 - Math.clz32(m & -m)];
        }
    }
  }
  gather() {
    const list = [];
    for (const { archetype, filter } of this.entries) {
      const { entities } = archetype;
      if (filter === true) for (let i = 0; i < entities.length; i++) list.push(entities[i]);
      else if (filter !== false)
        for (let w = 0; w << 5 < entities.length; w++)
          for (let m = filter(w, wordOf(w, entities.length)); m !== 0; m &= m - 1)
            list.push(entities[(w << 5) + 31 - Math.clz32(m & -m)]);
    }
    return list;
  }
  /** What a tracking query has to say. It says so once, and waits for what only matches in part. */
  consume() {
    const list = [];
    if (this.seen.length < space.generations.length) {
      const { seen } = this;
      (this.seen = new Uint32Array(space.generations.length)).set(seen);
    }
    const clock = ++space.clock;
    for (const { archetype, filter } of this.entries) {
      if (filter === false) continue;
      const { entities, id } = archetype;
      let left = false;
      for (let w = 0; w << 5 < entities.length; w++) {
        const all = wordOf(w, entities.length);
        this.touched = 0;
        const found = filter === true ? all : filter(w, all);
        if ((this.touched & ~found) !== 0) left = true;
        for (let m = found; m !== 0; m &= m - 1) {
          const entity = entities[(w << 5) + 31 - Math.clz32(m & -m)];
          this.seen[entity & ID] = clock;
          list.push(entity);
        }
      }
      if (!left) put(this.quiet, id, clock);
    }
    if (this.members !== null)
      for (const entity of this.members) if (!this.has(entity)) this.members.delete(entity);
    this.result = list;
  }
  follow() {
    if (this.members !== null) return;
    this.members = new Set(this.gather());
    const { world } = this;
    for (const def of this.reads) {
      listen(world, def).queries.push(this);
      def.heard++;
      if (this.tracks || this.params.some((param) => hasWhere(param))) def.watched++;
    }
    for (const { def, query } of this.targets) {
      query.follow();
      query.dependents ??= [];
      query.dependents.push({ def, query: this });
    }
    world.queries.followed.push(this);
  }
}

const isTracking = ({ type }) => +(type === 'added' || type === 'changed' || type === 'removed');
const isGate = ({ type, inputs }) =>
  (type === 'not' || type === 'read') && inputs.every((input) => input.type === 'global');
const hasWhere = (param) => param.type === 'where' || !!param.inputs?.some?.(hasWhere);

/** The rows a word of a table has. */
export const wordOf = (w, length) => (length - (w << 5) >= 32 ? -1 : (1 << (length & 31)) - 1);

export function countBits(n) {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/**
 * The queries of a world. The same terms find the same query through a tree with one step per
 * term, since a term built from the same inputs is the same object each time.
 */
export function createQueries(world) {
  const queries = {
    list: [],
    followed: [],
    root: new Branch(),
    find(params) {
      let node = queries.root;
      for (const param of params) node = next(node, param);
      if (node.found === undefined)
        queries.list.push((node.found = new Query(world, params.slice())));
      return node.found;
    },
    bind(archetype) {
      for (const query of queries.list) query.bind(archetype);
    },
    unbind({ id }) {
      for (const query of queries.list) {
        query.entries = query.entries.filter(({ archetype }) => archetype.id !== id);
        query.byArchetype[id] = undefined;
        query.quiet[id] = 0;
      }
    },
    /** Counts an entity in or out of the followed queries a change can have moved it between. */
    recheck(entity, adds, drops) {
      const told = [];
      visit++;
      for (let n = 0; n < adds.length + drops.length; n++) {
        const def = n < adds.length ? adds[n] : drops[n - adds.length];
        const found = world.listeners[def.id]?.queries;
        if (found === undefined) continue;
        for (let i = 0; i < found.length; i++) {
          const query = found[i];
          if (query.visit === visit) continue;
          query.visit = visit;
          settleMember(
            query,
            entity,
            told,
            false,
            query.tracks && adds.some((def) => query.tracked.has(def))
          );
        }
      }
      deliver(world, told);
    },
    /** A spawn and a destroy also reach queries that match without a trait. */
    recheckAll(entity, gone) {
      const { followed } = queries;
      if (followed.length === 0) return;
      const told = [];
      for (let i = 0; i < followed.length; i++) settleMember(followed[i], entity, told, gone);
      deliver(world, told);
    },
  };
  return queries;
}

/** Numbers the changes, so a query that reads several of the traits is asked once. */
let visit = 0;

function settleMember(query, entity, told, gone = false, again = false) {
  const now = !gone && query.has(entity);
  const { members } = query;
  if (members.has(entity) === now && !(now && again)) return;
  if (now) members.add(entity);
  else members.delete(entity);
  const calls = now ? query.enters : query.exits;
  if (calls.length !== 0) told.push({ calls, entity, now });
  // Each source of a target that came or went is in question for the queries that name it.
  if (query.dependents !== undefined)
    for (const { def, query: source } of query.dependents)
      for (const holder of def.sources.of(source.world, entity)) settleMember(source, holder, told);
}

/**
 * Tells who left and then who came. What a callback causes in turn waits until everyone heard of
 * what caused it.
 */
function deliver(world, told) {
  if (told.length === 0) return;
  if (world.depth === 1) return tell(world, told);
  world.commands.push(tell, told, undefined, undefined);
}

function tell(_, told) {
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < told.length; i++) {
      const { calls, entity, now } = told[i];
      if (now === (pass === 1))
        for (let j = 0; j < calls.length; j++) if (calls[j].live) calls[j].callback(entity);
    }
}

/** A pair with one target is two steps, its relation and then the target. */
export function next(node, param) {
  return typeof param === 'function' || param.exact === undefined
    ? stepTo(node, param)
    : stepTo(stepTo(node, param.relation), param.target);
}

/** A step in a tree of lists. Most have a few ways on, which are faster to look through in turn. */
export class Branch {
  constructor() {
    this.keys = [];
    this.branches = [];
    /** The way taken last. */
    this.key = this;
    this.branch = undefined;
    this.byKey = undefined;
    /** What the list that ends here stands for. */
    this.found = undefined;
  }
}

export function stepTo(node, key) {
  if (node.key === key) return node.branch;
  node.key = key;
  return (node.branch = findBranch(node, key));
}

function findBranch(node, key) {
  const { keys, byKey } = node;
  if (byKey === undefined) {
    for (let i = 0; i < keys.length; i++) if (keys[i] === key) return node.branches[i];
  } else {
    const known = byKey.get(key);
    if (known !== undefined) return known;
  }
  const branch = new Branch();
  keys.push(key);
  node.branches.push(branch);
  if (byKey !== undefined) byKey.set(key, branch);
  else if (keys.length === 8) node.byKey = new Map(keys.map((kept, i) => [kept, node.branches[i]]));
  return branch;
}

/* Modifiers */

/** Terms of one type are kept with their first input, so an inline term is the same each time. */
function modifier(type, prepare = (inputs) => inputs) {
  const number = modifiers++;
  const empty = { type, inputs: [] };
  return (...inputs) => {
    if (inputs.length === 0) return empty;
    const first = inputs[0];
    const owner =
      typeof first === 'function'
        ? first[$internal]
        : first.exact === undefined
          ? first
          : first.relation[$internal];
    const lists = (owner.within ??= []);
    const list = lists[number] ?? put(lists, number, []);
    for (let i = 0; i < list.length; i++) {
      const other = list[i].given;
      let j = other.length === inputs.length ? inputs.length : -1;
      while (j > 0 && same(other[j - 1], inputs[j - 1])) j--;
      if (j === 0) return list[i];
    }
    const made = { type, given: inputs.slice(), inputs: prepare(inputs) };
    list.push(made);
    return made;
  };
}
let modifiers = 0;

/** Pairs are made anew each time, and stand for the same term when they name the same target. */
export const same = (a, b) =>
  a === b ||
  (typeof a !== 'function' &&
    typeof b !== 'function' &&
    a.exact !== undefined &&
    a.relation === b.relation &&
    a.target === b.target);

/** An Or inside an Or lists its own alternatives. */
const flatten = (inputs) => inputs.flatMap((input) => (input.type === 'or' ? input.inputs : [input]));

export const Not = modifier('not');
export const Or = modifier('or', flatten);
export const Read = modifier('read');
export const Global = modifier('global');
export const Where = modifier('where');
export const Self = { type: 'self' };
export const Index = { type: 'index' };
export const Row = { type: 'row' };
export const ArchetypeTerm = { type: 'archetype' };
export const createAdded = () => modifier('added');
export const createChanged = () => modifier('changed');
export const createRemoved = () => modifier('removed');

export const query = (...parameters) => ({ parameters });
