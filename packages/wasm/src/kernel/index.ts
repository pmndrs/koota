/**
 * Koota's API over the Rust engine. Structural operations and tracking reads enter
 * the module. Plain walks bind column addresses once per table and run in TS.
 * The memory has fixed size. Rows and columns can move on a structural change.
 */

const ID_MASK = 0xffffff;
export const Self = Symbol('Self');
export const Index = Symbol('Index');
type Selection = Trait | typeof Self | typeof Index | ReadTerm;

/** Event kinds, as the core numbers them. */
const ADD = 0;
const REMOVE = 1;
const CHANGE = 2;
const DESTROY = 3;
const SPAWN = 4;
const ENTER = 5;
const EXIT = 6;

/** The entry points of an engine and the memory it keeps its worlds in. */
export type Engine = {
  memory: { buffer: ArrayBufferLike };
  k_reset: () => number;
  k_world_create: () => number;
  k_world_destroy: (world: number) => void;
  k_world_entity: (world: number) => number;
  k_trait: (world: number, fields: number, sparse: number) => number;
  k_defaults: (world: number, trait: number) => number;
  k_spawn: (world: number, count: number) => number;
  k_add: (entity: number, trait: number) => void;
  k_add_values: (entity: number, trait: number) => void;
  k_remove: (entity: number, trait: number) => void;
  k_destroy: (entity: number) => void;
  k_alive: (entity: number) => number;
  k_changed: (entity: number, trait: number) => void;
  k_settle: (world: number) => void;
  k_query: (world: number, all: number, none: number, any: number, groups: number) => number;
  k_query_header: (world: number, query: number) => number;
  k_consume: (world: number, query: number) => void;
  k_subscribe: (world: number, kind: number, target: number, delta: number) => void;
};

/** The module also holds the example simulations as Rust systems. */
type Exports = Engine & {
  s_world: () => number;
  s_add_remove_init: (bodies: number, seed: number) => void;
  s_add_remove_frame: () => void;
  s_add_remove_checksum: () => void;
  s_n_body_init: (bodies: number, seed: number) => void;
  s_n_body_frame: () => void;
  s_n_body_checksum: () => void;
};

/** What an engine calls on its host. */
export type Host = {
  /** Calls the subscribers of an event of a world. */
  emit: (world: number, kind: number, entity: number, target: number) => void;
  /** Records which world owns a page of entity ids now, or zero for none. */
  own: (page: number, world: number) => void;
};

export type Schema = Record<string, number>;

export type Entity = number & {
  add(...traits: Config[]): void;
  remove(...traits: Trait[]): void;
  has(trait: Trait): boolean;
  get<T extends Schema>(trait: Trait<T>): T | undefined;
  set<T extends Schema>(trait: Trait<T>, value: Partial<T> | ((current: T) => Partial<T>)): void;
  destroy(): void;
  id(): number;
  isAlive(): boolean;
};

/** A trait is a function, as in Koota. Called with values it gives a pair to add. */
export type Trait<T extends Schema = any> = ((values?: Partial<T>) => [Trait<T>, Partial<T>]) & {
  uid: number;
  storage: 'table' | 'sparse';
  registered: boolean;
  setStorage(storage: 'table' | 'sparse'): Trait<T>;
  keys: string[];
  defaults: number[];
};

export type Config = Trait | [Trait, Record<string, number> | undefined];

type ReadTerm<T extends Trait[] = Trait[]> = { kind: 'read'; traits: T; key: string };

export type Modifier =
  | ReadTerm
  | {
      kind: 'not' | 'or' | 'added' | 'changed';
      traits: Trait[];
      key: string;
    };

export type QueryParameter = Selection | Modifier;

let traitCount = 0;

/** Declares a trait whose fields are numbers, or a tag when it has none. */
export function trait<T extends Schema = {}>(schema?: T): Trait<T> {
  const created = ((values?: Partial<T>) => [created, values]) as Trait<T>;
  created.uid = traitCount++;
  created.storage = 'table';
  created.registered = false;
  created.setStorage = (storage) => {
    if (created.registered) throw new Error('Koota: declare storage before using a trait.');
    created.storage = storage;
    return created;
  };
  created.keys = Object.keys(schema ?? {});
  created.defaults = created.keys.map((key) => {
    const value = schema![key];
    if (typeof value !== 'number') throw new Error(`Koota: field ${key} is not a number.`);
    return value;
  });
  return created;
}

/** The same call returns the same modifier, so a query made every frame finds its cache entry. */
const modifiers = new Map<string, Modifier>();

function modifier(kind: Modifier['kind'], serial: number, traits: Trait[]): Modifier {
  let key = `${kind}${serial}(`;
  for (let i = 0; i < traits.length; i++) key += `${traits[i].uid} `;
  const found = modifiers.get(key);
  if (found) return found;
  const term = { kind, traits, key };
  modifiers.set(key, term);
  return term;
}

export function Not(...traits: Trait[]): Modifier {
  return modifier('not', 0, traits);
}

/** Require the traits and expose their values without watching them for writes. */
export function Read<T extends Trait[]>(...traits: T) {
  return modifier('read', 0, traits) as ReadTerm<T>;
}

export { Read as R };

/** Matches an entity that holds any of the traits. */
export function Or(...traits: Trait[]): Modifier {
  return modifier('or', 0, traits);
}

let trackers = 0;

/** Each call makes a tracker of its own, so queries built from it keep their own batch. */
export function createAdded() {
  const serial = ++trackers;
  return (...traits: Trait[]) => modifier('added', serial, traits);
}

export function createChanged() {
  const serial = ++trackers;
  return (...traits: Trait[]) => modifier('changed', serial, traits);
}

/** A trait as one world holds it. Addresses are indices into a view of the module's memory. */
type Instance = {
  definition: Trait;
  id: number;
  /** The trait's bit in its membership word. */
  bit: number;
  /** Where the module lists the pages of that membership word. */
  masks: number;
  /** Where the module lists the trait's column addresses. */
  stores: number;
  /** The trait's count of change observers, and its version, which advances on every write. */
  observed: number;
  version: number;
  /** Cursor classes compiled on first use. */
  cursors: [plain: new () => any, tracked: new () => any, read: new () => any] | undefined;
  get(id: number): any;
  /** Moves a cursor to an entity's values. */
  seek(id: number, cursor: any): any;
  set(id: number, value: any): boolean;
  /** Writes the values of an add into memory, from what was given or the defaults. */
  stage(at: number, values: Record<string, number> | undefined): number;
};

type Callback = (...args: any[]) => void;

type Subscriber = (entity: Entity) => void;

export type Archetype = {
  readonly id: number;
  readonly revision: number;
  readonly count: number;
  readonly entities: ArrayLike<Entity>;
};
type Store = Record<string, Float64Array>;
type TableEntry<C = any> = {
  readonly table: { readonly columns: C; readonly count: number; readonly revision: number };
  readonly archetype: Archetype;
  readonly offset: number;
  readonly globals: readonly unknown[];
};

type ColumnsFor<P extends QueryParameter[]> = P extends [
  infer Head,
  ...infer Tail extends QueryParameter[],
]
  ? Head extends Trait<infer S>
    ? keyof S extends never
      ? ColumnsFor<Tail>
      : [{ [K in keyof S]: Float64Array }, ...ColumnsFor<Tail>]
    : Head extends ReadTerm
      ? [...ColumnsFor<Head['traits']>, ...ColumnsFor<Tail>]
      : ColumnsFor<Tail>
  : number extends P['length']
    ? Store[]
    : [];

/** The entities of a query, and walks over them. */
export type QueryView<P extends QueryParameter[] = QueryParameter[]> = {
  readonly length: number;
  each(callback: Callback): QueryView<P>;
  /** The cursor of the one read trait for an entity in the query. It moves on the next call. */
  get(entity: Entity): any;
  select<T extends Selection[]>(...traits: T): QueryView<T>;
  tables(): readonly TableEntry<ColumnsFor<P> extends [infer One] ? One : ColumnsFor<P>>[];
  toArray(): Entity[];
  [Symbol.iterator](): IterableIterator<Entity>;
};

export type World = ReturnType<Core['createWorld']>;

export type Core = ReturnType<typeof loadCore>;

/** A world as the binding holds it. The addresses are those of its header in the module. */
type Context = {
  index: number;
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
  masks: number;
  locations: number;
  rowsRevision: number;
  worldEntity: number;
  instances: (Instance | undefined)[];
  views: Map<string, any>;
  active: number[];
  /** Subscribers by event kind, then by the trait or query the event is about. */
  subscribers: Subscriber[][][];
};

function createContext(index: number, header: number): Context {
  return {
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
    masks: (header + 20512) >> 2,
    locations: (header + 20896) >> 2,
    rowsRevision: (header + 20908) >> 2,
    worldEntity: 0,
    instances: [],
    views: new Map(),
    active: [],
    subscribers: [[], [], [], [], [], [], []],
  };
}

/**
 * A cursor stands in for an entity's values during a walk. It holds one index into the float view
 * of the module's memory, where the entity's first field is. A trait's columns follow each other,
 * so field k sits k columns further on. The view is a constant of the accessors, which makes a
 * field access one bounds check and one load.
 */
function compileCursors(keys: string[], f64: Float64Array): NonNullable<Instance['cursors']> {
  const at = (k: number) => (k === 0 ? 'this.$i' : `this.$i + ${k} * this.$stride`);
  const fields = (tracked: boolean, read = false) =>
    keys
      .map((key, k) => {
        if (read)
          return `${JSON.stringify(key)}: { get: function () { return f64[${at(k)}]; }, enumerable: true }`;
        const set = tracked
          ? `var i = ${at(k)}; if (f64[i] !== v) { f64[i] = v; this.$c = true; }`
          : `f64[${at(k)}] = v;`;
        return `${JSON.stringify(key)}: { get: function () { return f64[${at(k)}]; }, set: function (v) { ${set} }, enumerable: true }`;
      })
      .join(', ');
  return new Function(
    'floats',
    `const f64 = floats;
    function Plain() { this.$i = 0; this.$stride = 0; }
    Object.defineProperties(Plain.prototype, { ${fields(false)} });
    function Tracked() { this.$i = 0; this.$stride = 0; this.$c = false; }
    Object.defineProperties(Tracked.prototype, { ${fields(true)} });
    function Read() { this.$i = 0; this.$stride = 0; }
    Object.defineProperties(Read.prototype, { ${fields(false, true)} });
    return [Plain, Tracked, Read];`
  )(f64);
}

let iterators = 0;

/**
 * Instantiates the core from the module's bytes, or starts an engine given as a function. Worlds
 * made from it share its memory and its entity ids.
 */
export function loadCore(source: BufferSource | ((host: Host) => Engine)) {
  /** Worlds by number. Zero stands for no world and holds nothing. */
  const contexts: Context[] = [createContext(0, 0)];
  /** The world that owns each page of entity ids. A page no world owns has the empty one. */
  const owners: Context[] = [];
  /** The same by number, which is known before a new world has its context. */
  const ownerNumbers: number[] = [];

  const host: Host = {
    emit(world, kind, entity, target) {
      const list = contexts[world].subscribers[kind][target];
      if (list !== undefined) for (let i = 0; i < list.length; i++) list[i](entity as Entity);
    },
    own(page, world) {
      while (owners.length <= page) {
        owners.push(contexts[0]);
        ownerNumbers.push(0);
      }
      owners[page] = contexts[world] ?? contexts[0];
      ownerNumbers[page] = world;
    },
  };
  const k = (
    typeof source === 'function'
      ? source(host)
      : new WebAssembly.Instance(new WebAssembly.Module(source), { env: host }).exports
  ) as Exports;
  const buffer = k.memory.buffer;
  const u8 = new Uint8Array(buffer);
  const u32 = new Uint32Array(buffer);
  const i32 = new Int32Array(buffer);
  const f64 = new Float64Array(buffer);
  k.k_reset();

  function register(ctx: Context, definition: Trait): Instance {
    const { keys, defaults } = definition;
    if (keys.length > 256)
      throw new RangeError('Koota: too many fields for the kernel staging buffer.');
    definition.registered = true;
    const sparse = definition.storage === 'sparse';
    const id = k.k_trait(ctx.index, keys.length, +sparse);
    if (keys.length > 0) f64.set(defaults, k.k_defaults(ctx.index, id) >> 3);
    const stores = ctx.stores + id * 3;

    const name = (key: string) => JSON.stringify(key);
    const at = (field: number) => (field === 0 ? 'f64[i]' : `f64[i + ${field} * stride]`);
    const locate =
      keys.length === 0
        ? ''
        : sparse
          ? `var i = (u32[(u32[${stores}] >> 2) + (id >>> 10)] >> 3) + (id & 1023), stride = 1024;`
          : `var loc = (u32[(u32[${ctx.locations}] >> 2) + (id >>> 10)] >> 2) + ((id & 1023) << 1);
         var table = u32[loc] >> 2, stride = u32[table + 2];
         var i = (u32[(u32[${stores}] >> 2) + u32[table + 3]] >> 3) + u32[loc + 1];`;
    const accessors = new Function(
      'words',
      'floats',
      'defaults',
      `const u32 = words, f64 = floats;
      return {
        get: function (id) {
          ${locate}
          return ${keys.length === 0 ? 'undefined' : `{ ${keys.map((key, i) => `${name(key)}: ${at(i)}`).join(', ')} }`};
        },
        seek: function (id, cursor) {
          ${locate}
          ${keys.length === 0 ? '' : 'cursor.$i = i; cursor.$stride = stride;'}
          return cursor;
        },
        set: function (id, value) {
          ${locate}
          var changed = false;
          ${keys.map((key, i) => `if (${name(key)} in value && ${at(i)} !== value[${name(key)}]) { ${at(i)} = value[${name(key)}]; changed = true; }`).join('\n')}
          return changed;
        },
        stage: function (at, values) {
          ${keys.map((key, i) => `f64[at + ${i}] = values != null && ${name(key)} in values ? values[${name(key)}] : defaults[${i}];`).join('\n')}
          return at + ${keys.length};
        },
      };`
    )(u32, f64, defaults);

    const instance: Instance = {
      definition,
      id,
      bit: 1 << (id & 31),
      masks: ctx.masks + (id >>> 5) * 3,
      stores,
      observed: ctx.observed + id,
      version: ctx.versions + id,
      cursors: undefined,
      get: accessors.get,
      seek: accessors.seek,
      set: accessors.set,
      stage: accessors.stage,
    };
    ctx.instances[definition.uid] = instance;
    return instance;
  }

  /** A world's instance of a trait, registered on first use. */
  function instanceOf(ctx: Context, definition: Trait): Instance {
    const instance = ctx.instances[definition.uid];
    return instance !== undefined ? instance : register(ctx, definition);
  }

  function holds(ctx: Context, entity: number, instance: Instance): boolean {
    const id = entity & ID_MASK;
    const loc = (u32[(u32[ctx.locations] >> 2) + (id >>> 10)] >> 2) + ((id & 1023) << 1);
    const table = u32[loc] >> 2;
    if (!table || i32[(u32[table] >> 2) + u32[loc + 1]] !== entity) return false;
    if (instance.definition.storage === 'table')
      return (u32[table + 5 + (instance.id >>> 5)] & instance.bit) !== 0;
    const words = u32[(u32[instance.masks] >> 2) + (id >>> 10)] >> 2;
    return (u32[words + (id & 1023)] & instance.bit) !== 0;
  }

  function addTrait(ctx: Context, entity: number, config: Config) {
    if (typeof config === 'function') k.k_add(entity, instanceOf(ctx, config).id);
    else {
      const instance = instanceOf(ctx, config[0]);
      instance.stage(ctx.values, config[1]);
      k.k_add_values(entity, instance.id);
    }
  }

  /** Lists a trait of a spawn in the scratch and stages its values, if it came with any. */
  function listTrait(ctx: Context, config: Config, index: number, values: number): number {
    if (typeof config === 'function') {
      u32[ctx.scratch + index] = instanceOf(ctx, config).id;
      return values;
    }
    const instance = instanceOf(ctx, config[0]);
    if (values + instance.definition.keys.length > ctx.values + 256)
      throw new RangeError('Koota: too many configured fields for the kernel staging buffer.');
    u32[ctx.scratch + index] = instance.id | 0x80000000;
    return instance.stage(values, config[1]);
  }

  function getTrait(ctx: Context, entity: number, definition: Trait) {
    const instance = ctx.instances[definition.uid];
    if (instance === undefined || !holds(ctx, entity, instance)) return undefined;
    return instance.get(entity & ID_MASK);
  }

  function setTrait(ctx: Context, entity: number, definition: Trait, value: any) {
    const instance = ctx.instances[definition.uid];
    if (instance === undefined || !holds(ctx, entity, instance)) return;
    const id = entity & ID_MASK;
    instance.set(id, typeof value === 'function' ? value(instance.get(id)) : value);
    u32[instance.version]++;
    // A write crosses into the module only when something observes the trait.
    if (u8[instance.observed] !== 0) k.k_changed(entity, instance.id);
  }

  // Entities are numbers, and their methods live on the number prototype as in Koota. Each finds
  // its world from the page of the entity's id. Methods that take a list read `arguments`, which
  // costs nothing, where a rest parameter would allocate an array per call.
  const methods = {
    add(this: number) {
      const ctx = owners[(this & ID_MASK) >>> 10];
      for (let i = 0; i < arguments.length; i++) addTrait(ctx, this, arguments[i]);
    },
    remove(this: number) {
      const ctx = owners[(this & ID_MASK) >>> 10];
      for (let i = 0; i < arguments.length; i++) {
        k.k_remove(this, instanceOf(ctx, arguments[i]).id);
      }
    },
    has(this: number, definition: Trait) {
      const ctx = owners[(this & ID_MASK) >>> 10];
      const instance = ctx.instances[definition.uid];
      return instance !== undefined && holds(ctx, this, instance);
    },
    get(this: number, definition: Trait) {
      return getTrait(owners[(this & ID_MASK) >>> 10], this, definition);
    },
    set(this: number, definition: Trait, value: any) {
      setTrait(owners[(this & ID_MASK) >>> 10], this, definition, value);
    },
    destroy(this: number) {
      k.k_destroy(this);
    },
    id(this: number) {
      return this & ID_MASK;
    },
    isAlive(this: number) {
      return k.k_alive(this) !== 0;
    },
  };

  /** Bind dense columns once per table. Only filtered batches look up individual rows. */
  function compileIterator(view: View, tracked: boolean): Callback {
    const hoist: string[] = [];
    const bind: string[] = [];
    const seek: string[] = [];
    const report: string[] = [];
    view.walked.forEach((instance, j) => {
      hoist.push(`var c${j} = set[${j}], b${j} = 0;`);
      if (instance.definition.storage === 'sparse') {
        seek.push(
          `c${j}.$stride = 1024; c${j}.$i = (u32[(u32[${instance.stores}] >> 2) + (id >>> 10)] >> 3) + (id & 1023);`
        );
      } else {
        bind.push(
          `b${j} = u32[(u32[${instance.stores}] >> 2) + u32[table + 3]] >> 3; c${j}.$stride = u32[table + 2];`
        );
        seek.push(`c${j}.$i = b${j} + row;`);
      }
      if (tracked && !view.readOnly[j])
        report.push(`if (c${j}.$c) { c${j}.$c = false; changed(e, ${instance.id}); }`);
    });
    const visit = `${seek.join(' ')}
        callback(${view.args.join(', ')});
        ${report.join(' ')}`;
    const loop = view.filtered
      ? `
        var previous = -1;
        for (var i = 0; i < n; i++) {
          var e = i32[base + i], id = e & ${ID_MASK};
          var loc = (u32[(u32[view.locations] >> 2) + (id >>> 10)] >> 2) + ((id & 1023) << 1);
          var table = u32[loc] >> 2, row = u32[loc + 1];
          if (!table || i32[(u32[table] >> 2) + row] !== e) continue;
          if (table !== previous) { previous = table; ${bind.join(' ')} }
          ${visit}
        }`
      : `
        for (var t = 0, i = 0; t < n; t++) {
          var table = u32[base + t] >> 2, count = u32[table + 1], entities = u32[table] >> 2;
          if (count === 0) continue;
          ${bind.join(' ')}
          for (var row = 0; row < count; row++, i++) {
            ${tracked || view.args.includes('e') ? 'var e = i32[entities + row];' : ''}
            ${visit}
          }
        }`;
    return new Function(
      'u32',
      'i32',
      'changed',
      `// ${iterators++}
      return function (view, callback, set) {
        var n = u32[view.address + 1], base = u32[view.address] >> 2;
        ${hoist.join(' ')}
        ${loop}
      };`
    )(u32, i32, k.k_changed);
  }

  function selectionKey(term: QueryParameter) {
    if (typeof term === 'object') return term.key;
    return term === Self ? 'self ' : term === Index ? 'index ' : `${term.uid} `;
  }

  /** The entities of a query and the traits a walk hands to its callback. */
  class View {
    /** Where the list's address and length are, as indices into the word view. */
    readonly address: number;
    readonly locations: number;
    readonly filtered: boolean;
    readonly walked: Instance[] = [];
    readonly readOnly: boolean[] = [];
    private readonly written: Instance[] = [];
    readonly args: string[] = [];
    private readonly required: Set<Trait>;
    private refreshed = -1;
    private iterate: Callback | undefined;
    private iterateTracked: Callback | undefined;
    /** Cursors by walk depth, so a walk nested in itself has its own. */
    private readonly sets: any[][][] = [[], []];
    private depth = 0;
    private lookup: any;
    /** The tracking revision at which no walked trait had a change observer. */
    private untracked = -1;
    private entries: TableEntry[] = [];
    private tablesRevision = -1;
    private readonly selections = new Map<string, View>();
    private readonly ctx: Context;
    readonly query: number;
    readonly tracking: boolean;
    private readonly header: number;

    constructor(
      ctx: Context,
      query: number,
      tracking: boolean,
      header: number,
      traits: Selection[],
      required?: Set<Trait>
    ) {
      this.ctx = ctx;
      this.query = query;
      this.tracking = tracking;
      this.header = header;
      this.locations = ctx.locations;
      this.filtered = !!u32[header + 6];
      this.address = this.filtered ? header + 3 : header;
      this.required = required ?? new Set();
      const append = (trait: Trait, read: boolean) => {
        if (required && !required.has(trait))
          throw new Error('Koota: select() requires a trait in the query.');
        if (!required) this.required.add(trait);
        if (!trait.keys.length) return;
        const instance = instanceOf(ctx, trait);
        this.args.push(`c${this.walked.length}`);
        this.walked.push(instance);
        this.readOnly.push(read);
        if (!read) this.written.push(instance);
      };
      for (const term of traits) {
        if (term === Self) this.args.push('e');
        else if (term === Index) this.args.push('i');
        else if (typeof term === 'function') append(term, false);
        else for (const trait of term.traits) append(trait, true);
      }
    }

    private refresh() {
      if (this.filtered && !this.tracking && this.refreshed !== u32[this.ctx.rowsRevision]) {
        k.k_consume(this.ctx.index, this.query);
        this.refreshed = u32[this.ctx.rowsRevision];
      }
    }

    get length(): number {
      this.refresh();
      const count = u32[this.address + 1];
      if (this.filtered) return count;
      const base = u32[this.address] >> 2;
      let length = 0;
      for (let i = 0; i < count; i++) length += u32[(u32[base + i] >> 2) + 1];
      return length;
    }

    private observed(): boolean {
      for (let i = 0; i < this.written.length; i++) {
        if (u8[this.written[i].observed] !== 0) return true;
      }
      return false;
    }

    private cursors(tracked: boolean, depth: number): any[] {
      const sets = this.sets[tracked ? 1 : 0];
      return (sets[depth] ??= this.walked.map((instance, i) => {
        const classes = (instance.cursors ??= compileCursors(instance.definition.keys, f64));
        return new classes[this.readOnly[i] ? 2 : tracked ? 1 : 0]();
      }));
    }

    /** Walks defer structural changes until the outermost scope ends. */
    each(callback: Callback): this {
      this.refresh();
      if (u32[this.address + 1] === 0) return this;
      const ctx = this.ctx;
      let tracked = false;
      if (this.untracked !== u32[ctx.revision]) {
        tracked = this.observed();
        if (!tracked) this.untracked = u32[ctx.revision];
      }
      const depth = this.depth++;
      if (this.tracking) ctx.active[this.query] = (ctx.active[this.query] ?? 0) + 1;
      u32[ctx.defer]++;
      try {
        if (tracked) {
          (this.iterateTracked ??= compileIterator(this, true))(
            this,
            callback,
            this.cursors(true, depth)
          );
        } else {
          (this.iterate ??= compileIterator(this, false))(this, callback, this.cursors(false, depth));
        }
      } finally {
        this.depth--;
        if (this.tracking) ctx.active[this.query]--;
        for (let i = 0; i < this.written.length; i++) u32[this.written[i].version]++;
        if (--u32[ctx.defer] === 0 && u32[ctx.unsettled] !== 0) k.k_settle(ctx.index);
      }
      return this;
    }

    /** Finds one entity's values. The cursor stays on it until the next lookup or change. */
    get(entity: Entity): any {
      if (this.args.length !== 1 || !this.readOnly[0])
        throw new Error('Koota: the kernel get() takes a query of one trait in R(...).');
      const instance = this.walked[0];
      this.lookup ??= new (instance.cursors ??= compileCursors(instance.definition.keys, f64))[2]();
      return instance.seek(entity & ID_MASK, this.lookup);
    }

    /** The same entities with other traits handed to the callback. */
    select(...traits: Selection[]): View {
      let key = '';
      for (let i = 0; i < traits.length; i++) key += selectionKey(traits[i]);
      let view = this.selections.get(key);
      if (view === undefined) {
        view = new View(this.ctx, this.query, this.tracking, this.header, traits, this.required);
        this.selections.set(key, view);
      }
      return view;
    }

    /** Live columns are valid until the next structural change. */
    tables(): readonly TableEntry[] {
      if (this.filtered)
        throw new Error(
          'Koota: tables() requires whole tables. Use each() when only some rows match.'
        );
      for (const instance of this.written) u32[instance.version]++;
      const revision = u32[this.ctx.rowsRevision];
      if (this.tablesRevision === revision) return this.entries;
      const base = u32[this.address] >> 2;
      const entries: TableEntry[] = [];
      let offset = 0;
      for (let i = 0; i < u32[this.address + 1]; i++) {
        const at = u32[base + i] >> 2;
        const count = u32[at + 1];
        if (!count) continue;
        const stride = u32[at + 2],
          id = u32[at + 3];
        const start = u32[at] >> 2;
        const revision = u32[at + 4];
        const archetype = {
          id,
          revision,
          count,
          entities: i32.subarray(start, start + count) as unknown as ArrayLike<Entity>,
        };
        const columns = this.walked.map((instance) => {
          const first = u32[(u32[instance.stores] >> 2) + id] >> 3;
          const store: Store = {};
          instance.definition.keys.forEach((key, field) => {
            const address = first + field * stride;
            store[key] = f64.subarray(address, address + stride);
          });
          return store;
        });
        entries.push({
          table: { columns: columns.length === 1 ? columns[0] : columns, count, revision },
          archetype,
          offset,
          globals: [],
        });
        offset += count;
      }
      this.tablesRevision = revision;
      return (this.entries = entries);
    }

    toArray(): Entity[] {
      this.refresh();
      const base = u32[this.address] >> 2;
      const n = u32[this.address + 1];
      if (this.filtered) return Array.from(i32.subarray(base, base + n)) as Entity[];
      const result: Entity[] = [];
      for (let i = 0; i < n; i++) {
        const table = u32[base + i] >> 2,
          start = u32[table] >> 2;
        for (let row = 0; row < u32[table + 1]; row++) result.push(i32[start + row] as Entity);
      }
      return result;
    }

    [Symbol.iterator]() {
      return this.toArray()[Symbol.iterator]();
    }
  }

  function createView(ctx: Context, parameters: QueryParameter[]): View {
    const all: number[] = [];
    const none: number[] = [];
    const any: number[] = [];
    const groups: number[] = [];
    const traits: Selection[] = [];
    let tracked = 0;
    for (const parameter of parameters) {
      if (typeof parameter === 'symbol') traits.push(parameter);
      else if (typeof parameter === 'function') {
        all.push(instanceOf(ctx, parameter).id);
        traits.push(parameter);
      } else if (parameter.kind === 'read') {
        for (const definition of parameter.traits) all.push(instanceOf(ctx, definition).id);
        traits.push(parameter);
      } else if (parameter.kind === 'not' || parameter.kind === 'or') {
        const list = parameter.kind === 'not' ? none : any;
        for (const definition of parameter.traits) list.push(instanceOf(ctx, definition).id);
      } else {
        tracked++;
        const kind = parameter.kind === 'added' ? ADD : CHANGE;
        groups.push(kind, parameter.traits.length);
        for (const definition of parameter.traits) groups.push(instanceOf(ctx, definition).id);
        traits.push(...parameter.traits);
      }
    }
    const terms = [...all, ...none, ...any, ...groups];
    if (terms.length > 256)
      throw new RangeError('Koota: too many terms for the kernel staging buffer.');
    u32.set(terms, ctx.scratch);
    const query = k.k_query(ctx.index, all.length, none.length, any.length, tracked);
    return new View(ctx, query, tracked > 0, k.k_query_header(ctx.index, query) >> 2, traits);
  }

  function viewOf(ctx: Context, parameters: QueryParameter[]): View {
    let key = '';
    for (let i = 0; i < parameters.length; i++) {
      key += selectionKey(parameters[i]);
    }
    let view = ctx.views.get(key);
    if (view === undefined) ctx.views.set(key, (view = createView(ctx, parameters)));
    return view;
  }

  /** Subscribes to an event of a world about a trait or a query, or about any entity. */
  function subscribe(ctx: Context, kind: number, target: number, callback: Subscriber) {
    (ctx.subscribers[kind][target] ??= []).push(callback);
    k.k_subscribe(ctx.index, kind, target, 1);
    return () => {
      const list = ctx.subscribers[kind][target];
      const at = list.indexOf(callback);
      if (at === -1) return;
      list.splice(at, 1);
      k.k_subscribe(ctx.index, kind, target, -1);
    };
  }

  function createWorld() {
    // The last core to make a world owns the entity methods.
    if ((Number.prototype as any).has !== methods.has) Object.assign(Number.prototype, methods);

    const header = k.k_world_create();
    const ctx = createContext(u32[(header >> 2) + 3], header);
    contexts[ctx.index] = ctx;
    // The world leased its first page before it had a context here.
    for (let page = 0; page < owners.length; page++) {
      if (ownerNumbers[page] === ctx.index) owners[page] = ctx;
    }
    ctx.worldEntity = k.k_world_entity(ctx.index);

    return {
      defer<T>(fn: () => T): T {
        u32[ctx.defer]++;
        try {
          return fn();
        } finally {
          if (--u32[ctx.defer] === 0 && u32[ctx.unsettled] !== 0) k.k_settle(ctx.index);
        }
      },
      /** Spawns an entity with the traits given. One call crosses into the module. */
      spawn: function () {
        if (arguments.length > 256)
          throw new RangeError('Koota: too many traits for the kernel staging buffer.');
        let values = ctx.values;
        for (let i = 0; i < arguments.length; i++) values = listTrait(ctx, arguments[i], i, values);
        return k.k_spawn(ctx.index, arguments.length) as Entity;
      } as (...configs: Config[]) => Entity,
      /** World traits live on an entity of the world's own, which no query matches. */
      add(...configs: Config[]) {
        for (let i = 0; i < configs.length; i++) addTrait(ctx, ctx.worldEntity, configs[i]);
      },
      remove(...traits: Trait[]) {
        for (let i = 0; i < traits.length; i++) {
          k.k_remove(ctx.worldEntity, instanceOf(ctx, traits[i]).id);
        }
      },
      has(definition: Trait): boolean {
        const instance = ctx.instances[definition.uid];
        return instance !== undefined && holds(ctx, ctx.worldEntity, instance);
      },
      get<T extends Schema>(definition: Trait<T>): T | undefined {
        return getTrait(ctx, ctx.worldEntity, definition);
      },
      set<T extends Schema>(definition: Trait<T>, value: Partial<T> | ((current: T) => Partial<T>)) {
        setTrait(ctx, ctx.worldEntity, definition, value);
      },
      /** Finds or creates the query. Reading a tracking query consumes its batch. */
      query<P extends QueryParameter[]>(...parameters: P): QueryView<P> {
        const view = viewOf(ctx, parameters);
        if (view.tracking && !ctx.active[view.query]) k.k_consume(ctx.index, view.query);
        return view as unknown as QueryView<P>;
      },
      /** The live entities. The world's own is one of them, as in Koota. */
      get entities(): Entity[] {
        const base = u32[ctx.entities] >> 2;
        return Array.from(i32.subarray(base, base + u32[ctx.alive])) as Entity[];
      },
      onAdd: (definition: Trait, callback: Subscriber) =>
        subscribe(ctx, ADD, instanceOf(ctx, definition).id, callback),
      onRemove: (definition: Trait, callback: Subscriber) =>
        subscribe(ctx, REMOVE, instanceOf(ctx, definition).id, callback),
      onChange: (definition: Trait, callback: Subscriber) =>
        subscribe(ctx, CHANGE, instanceOf(ctx, definition).id, callback),
      /** Calls back when an entity starts or stops matching the query. */
      onEnter: (parameters: QueryParameter[], callback: Subscriber) =>
        subscribe(ctx, ENTER, viewOf(ctx, parameters).query, callback),
      onExit: (parameters: QueryParameter[], callback: Subscriber) =>
        subscribe(ctx, EXIT, viewOf(ctx, parameters).query, callback),
      onEntitySpawn: (callback: Subscriber) => subscribe(ctx, SPAWN, 0, callback),
      onEntityDestroy: (callback: Subscriber) => subscribe(ctx, DESTROY, 0, callback),
      /** Ends the world. Its entities go stale and its pages of ids can be leased again. */
      destroy() {
        k.k_world_destroy(ctx.index);
        contexts[ctx.index] = contexts[0];
      },
    };
  }

  return {
    createWorld,
    exports: k,
    /** The values a Rust system left in the header of its world, such as a checksum. */
    values: (count: number) => {
      const at = (k.s_world() + 1056) >> 3;
      return Array.from(f64.subarray(at, at + count));
    },
  };
}
