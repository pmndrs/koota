import type { ActionRecord, ActionsInitializer, DefinitionMeta, Query, World } from '@koota/core';
import { $internal } from '@koota/core/src/internal';
import { isRequired } from '@koota/core/src/storage/schema';
import type { WorldContext } from '@koota/core/src/world/types';
import { prepareMigration } from './schema';

type Factory = (...args: any[]) => any;
type Binding = {
  kind: string;
  factory?: Factory;
  args: any[];
  storage?: string;
  value: any;
  prepareActions?: (initialize: ActionsInitializer<ActionRecord>, updates: (() => void)[]) => void;
};

type ModuleState = {
  bindings: Map<string, Binding>;
  cleanup: (() => void)[];
};

function same(a: unknown, b: unknown, kind: string): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'function' && typeof b === 'function') {
    // A trait field factory can capture a new default even when its source is unchanged.
    if (kind === 'trait') return false;
    return !($internal in a) && !($internal in b) && a.toString() === b.toString();
  }
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key), kind))
  );
}

/** The world owns the commands. An edit replaces their implementations together. */
function createHotActions(binding: Binding, factory: Factory) {
  const worlds = new Set<WeakRef<WorldContext>>();
  const instances = new WeakMap<ActionRecord, { world: World; replace(next: ActionRecord): void }>();

  binding.prepareActions = (initialize, updates) => {
    for (const ref of worlds) {
      // Reset and destroy both clear the world's action cache.
      const commands = ref.deref()?.actionInstances[binding.value.id];
      const instance = commands && instances.get(commands);
      if (!instance) {
        worlds.delete(ref);
        continue;
      }
      const next = initialize(instance.world);
      updates.push(() => instance.replace(next));
    }
  };

  return factory((world: World) => {
    const commands: ActionRecord = {};
    let current: ActionRecord;
    function replace(next: ActionRecord) {
      current = next;
      for (const name of Object.keys(commands)) {
        if (!Object.hasOwn(next, name)) delete commands[name];
      }
      for (const name of Object.keys(next)) {
        if (Object.hasOwn(commands, name)) continue;
        commands[name] = function (this: unknown, ...args) {
          return Reflect.apply(current[name], this === commands ? current : this, args);
        };
      }
    }
    const initialize = binding.args[0];
    replace(initialize(world));
    const ctx = world[$internal];
    worlds.add((ctx.ref ??= new WeakRef(ctx)));
    instances.set(commands, { world, replace });
    return commands;
  });
}

function isFactoryTrait(kind: string, args: unknown[]) {
  return kind === 'trait' && typeof args[0] === 'function' && !isRequired(args[0]);
}

function create(binding: Binding, factory: Factory) {
  const { kind, args, storage } = binding;
  if (kind === 'system') {
    // The scoped function also owns Koota's compiled query walks.
    return factory((...params: unknown[]) => {
      const run = binding.args[0];
      return run(...params);
    });
  }
  if (kind === 'createActions') return createHotActions(binding, factory);
  const value = isFactoryTrait(kind, args)
    ? factory(() => {
        const init = binding.args[0];
        return init();
      })
    : factory(...args);
  if (kind === 'createQuery') return { ...value };
  // Even a pinned trait can get new columns when its schema changes.
  if (kind === 'trait') value[$internal].schemaId = value.id;
  if (storage !== undefined) value.setStorage(storage);
  return value;
}

/** Vite gives successive evaluations of one module the same data object. */
export function begin(
  hot: { data: { koota?: ModuleState }; prune(fn: () => void): void },
  url: string
) {
  const previous: ModuleState | undefined = hot.data.koota;
  const state: ModuleState = {
    bindings: new Map(),
    cleanup: [],
  };
  const migrations: (() => () => void)[] = [];
  const updates: (() => void)[] = [];
  const queries = new Map<Query, Query>();
  const setup: (() => void)[] = [];

  function dispose() {
    for (const stop of state.cleanup.splice(0)) stop();
  }
  hot.prune(() => {
    const active: ModuleState | undefined = hot.data.koota;
    if (active) for (const stop of active.cleanup.splice(0)) stop();
  });

  function wrap(
    name: string,
    kind: string,
    factory: Factory,
    location?: DefinitionMeta['source'],
    storage?: string
  ) {
    return (...args: any[]) => {
      const old = previous?.bindings.get(name);
      const source = kind === 'setup' ? undefined : factory;
      if (!old) {
        const binding: Binding = { kind, factory: source, args, storage, value: undefined };
        binding.value = create(binding, factory);
        if (location) {
          const meta: DefinitionMeta = { name, source: location };
          Object.defineProperty(binding.value, 'meta', { value: meta });
          // World inspection sees the backing trait for relations and identifiers.
          if (kind === 'relation' || kind === 'identifier')
            Object.defineProperty(binding.value[$internal].trait, 'meta', { value: meta });
        }
        state.bindings.set(name, binding);
        return binding.value;
      }
      state.bindings.set(name, old);
      const label = `[koota] ${name} in ${url}`;
      if (old.kind !== kind || old.factory !== source || old.storage !== storage)
        throw new Error(`${label} changed factory or storage. Keeping the previous definition.`);
      if (
        kind === 'system' ||
        kind === 'createActions' ||
        (isFactoryTrait(kind, old.args) && isFactoryTrait(kind, args))
      ) {
        if (typeof args[0] !== 'function') throw new TypeError(`${label} needs a function.`);
        const prepare = old.prepareActions;
        if (prepare) setup.push(() => prepare(args[0], updates));
        updates.push(() => {
          old.args = args;
        });
      } else if (kind === 'createQuery') {
        const query = factory(...args);
        queries.set(old.value, query);
      } else if (!same(old.args, args, kind)) {
        if (kind !== 'trait') throw new Error(`${label} changed. Keeping the previous definition.`);
        migrations.push(() => prepareMigration(old.value, args[0], label));
        updates.push(() => {
          old.args = args;
        });
      }
      if (location) updates.push(() => Object.assign(old.value.meta.source, location));
      return old.value;
    };
  }

  return {
    wrap,
    once(name: string, setup: Factory) {
      return wrap(name, 'setup', setup)();
    },
    listen(world: World, method: keyof World) {
      const subscribe = world[method] as Factory;
      // A named import called world can also come from another library.
      if (!world[$internal]) return subscribe.bind(world);
      return (...args: any[]) => {
        const callback = args.pop();
        let stop: (() => void) | undefined;
        let cancelled = false;
        function start() {
          if (method === 'onEnter' || method === 'onExit') args[0] = queries.get(args[0]) ?? args[0];
          // Give each registration its own callback, even if the user reuses a function.
          if (!cancelled)
            stop = subscribe.call(world, ...args, (...values: unknown[]) => callback(...values));
        }
        function cancel() {
          cancelled = true;
          stop?.();
          stop = undefined;
        }
        if (previous) setup.push(start);
        else start();
        state.cleanup.push(cancel);
        return cancel;
      };
    },
    commit() {
      if (previous) {
        for (const [name, binding] of previous.bindings) {
          if (!state.bindings.has(name) && binding.kind !== 'setup') {
            throw new Error(
              `[koota] ${name} was removed or renamed in ${url}. Keeping the previous definition.`
            );
          }
        }
      }
      // Subscriptions and action initializers can register traits. Migrate those worlds too.
      let apply: (() => void)[];
      try {
        for (const start of setup) start();
        apply = migrations.map((prepare) => prepare());
      } catch (error) {
        dispose();
        throw error;
      }
      for (const migrate of apply) migrate();
      for (const [key, query] of queries) Object.assign(key, query);
      for (const update of updates) update();
      if (previous) for (const stop of previous.cleanup.splice(0)) stop();
      hot.data.koota = state;
    },
  };
}
