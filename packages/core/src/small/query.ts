// @ts-nocheck
import { $internal } from '../internal';
import { ID, put, space } from './space';
import { ADDED, BITS, CHANGED, NEWEST, TARGET, track, trait } from './trait';
import { QUERIES, IsExcluded, callAll, has, heardAt, register } from './world';

/**
 * A query is its terms. Asked about an archetype, a term says that all of its rows pass (true),
 * that none do (false), or gives a filter. A filter is a list of ways to pass, and a way is a
 * list of tests that all hold, each followed by -1 where it has to fail instead. A test is the
 * page of a trait some rows hold, whose bits say which, or a function asked about the rows in
 * question. And, Or and Not are then the same three operators for every kind of term there is.
 */
const holdsTerm = (def) => (archetype) => {
  const page = def.pages[archetype.id];
  if (page === undefined) return false;
  return page[BITS] === null || [[page, 0]];
};

/** No way passes, so of each way some test fails. */
const not = (term) => (archetype) => {
  const found = term(archetype);
  if (typeof found === 'boolean') return !found;
  let ways = [[]];
  for (const way of found)
    ways = ways.flatMap((kept) =>
      way.flatMap((test, i) => (i & 1 ? [] : [[...kept, test, ~way[i + 1]]]))
    );
  return ways;
};

const all = (terms) => (archetype) => {
  let ways = [[]];
  for (const term of terms) {
    const found = term(archetype);
    if (found === false) return false;
    if (found !== true) ways = ways.flatMap((way) => found.map((next) => way.concat(next)));
  }
  return ways[0].length === 0 || ways;
};

const any = (terms) => (archetype) => {
  const ways = [];
  for (const term of terms) {
    const found = term(archetype);
    if (found === true) return true;
    if (found !== false) ways.push(...found);
  }
  return ways.length !== 0 && ways;
};

/** The rows in question of word w that a filter passes. A way is asked about what none before it passed. */
export function pass(filter, w, m) {
  let passed = 0;
  for (let i = 0; i < filter.length; i++) {
    const way = filter[i];
    let k = m & ~passed;
    for (let j = 0; j < way.length; j += 2) {
      const test = way[j];
      k &= (typeof test === 'function' ? test(w, k) : test.bits[w]) ^ way[j + 1];
    }
    passed |= k;
  }
  return passed;
}

/**
 * The rows of a table that its filter passes, a bit each, in a list the entry keeps. With one way
 * to pass, each test runs over all the words before the next does, which is several times faster
 * than going word by word. Nothing comes back when no row holds a trait the way asks for, which
 * is how a rare trait passes by most tables.
 */
export function sift(entry, length) {
  const { filter } = entry;
  const words = (length + 31) >>> 5;
  if (entry.mask.length < words) entry.mask = new Int32Array(words * 2);
  const { mask } = entry;
  for (let w = 0; w < words; w++) mask[w] = wordOf(w, length);
  if (filter.length !== 1) for (let w = 0; w < words; w++) mask[w] = pass(filter, w, mask[w]);
  else
    for (let way = filter[0], j = 0; j < way.length; j += 2) {
      const test = way[j];
      const flip = way[j + 1];
      if (typeof test === 'function')
        for (let w = 0; w < words; w++) mask[w] &= test(w, mask[w]) ^ flip;
      else if (test.held === 0 && flip === 0) return;
      else for (let w = 0, { bits } = test; w < words; w++) mask[w] &= bits[w] ^ flip;
    }
  return mask;
}

/** A test that asks each row in question. */
const rows = (def, test) => (archetype) => {
  const page = def.pages[archetype.id];
  const ask = (w, m) => {
    let passed = 0;
    for (; m !== 0; m &= m - 1) {
      const bit = m & -m;
      if (test(page, (w << 5) + 31 - Math.clz32(bit), archetype)) passed |= bit;
    }
    return passed;
  };
  return [[ask, 0]];
};

/**
 * Passes what was stamped since the query last reported the entity. A table where nothing is
 * left over from the last read is passed by until it is stamped again.
 */
const stamped = (query, def, key) => {
  track(def);
  const asked = rows(
    def,
    (page, row, { entities }) => page[key][row] >= (query.seen[entities[row] & ID] ?? 0)
  );
  return all([
    holdsTerm(def),
    (archetype) => {
      const page = def.pages[archetype.id];
      const ask = asked(archetype)[0][0];
      const test = (w, m) => {
        if (page[NEWEST] < (query.quiet[archetype.id] ?? 0)) return 0;
        m = ask(w, m);
        query.touched |= m;
        return m;
      };
      return [[test, 0]];
    },
  ]);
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
    /** Who is in the query, a bit for each entity id, kept only while somebody follows it. */
    this.members = null;
    this.enters = [0];
    this.exits = [0];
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
    const filter = this.term(archetype);
    const entry = this.byArchetype[archetype.id];
    if (entry !== undefined) entry.filter = filter;
    else if (filter !== false) {
      this.entries.push(
        put(this.byArchetype, archetype.id, { archetype, filter, mask: new Int32Array(0) })
      );
    }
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
    return entry.filter === true || pass(entry.filter, row >>> 5, 1 << row) !== 0;
  }
  get length() {
    let count = 0;
    for (const entry of this.entries) {
      const length = entry.archetype.entities.length;
      if (entry.filter === true) count += length;
      else if (entry.filter !== false)
        for (let w = 0, mask = sift(entry, length); mask && w << 5 < length; w++)
          count += countBits(mask[w]);
    }
    return count;
  }
  get first() {
    for (const { archetype, filter } of this.entries) {
      const { entities } = archetype;
      if (filter === true && entities.length !== 0) return entities[0];
      if (typeof filter !== 'boolean')
        for (let w = 0; w << 5 < entities.length; w++) {
          const m = pass(filter, w, wordOf(w, entities.length));
          if (m !== 0) return entities[(w << 5) + 31 - Math.clz32(m & -m)];
        }
    }
  }
  gather() {
    const list = [];
    for (const entry of this.entries) {
      const { entities } = entry.archetype;
      if (entry.filter === true) for (let i = 0; i < entities.length; i++) list.push(entities[i]);
      else if (entry.filter !== false)
        for (let w = 0, mask = sift(entry, entities.length); mask && w << 5 < entities.length; w++)
          for (let m = mask[w]; m !== 0; m &= m - 1)
            list.push(entities[(w << 5) + 31 - Math.clz32(m & -m)]);
    }
    return list;
  }
  /** What a tracking query has to say. It says so once, and waits for what only matches in part. */
  consume() {
    const list = [];
    this.seen = fit(this.seen, 0);
    const clock = ++space.clock;
    for (const { archetype, filter } of this.entries) {
      if (filter === false) continue;
      const { entities, id } = archetype;
      let left = false;
      for (let w = 0; w << 5 < entities.length; w++) {
        const all = wordOf(w, entities.length);
        this.touched = 0;
        const found = filter === true ? all : pass(filter, w, all);
        if ((this.touched & ~found) !== 0) left = true;
        for (let m = found; m !== 0; m &= m - 1) {
          const entity = entities[(w << 5) + 31 - Math.clz32(m & -m)];
          this.seen[entity & ID] = clock;
          list.push(entity);
        }
      }
      if (!left) put(this.quiet, id, clock);
    }
    // What it just said of an entity no longer counts it in.
    const { members } = this;
    for (let w = 0; members !== null && w < members.length; w++)
      for (let m = members[w]; m !== 0; m &= m - 1) {
        const id = (w << 5) + 31 - Math.clz32(m & -m);
        if (!this.has((space.generations[id] << 24) | id)) members[w] &= ~(m & -m);
      }
    this.result = list;
  }
  follow() {
    if (this.members !== null) return;
    this.members = fit(new Int32Array(0), 5);
    for (const entity of this.gather()) this.members[(entity & ID) >>> 5] |= 1 << entity;
    const { world } = this;
    for (const def of this.reads) {
      const at = heardAt(def, QUERIES);
      (world.heard[at] ?? put(world.heard, at, [])).push(this);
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

/** A list with a number for each entity id there is, or with a bit for each. */
function fit(list, shift) {
  if (list.length << shift >= space.generations.length) return list;
  const grown = new list.constructor(space.generations.length >>> shift);
  grown.set(list);
  return grown;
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
      const from = tolds;
      visit++;
      for (let n = 0; n < adds.length + drops.length; n++) {
        const def = n < adds.length ? adds[n] : drops[n - adds.length];
        const found = world.heard[heardAt(def, QUERIES)];
        if (found === undefined) continue;
        for (let i = 0; i < found.length; i++) {
          const query = found[i];
          if (query.visit === visit) continue;
          query.visit = visit;
          settleMember(
            query,
            entity,
            false,
            query.tracks && adds.some((def) => query.tracked.has(def))
          );
        }
      }
      deliver(world, from);
    },
    /** A spawn and a destroy also reach queries that match without a trait. */
    recheckAll(entity, gone) {
      const { followed } = queries;
      if (followed.length === 0) return;
      const from = tolds;
      for (let i = 0; i < followed.length; i++) settleMember(followed[i], entity, gone);
      deliver(world, from);
    },
  };
  return queries;
}

/** Numbers the changes, so a query that reads several of the traits is asked once. */
let visit = 0;

/**
 * Who came to a followed query or left it, as a list of callbacks, an entity and which it was.
 * The entries stack, since a callback can cause more, so a change makes no list of its own.
 */
const told = [];
let tolds = 0;

function settleMember(query, entity, gone = false, again = false) {
  const now = !gone && query.has(entity);
  const id = entity & ID;
  const was = (query.members[id >>> 5] & (1 << id)) !== 0;
  if (was === now && !(now && again)) return;
  if (was !== now) (query.members = fit(query.members, 5))[id >>> 5] ^= 1 << id;
  const calls = now ? query.enters : query.exits;
  if (calls.length !== 1) {
    told[tolds] = calls;
    told[tolds + 1] = entity;
    told[tolds + 2] = now;
    tolds += 3;
  }
  // Each source of a target that came or went is in question for the queries that name it.
  if (query.dependents !== undefined)
    for (const { def, query: source } of query.dependents)
      for (const holder of def.sources.of(source.world, entity)) settleMember(source, holder);
}

/**
 * Tells who left and then who came. What a callback causes in turn waits until everyone heard of
 * what caused it.
 */
function deliver(world, from) {
  const to = tolds;
  if (to === from) return;
  if (world.depth !== 1) {
    tolds = from;
    world.commands.push(tell, told.slice(from, to), 0, to - from);
    return;
  }
  try {
    tell(world, told, from, to);
  } finally {
    tolds = from;
  }
}

function tell(_, list, from, to) {
  for (let pass = 0; pass < 2; pass++)
    for (let i = from; i < to; i += 3)
      if (list[i + 2] === (pass === 1)) callAll(list[i], list[i + 1]);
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
