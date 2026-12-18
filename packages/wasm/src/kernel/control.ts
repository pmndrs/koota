/**
 * The engine of the Rust core written in TS, as a control for the benches. It has the same design,
 * the same memory layout and the same entry points, so the binding in `index.ts` runs on either.
 * What differs between the two in a bench is the language the engine runs in.
 *
 * Memory is one buffer read through typed views. Lists are an address, a length and a capacity
 * in the buffer, as in the module. Entities are signed 32 bit numbers, as the module returns them.
 *
 * The build splices the helpers marked inline into their callers, as Koota's own build does for
 * its hot paths. V8 has a budget for what it inlines into one function, and an add or a destroy
 * spends it before it reaches the query lists.
 */

import type { Engine, Host } from './index.ts';

const ID_MASK = 0xffffff;
const PAGE = 1024;
const NONE = -1;

const ADD = 0;
const REMOVE = 1;
const CHANGE = 2;
const DESTROY = 3;
const SPAWN = 4;
const ENTER = 5;
const EXIT = 6;

/** The trait every query excludes. The world's own entity holds it. */
const EXCLUDED = 0;

type TraitInfo = {
  id: number;
  fields: number;
  defaults: number;
  masks: number;
  bit: number;
  stores: number;
  version: number;
  sparse: boolean;
  stamps: Float64Array[];
  readers: Query[];
  subscribers: number[];
};

type Table = {
  at: number;
  id: number;
  shape: Int32Array;
  edges: Table[];
  columns: TraitInfo[];
};

type Query = {
  at: number;
  index: number;
  enter: number;
  exit: number;
  before: boolean;
  all: TraitInfo[];
  none: TraitInfo[];
  any: TraitInfo[];
  tracked: [number, TraitInfo][];
  born: number;
  seen: Float64Array[];
  dirty: Uint32Array[];
};

type World = {
  index: number;
  // The header, as indices into the views.
  defer: number;
  unsettled: number;
  revision: number;
  entities: number;
  alive: number;
  scratch: number;
  values: number;
  observed: number;
  versions: number;
  stores: number;
  locations: number;
  rowsRevision: number;
  masks: number;
  header: number;
  free: number[];
  /** The pages of ids the world has leased, the one fresh ids come from and the next in it. */
  owned: number[];
  page: number;
  cursor: number;
  words: number;
  sparse: Int32Array;
  spawnShape: Int32Array;
  traits: TraitInfo[];
  queries: Query[];
  watched: Query[];
  tables: Table[];
  byShape: Map<string, Table>;
  spawnTraits: number[];
  clock: number;
  commands: Int32Array;
  commandCount: number;
  commandValues: Float64Array;
  commandValueCount: number;
  events: Int32Array;
  eventCount: number;
  delivering: boolean;
  worldEntity: number;
  spawnSubscribers: number;
  destroySubscribers: number;
};

const HEADER_BYTES = 20912;

export function createEngine(host: Host): Engine {
  const buffer = new ArrayBuffer(256 << 20);
  const u8 = new Uint8Array(buffer);
  const m = new Int32Array(buffer);
  const f64 = new Float64Array(buffer);

  let top = 64;
  let blocks = new Map<number, number[]>();
  let worlds: (World | undefined)[] = [undefined];
  /** The world that owns each page of ids. */
  let owners: (World | undefined)[] = [];
  /** Per page, where each id's position in its world's entity list starts, in the word view. */
  let positions: number[] = [];
  /** Per page, where each id's generation starts, in the byte view. A page keeps it across owners. */
  let generations: number[] = [];
  let freePages: number[] = [];

  /** A zeroed block. Blocks given back are reused by size. */
  function allocate(bytes: number): number {
    const size = (bytes + 15) & ~15;
    const reused = blocks.get(size);
    if (reused !== undefined && reused.length > 0) {
      const address = reused.pop()!;
      u8.fill(0, address, address + size);
      return address;
    }
    const address = top;
    top += size;
    if (top > buffer.byteLength) throw new Error('Koota: the control engine is out of memory.');
    return address;
  }

  function release(address: number, bytes: number) {
    if (address === 0) return;
    const size = (bytes + 15) & ~15;
    let list = blocks.get(size);
    if (list === undefined) blocks.set(size, (list = []));
    list.push(address);
  }

  function growList(list: number) {
    const length = m[list + 1];
    const size = Math.max(m[list + 2] * 2, 16);
    const address = allocate(size * 4);
    if (m[list] !== 0) {
      m.copyWithin(address >> 2, m[list] >> 2, (m[list] >> 2) + length);
      release(m[list], m[list + 2] * 4);
    }
    m[list] = address;
    m[list + 2] = size;
  }

  /* @inline */ function push(list: number, value: number) {
    const length = m[list + 1];
    if (length === m[list + 2]) growList(list);
    m[(m[list] >> 2) + length] = value;
    m[list + 1] = length + 1;
  }

  function extend(list: number, length: number) {
    while (m[list + 1] < length) push(list, 0);
  }

  function freeList(list: number) {
    release(m[list], m[list + 2] * 4);
  }

  function cover(query: Query, page: number) {
    if (!query.tracked.length) return;
    query.seen[page] = new Float64Array(PAGE);
    query.dirty[page] = new Uint32Array(2);
  }

  /** Leases another page of ids and covers it everywhere the world indexes by id. */
  function lease(w: World) {
    let page: number;
    if (freePages.length > 0) page = freePages.pop()!;
    else {
      page = positions.length;
      if (page >= 1 << 14) throw new Error('Koota: every page of entity ids is in use.');
      positions.push(allocate(PAGE * 4) >> 2);
      generations.push(allocate(PAGE));
      owners.push(undefined);
    }
    owners[page] = w;
    host.own(page, w.index);
    w.owned.push(page);
    w.page = page;
    w.cursor = 0;
    for (let word = 0; word < w.words; word++) {
      if (!w.sparse[word]) continue;
      const pages = w.masks + word * 3;
      extend(pages, page + 1);
      m[(m[pages] >> 2) + page] = allocate(PAGE * 4);
    }
    extend(w.locations, page + 1);
    m[(m[w.locations] >> 2) + page] = allocate(PAGE * 8);
    for (const info of w.traits)
      if (info.stamps.length) info.stamps[page] = new Float64Array(PAGE * 2);
    for (const query of w.queries) cover(query, page);
  }

  function registerTrait(w: World, fields: number, sparse: number): number {
    const id = w.traits.length;
    if (id >= 1024) throw new Error('Koota: too many traits.');
    w.words = (id >>> 5) + 1;
    if (sparse && !w.sparse[id >>> 5]) {
      w.sparse[id >>> 5] = 1;
      const pages = w.masks + (id >>> 5) * 3;
      for (const page of w.owned) {
        extend(pages, page + 1);
        m[(m[pages] >> 2) + page] = allocate(PAGE * 4);
      }
    }
    w.traits.push({
      id,
      fields,
      sparse: !!sparse,
      defaults: allocate(Math.max(fields, 1) * 8) >> 3,
      masks: w.masks + (id >> 5) * 3,
      bit: 1 << (id & 31),
      stores: w.stores + id * 3,
      version: w.versions + id,
      readers: [],
      stamps: [],
      subscribers: [0, 0, 0],
    });
    return id;
  }

  /** Where the membership word of an entity id starts, given the list of the word's pages. */
  /* @inline */ function wordAt(masks: number, id: number): number {
    return (m[(m[masks] >> 2) + (id >>> 10)] >> 2) + (id & 1023);
  }

  /** The entity must belong to a page the world owns, as one found through the page does. */
  /* @inline */ function isAlive(w: World, entity: number): boolean {
    const id = entity & ID_MASK;
    const at = m[positions[id >>> 10] + (id & 1023)];
    return at >= 0 && at < m[w.alive] && m[(m[w.entities] >> 2) + at] === entity;
  }

  function location(w: World, id: number) {
    return (m[(m[w.locations] >> 2) + (id >>> 10)] >> 2) + ((id & 1023) << 1);
  }

  function held(w: World, id: number, info: TraitInfo) {
    if (!info.sparse) return (m[(m[location(w, id)] >> 2) + 5 + (info.id >>> 5)] & info.bit) !== 0;
    return (m[wordAt(info.masks, id)] & info.bit) !== 0;
  }

  function matches(w: World, query: Query, id: number): boolean {
    for (const info of query.all) if (!held(w, id, info)) return false;
    for (const info of query.none) if (held(w, id, info)) return false;
    for (const info of query.any) if (held(w, id, info)) return true;
    return !query.any.length;
  }

  function ready(query: Query, id: number): boolean {
    if (!query.tracked.length) return true;
    const page = id >>> 10,
      slot = id & 1023;
    const since = query.seen[page][slot] || query.born;
    for (const [kind, info] of query.tracked) {
      if (info.stamps[page][slot * 2 + (kind === ADD ? 0 : 1)] <= since) return false;
    }
    return true;
  }

  function watch(w: World, entity: number, before: boolean, alive: boolean) {
    const id = entity & ID_MASK;
    for (const query of w.watched) {
      const current = alive && matches(w, query, id) && ready(query, id);
      if (before) query.before = current;
      else if (query.before !== current && (current ? query.enter : query.exit)) {
        queue(w, current ? ENTER : EXIT, entity, query.index);
      }
    }
  }

  function queue(w: World, kind: number, entity: number, target: number) {
    if (w.eventCount + 3 > w.events.length) {
      const grown = new Int32Array(w.events.length * 2);
      grown.set(w.events);
      w.events = grown;
    }
    w.events[w.eventCount] = kind;
    w.events[w.eventCount + 1] = entity;
    w.events[w.eventCount + 2] = target;
    w.eventCount += 3;
  }

  function bind(query: Query, table: Table) {
    const holds = (info: TraitInfo) => (table.shape[info.id >>> 5] & info.bit) !== 0;
    const possible = (info: TraitInfo) => info.sparse || holds(info);
    if (
      query.all.every(possible) &&
      !query.none.some(holds) &&
      (!query.any.length || query.any.some(possible))
    ) {
      push(query.at, table.at << 2);
    }
  }

  function tableFor(w: World, shape: Int32Array) {
    let n = w.words;
    while (n && !shape[n - 1]) n--;
    const key = n <= 1 ? String(shape[0]) : shape.subarray(0, n).join(',');
    let table = w.byShape.get(key);
    if (table) return table;
    const at = allocate(148) >> 2;
    m.set(shape, at + 5);
    const columns = w.traits.filter((info) => info.fields && shape[info.id >>> 5] & info.bit);
    table = { at, id: w.tables.length, shape: m.subarray(at + 5, at + 37), columns, edges: [] };
    m[at + 3] = table.id;
    for (const query of w.queries) bind(query, table);
    w.tables.push(table);
    w.byShape.set(key, table);
    return table;
  }

  function column(info: TraitInfo, key: number) {
    return m[(m[info.stores] >> 2) + key] >> 3;
  }

  function append(table: Table, entity: number) {
    const at = table.at;
    const row = m[at + 1],
      old = m[at + 2];
    push(at, entity);
    const stride = m[at + 2];
    if (stride !== old) {
      for (const info of table.columns) {
        const address = allocate(info.fields * stride * 8);
        extend(info.stores, table.id + 1);
        if (old) {
          const from = column(info, table.id);
          for (let field = 0; field < info.fields; field++) {
            f64.copyWithin(
              (address >> 3) + field * stride,
              from + field * old,
              from + (field + 1) * old
            );
          }
          release(from << 3, info.fields * old * 8);
        }
        m[(m[info.stores] >> 2) + table.id] = address;
      }
    }
    m[at + 4]++;
    return row;
  }

  function detach(w: World, loc: number) {
    const at = m[loc] >> 2,
      row = m[loc + 1];
    const table = w.tables[m[at + 3]];
    const base = m[at] >> 2,
      last = --m[at + 1];
    if (last !== row) {
      const moved = m[base + last];
      m[base + row] = moved;
      m[location(w, moved & ID_MASK) + 1] = row;
      for (const info of table.columns) {
        let start = column(info, table.id);
        for (let f = 0; f < info.fields; f++, start += m[at + 2])
          f64[start + row] = f64[start + last];
      }
    }
    m[loc] = 0;
    m[at + 4]++;
    m[w.rowsRevision]++;
  }

  function place(w: World, entity: number, target: Table) {
    const loc = location(w, entity & ID_MASK);
    const source = m[loc] >> 2;
    const row = append(target, entity);
    if (source) {
      const old = w.tables[m[source + 3]];
      for (const info of target.columns) {
        if (!(old.shape[info.id >>> 5] & info.bit)) continue;
        const from = column(info, old.id) + m[loc + 1];
        const to = column(info, target.id) + row;
        for (let f = 0; f < info.fields; f++)
          f64[to + f * m[target.at + 2]] = f64[from + f * m[source + 2]];
      }
      detach(w, loc);
    }
    m[loc] = target.at << 2;
    m[loc + 1] = row;
    m[w.rowsRevision]++;
  }

  function initialize(w: World, id: number, info: TraitInfo, values: number) {
    if (!info.fields) return;
    const loc = location(w, id);
    const table = m[loc] >> 2;
    const key = info.sparse ? id >>> 10 : m[table + 3];
    const row = info.sparse ? id & 1023 : m[loc + 1];
    const stride = info.sparse ? PAGE : m[table + 2];
    if (info.sparse) {
      extend(info.stores, key + 1);
      if (!column(info, key)) m[(m[info.stores] >> 2) + key] = allocate(info.fields * PAGE * 8);
    }
    const dest = column(info, key) + row;
    const source = values === NONE ? info.defaults : values;
    for (let i = 0; i < info.fields; i++) f64[dest + i * stride] = f64[source + i];
  }

  function touch(query: Query, id: number) {
    query.dirty[id >>> 10][(id >>> 9) & 1] |= 1 << ((id >>> 4) & 31);
  }

  function notify(w: World, entity: number, info: TraitInfo, kind: number) {
    const id = entity & ID_MASK;
    m[info.version]++;
    if (info.stamps.length) {
      const stamps = info.stamps[id >>> 10],
        offset = (id & 1023) * 2;
      if (kind === ADD) stamps[offset] = w.clock;
      if (kind === ADD || kind === CHANGE) stamps[offset + 1] = w.clock;
    }
    for (const query of info.readers) touch(query, id);
    if (info.subscribers[kind]) queue(w, kind, entity, info.id);
  }

  /** The next id of the current page, with the generation the page has for it. */
  /* @inline */ function fresh(w: World): number {
    if (w.page === NONE || w.cursor === PAGE) lease(w);
    const offset = w.cursor++;
    return (u8[generations[w.page] + offset] << 24) | (w.page << 10) | offset;
  }

  function publish(w: World, entity: number, count: number) {
    const id = entity & ID_MASK;
    watch(w, entity, true, false);
    const shape = w.spawnShape;
    shape.fill(0, 0, w.words);
    for (let i = 0; i < count; i++) {
      const info = w.traits[m[w.scratch + i] & 0x7fffffff];
      if (!info.sparse) shape[info.id >>> 5] |= info.bit;
    }
    place(w, entity, tableFor(w, shape));
    m[positions[id >>> 10] + (id & 1023)] = m[w.alive]++;
    push(w.entities, entity);
    let cursor = w.values;
    for (let i = 0; i < count; i++) {
      const listed = m[w.scratch + i];
      const info = w.traits[listed & 0x7fffffff];
      const values = listed < 0 ? cursor : NONE;
      if (listed < 0) cursor += info.fields;
      if (info.sparse) m[wordAt(info.masks, id)] |= info.bit;
      initialize(w, id, info, values);
      notify(w, entity, info, ADD);
    }
    watch(w, entity, false, true);
    if (w.spawnSubscribers) queue(w, SPAWN, entity, 0);
  }

  function spawnEntity(w: World, count: number) {
    const entity = w.free.pop() ?? fresh(w);
    if (m[w.defer] === 0) {
      m[w.defer] = 1;
      publish(w, entity, count);
      endRoot(w);
    } else {
      const start = w.spawnTraits.length;
      w.spawnTraits.push(count, 0);
      let fields = 0;
      for (let i = 0; i < count; i++) {
        const listed = m[w.scratch + i];
        w.spawnTraits.push(listed);
        if (listed < 0) fields += w.traits[listed & 0x7fffffff].fields;
      }
      w.spawnTraits[start + 1] = fields;
      defer(w, SPAWN, entity, start, w.values);
    }
    return entity;
  }

  function toggle(w: World, entity: number, trait: number, kind: number, values: number) {
    const id = entity & ID_MASK,
      info = w.traits[trait];
    if (!isAlive(w, entity) || held(w, id, info) === (kind === ADD)) return;
    watch(w, entity, true, true);
    if (!info.sparse) {
      const source = w.tables[m[(m[location(w, id)] >> 2) + 3]];
      let target = source.edges[trait];
      if (!target) {
        const shape = source.shape.slice();
        shape[trait >>> 5] ^= info.bit;
        target = tableFor(w, shape);
        source.edges[trait] = target;
        target.edges[trait] = source;
      }
      place(w, entity, target);
    } else {
      m[wordAt(info.masks, id)] ^= info.bit;
      m[w.rowsRevision]++;
    }
    if (kind === ADD) initialize(w, id, info, values);
    notify(w, entity, info, kind);
    watch(w, entity, false, true);
  }

  function applyDestroy(w: World, entity: number) {
    if (!isAlive(w, entity)) return;
    const id = entity & ID_MASK;
    watch(w, entity, true, true);
    if (w.destroySubscribers && entity !== w.worldEntity) queue(w, DESTROY, entity, 0);
    const table = m[location(w, id)] >> 2;
    for (let word = 0; word < w.words; word++) {
      let bits = m[table + 5 + word];
      if (w.sparse[word]) {
        const at = wordAt(w.masks + word * 3, id);
        bits |= m[at];
        m[at] = 0;
      }
      while (bits) {
        const t = word * 32 + 31 - Math.clz32(bits & -bits);
        bits &= bits - 1;
        const info = w.traits[t];
        m[info.version]++;
        if (info.subscribers[REMOVE]) queue(w, REMOVE, entity, t);
      }
    }
    watch(w, entity, false, false);
    detach(w, location(w, id));
    const pos = positions[id >>> 10] + (id & 1023),
      at = m[pos];
    const base = m[w.entities] >> 2;
    const moved = m[base + --m[w.alive]];
    m[w.entities + 1]--;
    if (at !== m[w.alive]) {
      m[base + at] = moved;
      const mid = moved & ID_MASK;
      m[positions[mid >>> 10] + (mid & 1023)] = at;
    }
    m[pos] = NONE;
    const gen = generations[id >>> 10] + (id & 1023);
    u8[gen]++;
    w.free.push((u8[gen] << 24) | id);
  }

  function applyChange(w: World, entity: number, trait: number) {
    const info = w.traits[trait];
    if (!isAlive(w, entity) || !held(w, entity & ID_MASK, info)) return;
    watch(w, entity, true, true);
    notify(w, entity, info, CHANGE);
    watch(w, entity, false, true);
  }

  /** Appends a structural change to the command log, with a copy of its values. */
  function defer(w: World, kind: number, entity: number, trait: number, values: number) {
    let start = NONE;
    if (values !== NONE) {
      const fields = kind === SPAWN ? w.spawnTraits[trait + 1] : w.traits[trait].fields;
      if (w.commandValueCount + fields > w.commandValues.length) {
        const grown = new Float64Array(w.commandValues.length * 2);
        grown.set(w.commandValues);
        w.commandValues = grown;
      }
      start = w.commandValueCount;
      for (let field = 0; field < fields; field++) {
        w.commandValues[start + field] = f64[values + field];
      }
      w.commandValueCount += fields;
    }
    if (w.commandCount + 4 > w.commands.length) {
      const grown = new Int32Array(w.commands.length * 2);
      grown.set(w.commands);
      w.commands = grown;
    }
    const commands = w.commands;
    const at = w.commandCount;
    commands[at] = kind;
    commands[at + 1] = entity;
    commands[at + 2] = trait;
    commands[at + 3] = start;
    w.commandCount = at + 4;
    m[w.unsettled] = 1;
  }

  /** Applies the command that starts at `head`. A command for a dead entity does nothing. */
  function applyCommand(w: World, head: number) {
    const kind = w.commands[head];
    const entity = w.commands[head + 1];
    const trait = w.commands[head + 2];
    const start = w.commands[head + 3];
    if (kind === SPAWN) {
      const count = w.spawnTraits[trait],
        fields = w.spawnTraits[trait + 1];
      for (let i = 0; i < count; i++) m[w.scratch + i] = w.spawnTraits[trait + 2 + i];
      for (let i = 0; i < fields; i++) f64[w.values + i] = w.commandValues[start + i];
      publish(w, entity, count);
    } else if (kind === ADD) {
      let values = NONE;
      if (start !== NONE) {
        // The values go back through the header, where an add reads them.
        const fields = w.traits[trait].fields;
        for (let field = 0; field < fields; field++) {
          f64[w.values + field] = w.commandValues[start + field];
        }
        values = w.values;
      }
      toggle(w, entity, trait, ADD, values);
    } else if (kind === REMOVE) toggle(w, entity, trait, REMOVE, NONE);
    else applyDestroy(w, entity);
  }

  /** Hands queued events to the host in order. One that arrives meanwhile joins the same pass. */
  function deliver(w: World) {
    if (w.delivering) return;
    w.delivering = true;
    for (let head = 0; head < w.eventCount; head += 3) {
      host.emit(w.index, w.events[head], w.events[head + 1], w.events[head + 2]);
    }
    w.eventCount = 0;
    w.delivering = false;
  }

  /** Applies the command log in call order. Subscribers append to it while it runs. */
  function settle(w: World) {
    m[w.defer]++;
    for (let head = 0; head < w.commandCount; head += 4) {
      applyCommand(w, head);
      if (w.eventCount !== 0) deliver(w);
    }
    w.spawnTraits.length = 0;
    w.commandCount = 0;
    w.commandValueCount = 0;
    m[w.unsettled] = 0;
    m[w.defer]--;
  }

  /* @inline */ function endDefer(w: World) {
    if (w.eventCount !== 0) deliver(w);
    if (--m[w.defer] === 0) {
      if (m[w.unsettled] !== 0) settle(w);
    }
  }

  /** Ends the scope of an operation that found none open. */
  /* @inline */ function endRoot(w: World) {
    if (w.eventCount !== 0) deliver(w);
    m[w.defer] = 0;
    if (m[w.unsettled] !== 0) settle(w);
  }

  function add(entity: number, trait: number, staged: boolean) {
    const w = owners[(entity & ID_MASK) >>> 10];
    if (w === undefined) return;
    const values = staged ? w.values : NONE;
    if (m[w.defer] !== 0) {
      defer(w, ADD, entity, trait, values);
      return;
    }
    m[w.defer] = 1;
    toggle(w, entity, trait, ADD, values);
    endRoot(w);
  }

  function createQuery(
    w: World,
    all: number[],
    none: number[],
    any: number[],
    groups: [number, number[]][]
  ) {
    const at = allocate(28) >> 2;
    const get = (id: number) => w.traits[id];
    const query: Query = {
      at,
      index: w.queries.length,
      enter: 0,
      exit: 0,
      before: false,
      all: all.map(get),
      none: none.map(get),
      any: any.map(get),
      tracked: [],
      born: w.clock,
      seen: [],
      dirty: [],
    };
    if (!all.includes(EXCLUDED)) query.none.push(get(EXCLUDED));
    for (const [kind, terms] of groups) {
      for (const t of terms) {
        const info = get(t);
        query.all.push(info);
        query.tracked.push([kind, info]);
        if (!info.stamps.length) {
          for (const page of w.owned) info.stamps[page] = new Float64Array(PAGE * 2);
          for (let i = 0; i < m[w.alive]; i++) {
            const id = m[(m[w.entities] >> 2) + i] & ID_MASK;
            if (held(w, id, info)) {
              const slot = (id & 1023) * 2;
              info.stamps[id >>> 10][slot] = info.stamps[id >>> 10][slot + 1] = 2;
            }
          }
        }
        if (kind === CHANGE) {
          u8[w.observed + t]++;
          m[w.revision]++;
        }
      }
    }
    const named = new Set([...query.all, ...query.none, ...query.any]);
    m[at + 6] = +(!!groups.length || [...named].some((info) => info.sparse));
    for (const table of w.tables) bind(query, table);
    if (groups.length) {
      for (const info of named) info.readers.push(query);
      for (const page of w.owned) cover(query, page);
      for (let i = 0; i < m[w.alive]; i++) {
        const id = m[(m[w.entities] >> 2) + i] & ID_MASK;
        if (matches(w, query, id)) {
          query.seen[id >>> 10][id & 1023] = 1;
          touch(query, id);
        }
      }
      w.clock++;
    }
    w.queries.push(query);
    return query.index;
  }

  function consume(w: World, index: number) {
    const q = w.queries[index],
      shown = q.at + 3;
    m[shown + 1] = 0;
    let changed = 0;
    for (const page of w.owned) {
      const dirty = q.dirty[page];
      if (!dirty) continue;
      for (let bits of dirty)
        while (bits) {
          bits &= bits - 1;
          changed++;
        }
    }
    if (q.tracked.length && !changed) return;
    const n = m[q.at + 1],
      base = m[q.at] >> 2;
    let count = 0;
    for (let i = 0; i < n; i++) count += m[(m[base + i] >> 2) + 1];
    if (q.tracked.length && changed * 64 < count) {
      for (let p = 0; p < q.dirty.length; p++) {
        const dirty = q.dirty[p];
        if (!dirty) continue;
        for (let side = 0; side < 2; side++) {
          let bits = dirty[side];
          while (bits) {
            const start = (p << 10) + (side << 9) + ((31 - Math.clz32(bits & -bits)) << 4);
            bits &= bits - 1;
            for (let id = start; id < start + 16; id++) {
              const loc = location(w, id),
                table = m[loc] >> 2;
              if (table && ready(q, id) && matches(w, q, id))
                push(shown, m[(m[table] >> 2) + m[loc + 1]]);
            }
          }
        }
      }
      if (q.tracked.length > 1 && m[shown + 1] > 1) {
        const start = m[shown] >> 2;
        m.subarray(start, start + m[shown + 1]).sort((a, b) => {
          const x = location(w, a & ID_MASK),
            y = location(w, b & ID_MASK);
          return m[(m[x] >> 2) + 3] - m[(m[y] >> 2) + 3] || m[x + 1] - m[y + 1];
        });
      }
    } else {
      for (let i = 0; i < n; i++) {
        const table = m[base + i] >> 2,
          rows = m[table + 1],
          entities = m[table] >> 2;
        for (let row = 0; row < rows; row++) {
          const entity = m[entities + row],
            id = entity & ID_MASK;
          if (ready(q, id) && matches(w, q, id)) push(shown, entity);
        }
      }
    }
    if (!q.tracked.length) return;
    for (const page of w.owned) q.dirty[page].fill(0);
    for (let i = 0; i < m[shown + 1]; i++) {
      const id = m[(m[shown] >> 2) + i] & ID_MASK;
      q.seen[id >>> 10][id & 1023] = w.clock;
    }
    w.clock++;
  }

  function createWorld(): number {
    let index = 1;
    while (worlds[index] !== undefined) index++;
    if (index > 255) throw new Error('Koota: too many worlds.');
    const header = allocate(HEADER_BYTES);
    const w: World = {
      index,
      defer: header >> 2,
      unsettled: (header >> 2) + 1,
      revision: (header >> 2) + 2,
      entities: (header + 16) >> 2,
      alive: (header + 28) >> 2,
      scratch: (header + 32) >> 2,
      values: (header + 1056) >> 3,
      observed: header + 3104,
      versions: (header + 4128) >> 2,
      stores: (header + 8224) >> 2,
      locations: (header + 20896) >> 2,
      rowsRevision: (header + 20908) >> 2,
      masks: (header + 20512) >> 2,
      header,
      free: [],
      owned: [],
      page: NONE,
      cursor: 0,
      words: 0,
      sparse: new Int32Array(32),
      spawnShape: new Int32Array(32),
      traits: [],
      queries: [],
      watched: [],
      tables: [],
      byShape: new Map(),
      clock: 2,
      spawnTraits: [],
      commands: new Int32Array(1024),
      commandCount: 0,
      commandValues: new Float64Array(1024),
      commandValueCount: 0,
      events: new Int32Array(1024),
      eventCount: 0,
      delivering: false,
      worldEntity: NONE,
      spawnSubscribers: 0,
      destroySubscribers: 0,
    };
    m[(header >> 2) + 3] = index;
    worlds[index] = w;
    registerTrait(w, 0, 0);
    m[w.scratch] = EXCLUDED;
    w.worldEntity = spawnEntity(w, 1);
    return header;
  }

  /** Gives back the world's pages of ids and its memory. */
  function destroyWorld(index: number) {
    const w = worlds[index];
    if (w === undefined) return;
    worlds[index] = undefined;
    for (const page of w.owned) {
      // Every handle into the page goes stale before another world can lease it.
      for (let offset = 0; offset < PAGE; offset++) u8[generations[page] + offset]++;
      owners[page] = undefined;
      host.own(page, 0);
      freePages.push(page);
    }
    for (let word = 0; word < w.words; word++) {
      if (!w.sparse[word]) continue;
      const pages = w.masks + word * 3;
      for (let i = 0; i < m[pages + 1]; i++) release(m[(m[pages] >> 2) + i], PAGE * 4);
      freeList(pages);
    }
    for (const page of w.owned) release(m[(m[w.locations] >> 2) + page], PAGE * 8);
    freeList(w.locations);
    for (const table of w.tables) {
      for (const info of table.columns)
        release(column(info, table.id) << 3, info.fields * m[table.at + 2] * 8);
      freeList(table.at);
      release(table.at << 2, 148);
    }
    for (const info of w.traits) {
      if (info.sparse)
        for (let i = 0; i < m[info.stores + 1]; i++)
          release(column(info, i) << 3, info.fields * PAGE * 8);
      freeList(info.stores);
      release(info.defaults << 3, Math.max(info.fields, 1) * 8);
    }
    for (const query of w.queries) {
      freeList(query.at);
      freeList(query.at + 3);
      release(query.at << 2, 28);
    }
    freeList(w.entities);
    release(w.header, HEADER_BYTES);
  }

  return {
    memory: { buffer },
    /** Ends every world. Every address handed out before is invalid afterwards. */
    k_reset() {
      u8.fill(0, 0, top);
      top = 64;
      blocks = new Map();
      worlds = [undefined];
      owners = [];
      positions = [];
      generations = [];
      freePages = [];
      return 0;
    },
    k_world_create: createWorld,
    k_world_destroy: destroyWorld,
    k_world_entity: (world) => worlds[world]!.worldEntity,
    k_trait: (world, fields, sparse) => registerTrait(worlds[world]!, fields, sparse),
    k_defaults: (world, trait) => worlds[world]!.traits[trait].defaults << 3,
    k_spawn(world, count) {
      const w = worlds[world]!;
      return spawnEntity(w, count);
    },
    k_add(entity, trait) {
      add(entity, trait, false);
    },
    k_add_values(entity, trait) {
      add(entity, trait, true);
    },
    k_remove(entity, trait) {
      const w = owners[(entity & ID_MASK) >>> 10];
      if (w === undefined) return;
      if (m[w.defer] !== 0) {
        defer(w, REMOVE, entity, trait, NONE);
        return;
      }
      m[w.defer] = 1;
      toggle(w, entity, trait, REMOVE, NONE);
      endRoot(w);
    },
    k_destroy(entity) {
      const w = owners[(entity & ID_MASK) >>> 10];
      if (w === undefined) return;
      if (m[w.defer] !== 0) {
        defer(w, DESTROY, entity, 0, NONE);
        return;
      }
      m[w.defer] = 1;
      applyDestroy(w, entity);
      endRoot(w);
    },
    k_alive(entity) {
      const w = owners[(entity & ID_MASK) >>> 10];
      return w !== undefined && isAlive(w, entity) ? 1 : 0;
    },
    k_changed(entity, trait) {
      const w = owners[(entity & ID_MASK) >>> 10];
      if (w === undefined) return;
      m[w.defer]++;
      applyChange(w, entity, trait);
      endDefer(w);
    },
    k_settle: (world) => settle(worlds[world]!),
    /**
     * Reads the scratch: required traits, excluded traits, Or traits, then kind, length and traits
     * per group.
     */
    k_query(world, all, none, any, groups) {
      const w = worlds[world]!;
      const listed = Array.from(m.subarray(w.scratch, w.scratch + 256));
      const tracked: [number, number[]][] = [];
      let at = all + none + any;
      for (let i = 0; i < groups; i++) {
        const count = listed[at + 1];
        tracked.push([listed[at], listed.slice(at + 2, at + 2 + count)]);
        at += 2 + count;
      }
      return createQuery(
        w,
        listed.slice(0, all),
        listed.slice(all, all + none),
        listed.slice(all + none, all + none + any),
        tracked
      );
    },
    k_query_header: (world, query) => worlds[world]!.queries[query].at << 2,
    k_consume: (world, query) => consume(worlds[world]!, query),
    k_subscribe(world, kind, target, delta) {
      const w = worlds[world]!;
      if (kind <= CHANGE) w.traits[target].subscribers[kind] += delta;
      else if (kind === SPAWN) w.spawnSubscribers += delta;
      else if (kind === DESTROY) w.destroySubscribers += delta;
      else {
        const query = w.queries[target];
        if (kind === ENTER) query.enter += delta;
        else query.exit += delta;
        if (!query.enter && !query.exit) w.watched = w.watched.filter((q) => q !== query);
        else if (!w.watched.includes(query)) w.watched.push(query);
      }
      if (kind === CHANGE) {
        u8[w.observed + target] += delta;
        m[w.revision]++;
      }
    },
  };
}
