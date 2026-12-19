import type { DefinitionMeta, Query, Trait, TraitStorage, World } from '@koota/core';
import { $internal } from '@koota/core';
import { replaceableActions } from '@koota/core/src/actions/replace';
import { prepareIdentifier } from '@koota/core/src/identifier/replace';
import { prepareMachine } from '@koota/core/src/machine/replace';
import { followQuery, replaceableQuery } from '@koota/core/src/query/replace';
import { replaceableRelation } from '@koota/core/src/relation/replace';
import { replaceableSystem } from '@koota/core/src/system/replace';
import { replaceableTrait } from '@koota/core/src/trait/replace';

type Factory = (...args: any[]) => any;
/** Preparation can reject the edit. A commit only publishes prepared state. */
type Commit = () => void;
type Binding = {
  kind: string;
  factory: Factory | undefined;
  args: any[];
  storage?: TraitStorage;
  value: any;
  prepare?: (input: any, label: string, changingData: boolean) => Commit;
  query?: ReturnType<typeof replaceableQuery>;
};

type ModuleState = {
  bindings: Map<string, Binding>;
  cleanup: (() => void)[];
};

/** Literal options compare by value. A closure can change even when its source does not. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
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
    keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
  );
}

/** Vite gives successive evaluations of one module the same data object. */
export function begin(hot: { data: { koota?: unknown }; prune(fn: () => void): void }, url: string) {
  const previous = hot.data.koota as ModuleState | undefined;
  const state: ModuleState = { bindings: new Map(), cleanup: [] };
  const claimed = new Set<Trait>();
  const changingTraits = new Set<Trait>();
  const commits: Commit[] = [];
  const preparations: (() => Commit)[] = [];
  const initializers: (() => Commit)[] = [];
  const queries = new Map<ReturnType<typeof replaceableQuery>, Query>();
  const subscriptions: (() => void)[] = [];
  const rollback: (() => void)[] = [];
  let changingQueries = false;

  hot.prune(() => {
    const active = hot.data.koota as ModuleState | undefined;
    if (active) for (const stop of active.cleanup.splice(0)) stop();
  });

  function declare(kind: string, factory: Factory, args: any[], storage?: TraitStorage) {
    switch (kind) {
      case 'system':
        return replaceableSystem(args[0]);
      case 'createActions':
        return replaceableActions(args[0]);
      case 'trait':
        return replaceableTrait(args[0], storage);
      case 'relation':
        return replaceableRelation(args[0]);
      case 'createQuery': {
        const query = replaceableQuery(factory(...args));
        return { value: query.value, query };
      }
      case 'machine':
        if (previous) {
          const pending = prepareMachine(args[0], claimed);
          preparations.push(() => pending.prepare(changingTraits));
          return { value: pending.value };
        }
        break;
      case 'identifier':
        if (previous) {
          const pending = prepareIdentifier(args[0]);
          commits.push(pending.commit);
          return { value: pending.value };
        }
    }
    return { value: factory(...args) };
  }

  function wrap(
    name: string,
    kind: string,
    factory: Factory,
    location?: DefinitionMeta['source'],
    storage?: TraitStorage
  ) {
    return (...args: any[]) => {
      const old = previous?.bindings.get(name);
      const source = kind === 'setup' ? undefined : factory;
      const label = `[koota] ${name} in ${url}`;
      if (!old) {
        if (previous && (kind === 'setup' || kind === 'createWorld'))
          throw new Error(`${label} adds startup work. Reload to initialize a new world.`);
        const binding: Binding = {
          kind,
          factory: source,
          args,
          storage,
          ...declare(kind, factory, args, storage),
        };
        if (location) {
          const meta: DefinitionMeta = { name, source: location };
          Object.defineProperty(binding.value, 'meta', { value: meta });
          if (kind === 'relation' || kind === 'identifier')
            Object.defineProperty(binding.value[$internal].trait, 'meta', { value: meta });
        }
        if (binding.query) Object.freeze(binding.value);
        state.bindings.set(name, binding);
        return binding.value;
      }

      state.bindings.set(name, old);
      if (old.kind !== kind || old.factory !== source || old.storage !== storage)
        throw new Error(`${label} changed factory or storage. Keeping the previous definition.`);
      const { query, prepare } = old;
      if (query) {
        queries.set(query, factory(...args));
      } else if (!same(old.args, args)) {
        if (!prepare) throw new Error(`${label} changed. Keeping the previous definition.`);
        if (kind === 'trait') changingTraits.add(old.value);
        const queue = kind === 'createActions' ? initializers : preparations;
        queue.push(() => prepare(args[0], label, changingQueries || changingTraits.size > 0));
        commits.push(() => {
          old.args = args;
        });
      }
      if (location) commits.push(() => Object.assign(old.value.meta.source, location));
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
      if (!world[$internal]) return subscribe.bind(world);
      return (...args: any[]) => {
        const callback = args.pop();
        let stop: (() => void) | undefined;
        let cancelled = false;
        function start() {
          if (cancelled) return;
          // Each registration owns its callback, even if the user reuses a function.
          const listener = (...values: unknown[]) => callback(...values);
          stop =
            method === 'onEnter' || method === 'onExit'
              ? followQuery(world, method, args[0], listener)
              : subscribe.call(world, ...args, listener);
        }
        function cancel() {
          cancelled = true;
          stop?.();
          stop = undefined;
        }
        if (previous) subscriptions.push(start);
        else start();
        state.cleanup.push(cancel);
        return cancel;
      };
    },
    commit() {
      if (previous) {
        for (const name of previous.bindings.keys()) {
          if (!state.bindings.has(name))
            throw new Error(
              `[koota] ${name} was removed or renamed in ${url}. Keeping the previous definition.`
            );
        }
      }
      try {
        // Subscription setup may register traits. Migrate those worlds too.
        for (const start of subscriptions) start();
        for (const [query, next] of queries) {
          const publish = query.prepare(next, rollback);
          if (!publish) continue;
          changingQueries = true;
          commits.push(publish);
        }
        for (const prepare of initializers) commits.push(prepare());
        for (const prepare of preparations) commits.push(prepare());
      } catch (error) {
        for (const stop of rollback) stop();
        for (const stop of state.cleanup.splice(0)) stop();
        throw error;
      }
      for (const publish of commits) publish();
      if (previous) for (const stop of previous.cleanup.splice(0)) stop();
      hot.data.koota = state;
    },
  };
}
