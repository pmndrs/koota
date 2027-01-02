// @ts-nocheck
import { assertsEnabled } from '../build-flags';
import { $internal } from '../internal';
import { addNow, defOf, destroyNow, removeNow, spawnNow, upsertNow } from './commands';
import { createAdded, createChanged, createRemoved, next, query, stepTo } from './query';
import { getPair, hasPair, setPair, targetFor, targetOf, targetsFor } from './relation';
import { ID, allocate, isAlive, space } from './space';
import {
  CHANGE,
  GAIN,
  IsExcluded,
  LOSE,
  NONE,
  World,
  changeOne,
  has,
  holds,
  leave,
  retire,
  run,
  subscribe,
  wrote,
} from './world';
import { SourcesView, TrackingView, View, Walker } from './view';

export {
  ArchetypeTerm as Archetype,
  Global,
  Index,
  Not,
  Or,
  Read,
  Read as R,
  Row,
  Self,
  Where,
} from './query';
export { createAdded, createChanged, createRemoved, query, IsExcluded };
export { identifier, ordered, relation } from './relation';
export { machine } from './machine';
export { record, trait } from './trait';

/* The world */

/** Follows keys from an outer scope to an inner one. Keys that commands are waiting to give count. */
function find(world, path) {
  let owners = NONE;
  let scope;
  for (let i = 0; i < path.length; i++) {
    const step = path[i];
    if (typeof step === 'number') scope = step;
    else {
      if (i !== 0 && scope === undefined) return NONE;
      const { def } = step.relation[$internal];
      owners = def.sources.of(world, step.target, scope);
      for (const [key, entity, parent] of world.reserved)
        if (
          owners.length === 0 &&
          key.relation === step.relation &&
          key.target === step.target &&
          parent === scope
        )
          owners = [entity];
      scope = owners[0];
    }
  }
  return owners;
}

/** Notes the keys a command that has to wait will give. */
function reserve(world, entity, args) {
  for (const arg of args) {
    const def = arg.relation?.[$internal].def;
    if (def?.kind !== 'identifier') continue;
    const parent = args.find(
      (other) => def.scope !== undefined && other.relation?.[$internal].def === def.scope
    );
    world.reserved.push([arg, entity, parent?.target]);
  }
}

function assertAlive(world, entity) {
  if (!world.allocated(entity))
    throw new Error(
      `Koota: [ENTITY_ALIVE] The entity does not exist. It may have been destroyed. Entity ${entity}.`
    );
}

function addTo(world, entity, args) {
  if (assertsEnabled || space.at[(entity & ID) << 1] === 0) assertAlive(world, entity);
  if (args.length === 1 && world.depth === 0) {
    const arg = args[0];
    const bare = typeof arg === 'function';
    const def = bare ? arg[$internal] : Array.isArray(arg) ? arg[0][$internal] : undefined;
    if (def !== undefined && def.heard === 0 && !def.makes && def.machine === undefined) {
      if (!has(entity, def)) changeOne(world, entity, def, bare ? undefined : arg[1], true);
      return;
    }
  }
  if (world.depth !== 0) reserve(world, entity, args);
  run(world, addNow, entity, args);
}

function removeFrom(world, entity, args) {
  if (assertsEnabled) assertAlive(world, entity);
  if (args.length === 1 && world.depth === 0 && typeof args[0] === 'function') {
    const def = args[0][$internal];
    if (def.def === undefined && def.heard === 0 && def.machine === undefined) {
      if (has(entity, def)) changeOne(world, entity, def, undefined, false);
      return;
    }
  }
  run(world, removeNow, entity, args);
}

/** Every operation takes the entity first. Without one it applies to the world itself. */
const methods = {
  spawn(...args) {
    if (this.destroyed) throw new Error('Koota: [WORLD_DESTROYED] The world was destroyed.');
    const entity = allocate(this);
    if (this.depth !== 0) reserve(this, entity, args);
    run(this, spawnNow, entity, args);
    return entity;
  },
  add(first, ...args) {
    if (typeof first !== 'number') {
      if (first === undefined) return;
      args.unshift(first);
      first = this.own();
    }
    addTo(this, first, args);
  },
  remove(first, ...args) {
    if (typeof first !== 'number') {
      args.unshift(first);
      first = this.entity;
    }
    if (!this.destroyed) removeFrom(this, first, args);
  },
  upsert(first, second, value) {
    if (typeof first !== 'number') return this.upsert(this.own(), first, second);
    assertAlive(this, first);
    run(this, upsertNow, first, second, value);
  },
  destroy(entity) {
    if (entity === undefined) return this.end();
    if (this.destroyed) return;
    if (assertsEnabled) assertAlive(this, entity);
    run(this, destroyNow, entity);
  },
  has(first, second) {
    if (typeof first !== 'number') return this.entity !== null && this.has(this.entity, first);
    if (second === undefined && arguments.length === 1)
      return isAlive(first) && this.allocated(first);
    if (assertsEnabled) assertAlive(this, first);
    return typeof second === 'function' ? has(first, defOf(second)) : hasPair(first, second);
  },
  get(first, second, out) {
    if (typeof first !== 'number')
      return this.entity === null ? undefined : read(this.entity, first, second);
    if (assertsEnabled) assertAlive(this, first);
    return read(first, second, out);
  },
  set(first, second, value) {
    if (typeof first !== 'number') return this.set(this.own(), first, second);
    if (assertsEnabled) assertAlive(this, first);
    write(this, first, second, value);
  },
  markChanged(first, second) {
    if (typeof first !== 'number') return this.markChanged(this.own(), first);
    assertAlive(this, first);
    const def = defOf(second);
    if (!has(first, def)) throw missing(first, second);
    if (def.watched !== 0) wrote(this, [first, def]);
  },
  targetFor(entity, relation) {
    if (assertsEnabled) assertAlive(this, entity);
    return targetFor(entity, relation);
  },
  targetsFor(entity, relation) {
    if (assertsEnabled) assertAlive(this, entity);
    return targetsFor(entity, relation);
  },
  lookup(...path) {
    return find(this, path)[0];
  },
  lookupAll(...path) {
    return find(this, path).slice();
  },
  defer(work) {
    this.depth++;
    try {
      return work();
    } finally {
      leave(this);
    }
  },
  whenSettled(update) {
    let round = -1;
    return () => {
      if (this.depth === 0) return void update();
      if (round === this.round) return;
      round = this.round;
      this.settled[this.waiting++] = update;
    };
  },
  query(...params) {
    return viewOf(
      this,
      params.length === 1 && typeof params[0] !== 'function'
        ? (params[0].parameters ?? params)
        : params
    );
  },
  queryFirst(...params) {
    return this.query(...params).first;
  },
  onEnter(params, callback) {
    return follow(this, params, 'enters', callback);
  },
  onExit(params, callback) {
    return follow(this, params, 'exits', callback);
  },
  onTransition(...args) {
    const callback = args.pop();
    const { machine } = args.pop()[$internal];
    const entry = [callback, args[0]];
    let calls = this.transitions.get(machine);
    if (calls === undefined) this.transitions.set(machine, (calls = new Set()));
    calls.add(entry);
    return () => calls.delete(entry);
  },
  onEntitySpawn(callback) {
    return join(this.hooks.spawn, callback);
  },
  onEntityDestroy(callback) {
    return join(this.hooks.destroy, callback);
  },
  onTraitRegister(callback) {
    return join(this.hooks.register, callback);
  },
  reset() {
    if (this.destroyed) throw new Error('Koota: [WORLD_DESTROYED] The world was destroyed.');
    empty(this);
    this.begin();
    this.entity = this.spawn(IsExcluded);
  },
  /* What the domains ask of a world. */
  end() {
    if (this.destroyed) return;
    empty(this);
    this.destroyed = true;
    this.entity = null;
  },
  own() {
    if (this.entity === null) throw new Error('Koota: [WORLD_DESTROYED] The world was destroyed.');
    return this.entity;
  },
  /** Throws for an entity of another world and for one that is gone. */
  expect(entity) {
    const owner = space.owners[(entity & ID) >>> 10];
    if (owner !== undefined && owner !== this)
      throw new Error('Koota: [RELATION_WORLD] The target belongs to another world.');
    assertAlive(this, entity);
  },
  allocated(entity) {
    const id = entity & ID;
    return space.owners[id >>> 10] === this && space.generations[id] === entity >>> 24;
  },
};
for (const [name, event] of [
  ['onAdd', GAIN],
  ['onRemove', LOSE],
  ['onChange', CHANGE],
])
  methods[name] = function (...args) {
    const callback = args.pop();
    const input = args.pop();
    const { target, exact } = input;
    return subscribe(
      this,
      defOf(input.relation ?? input),
      event,
      args[0],
      exact === undefined ? callback : (entity, held) => held === target && callback(entity, held)
    );
  };

function read(entity, trait, out) {
  const def = trait[$internal];
  if (def === undefined || def.def !== undefined) return readPair(entity, trait, out);
  const s = (entity & ID) << 1;
  const page = def.pages[space.at[s]];
  const row = space.at[s + 1];
  if (!holds(page, row) || def.read === undefined) return undefined;
  return out === undefined ? def.read(page, row) : def.fill(page, row, out);
}

/** An identifier reads as its key and a pair as its record. */
function readPair(entity, trait, out) {
  const { def } = trait[$internal] ?? NONE;
  if (def === undefined) return getPair(entity, trait, out);
  return def.kind === 'identifier' ? targetOf(entity, def) : undefined;
}

const missing = (entity, trait) =>
  new Error(
    `Koota: [TRAIT_PRESENT] The entity does not have the trait. Entity ${entity}, trait ${trait.id}.`
  );

function write(world, entity, trait, value) {
  if (typeof trait !== 'function') return setPair(world, entity, trait, value);
  const def = trait[$internal];
  if (!has(entity, def)) {
    if (assertsEnabled) throw missing(entity, trait);
    return;
  }
  if (typeof value === 'function') {
    value = value(read(entity, trait));
    if (!has(entity, def)) throw missing(entity, trait);
  }
  const s = (entity & ID) << 1;
  def.set(def.pages[space.at[s]], space.at[s + 1], value);
  if (def.watched !== 0) wrote(world, [entity, def]);
}

function join(calls, callback) {
  calls.add(callback);
  return () => calls.delete(callback);
}

function follow(world, params, event, callback) {
  const found = world.queries.find(params.parameters ?? params);
  found.follow();
  const call = { live: true, callback };
  found[event] = [...found[event], call];
  return () => {
    call.live = false;
    found[event] = found[event].filter((other) => other !== call);
  };
}

/**
 * The view of a list of terms. Each system has its own, so its walks only see its callbacks. The
 * first term with a known target or key gives a list to start from, and every target shares one
 * query for the other terms.
 */
function viewOf(world, params) {
  let node = world.system === undefined ? world.views : stepTo(world.views, world.system);
  let source;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (typeof param === 'function') node = stepTo(node, param);
    else if (
      source === undefined &&
      param.exact !== undefined &&
      param.relation[$internal].def.scope === undefined
    ) {
      source = param;
      node = stepTo(node, param.relation[$internal].held);
    } else node = next(node, param);
  }
  let walker = node.found;
  if (walker === undefined) {
    const terms = params.map((param) => (param === source ? param.relation[$internal].held : param));
    const found = world.queries.find(terms, world.system);
    node.found = walker = new Walker(world, found, terms);
    walker.view = new (found.tracks ? TrackingView : View)(world, found, walker);
  }
  const { query } = walker;
  if (source !== undefined && !query.tracks)
    return new SourcesView(world, query, walker, source.relation[$internal].def, source.target);
  if (query.tracks) query.consume();
  return walker.view;
}

/** Ends everything that lives here. The world entity goes last, and the hooks hear it all. */
function empty(world) {
  world.depth++;
  try {
    for (const entity of world.entities) if (entity !== world.entity) destroyNow(world, entity);
    destroyNow(world, world.entity);
    for (const archetype of [...world.archetypes.values()]) retire(world, archetype);
    world.commands.length = 0;
    space.layout++;
  } finally {
    leave(world);
    for (const page of world.pages) {
      space.owners[page] = undefined;
      space.freePages.push(page);
    }
  }
}

Object.assign(World.prototype, methods);

export function createWorld(...traits) {
  installEntityMethods();
  const world = new World();
  world.entity = world.spawn(IsExcluded);
  world.add(...traits);
  return world;
}

/* Entities */

const worldOf = (entity) => {
  const world = space.owners[(entity & ID) >>> 10];
  if (world === undefined)
    throw new Error(`Koota: [ENTITY_ALIVE] The entity does not exist. Entity ${entity}.`);
  return world;
};

/** Lets an entity, which is a number, find its world and carry the same methods. */
function installEntityMethods() {
  if (Object.hasOwn(Number.prototype, 'targetsFor')) return;
  const entityMethods = {
    id() {
      return this & ID;
    },
    generation() {
      return this >>> 24;
    },
    isAlive() {
      return isAlive(+this);
    },
    destroy() {
      space.owners[(this & ID) >>> 10]?.destroy(+this);
    },
    add(...args) {
      addTo(worldOf(this), +this, args);
    },
    remove(...args) {
      const world = space.owners[(this & ID) >>> 10];
      if (world !== undefined) removeFrom(world, +this, args);
    },
    targetFor(relation) {
      if (assertsEnabled) assertAlive(worldOf(this), +this);
      return targetFor(this, relation);
    },
    targetsFor(relation) {
      if (assertsEnabled) assertAlive(worldOf(this), +this);
      return targetsFor(this, relation);
    },
    has(trait) {
      if (assertsEnabled) assertAlive(worldOf(this), +this);
      return typeof trait === 'function'
        ? has(this, trait[$internal].def ?? trait[$internal])
        : hasPair(this, trait);
    },
    get(trait, out) {
      if (assertsEnabled) assertAlive(worldOf(this), +this);
      return read(this, trait, out);
    },
    set(trait, value) {
      if (assertsEnabled) assertAlive(worldOf(this), +this);
      write(space.owners[(this & ID) >>> 10], +this, trait, value);
    },
  };
  for (const name of ['upsert', 'markChanged', 'onAdd', 'onRemove', 'onChange', 'onTransition'])
    entityMethods[name] = function (...args) {
      return worldOf(this)[name](+this, ...args);
    };
  for (const name in entityMethods)
    Object.defineProperty(Number.prototype, name, {
      value: entityMethods[name],
      writable: true,
      configurable: true,
    });
}

/* Systems and actions */

export function system(work) {
  const scope = Symbol();
  return function (world, ...args) {
    const outer = world.system;
    world.system = scope;
    try {
      return work.call(this, world, ...args);
    } finally {
      world.system = outer;
    }
  };
}

let nextActions = 0;
export function createActions(initializer) {
  const made = new WeakMap();
  const actions = (world) => {
    let found = made.get(world);
    if (found === undefined) made.set(world, (found = initializer(world)));
    return found;
  };
  return Object.assign(actions, { initializer, id: nextActions++ });
}
