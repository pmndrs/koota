import type { DefinitionMeta, Query, Trait, TraitStorage, World } from '@koota/core';
import { $internal } from '@koota/core';
import {
  refreshActions,
  replaceableActions,
  type ActionChange,
} from '@koota/core/src/actions/replace';
import { prepareIdentifier } from '@koota/core/src/identifier/replace';
import { prepareMachine } from '@koota/core/src/machine/replace';
import { followQuery, replaceableQuery, withQueryInputs } from '@koota/core/src/query/replace';
import { IncompatibleEdit } from '@koota/core/src/replace';
import { replaceableRelation } from '@koota/core/src/relation/replace';
import { replaceableSystem } from '@koota/core/src/system/replace';
import { replaceableTrait } from '@koota/core/src/trait/replace';

type Factory = (...args: any[]) => any;
/** Preparation can reject the edit. A commit only publishes prepared state. */
type Commit = () => void;
type Binding = {
  kind: string;
  factory: Factory;
  args: any[];
  storage?: TraitStorage;
  value: any;
  prepare?: (input: any, label: string) => Commit;
  stage?: ReturnType<typeof replaceableActions>['stage'];
  query?: ReturnType<typeof replaceableQuery>;
};

type ModuleState = {
  bindings: Map<string, Binding>;
  cleanup: (() => void)[];
  /** Whether the console has named the module's other exports. */
  noted: boolean;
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

type HotContext = {
  data: { koota?: unknown };
  prune(fn: () => void): void;
  on?(event: string, listener: () => void): void;
  send?(event: string): void;
};

/** The declarations replaced since the last announcement, across every module of a save. */
const replaced = new Set<object>();

/** Vite tells every module when a save is applied. The first to hear of it speaks for them all. */
function announce() {
  if (replaced.size === 0) return;
  const definitions = [...replaced];
  replaced.clear();
  globalThis.dispatchEvent(new CustomEvent('koota:afterUpdate', { detail: { definitions } }));
}

/** Vite gives successive evaluations of one module the same data object. */
export function begin(hot: HotContext, url: string) {
  const previous = hot.data.koota as ModuleState | undefined;
  const state: ModuleState = { bindings: new Map(), cleanup: [], noted: previous?.noted ?? false };
  const claimed = new Set<Trait>();
  const changingTraits = new Set<Trait>();
  const commits: Commit[] = [];
  const preparations: (() => Commit)[] = [];
  const actions: ActionChange[] = [];
  const queries = new Map<ReturnType<typeof replaceableQuery>, Query>();
  const subscriptions: (() => void)[] = [];
  let incompatible: IncompatibleEdit | undefined;
  let changedImports: string[] | undefined;

  // The host can take over before Vite starts its normal full reload lifecycle.
  function restart(error: unknown, dependencies?: string[]) {
    if (!(error instanceof IncompatibleEdit) || !hot.send) throw error;
    const request = new CustomEvent('koota:beforeReload', {
      cancelable: true,
      detail: { url, reason: error.message, dependencies },
    });
    if (!globalThis.dispatchEvent(request)) return;
    console.warn(
      typeof document === 'undefined'
        ? '[koota] Restart the worker to apply this edit.'
        : '[koota] Restarting with a fresh world.',
      error.message
    );
    hot.send('koota:reload');
  }

  hot.on?.('vite:afterUpdate', announce);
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
          if (pending instanceof IncompatibleEdit) return pending;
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
      const label = `${name} in ${url.split('?')[0]}`;
      if (!old) {
        const definition = declare(kind, factory, args, storage);
        if (definition instanceof IncompatibleEdit) {
          incompatible = definition;
          return;
        }
        const binding: Binding = { kind, factory, args, storage, ...definition };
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
      if (old.kind !== kind || old.factory !== factory || old.storage !== storage) {
        incompatible = new IncompatibleEdit(`${label} changed factory or storage.`);
        return old.value;
      }
      const { query, prepare, stage } = old;
      if (query) {
        queries.set(query, factory(...args));
      } else if (!same(old.args, args)) {
        if (stage) actions.push((edit) => stage(args[0], label, edit));
        else if (prepare) preparations.push(() => prepare(args[0], label));
        else incompatible = new IncompatibleEdit(`${label} changed configuration.`);
        if (kind === 'trait') changingTraits.add(old.value);
        commits.push(() => {
          old.args = args;
          replaced.add(old.value);
        });
      }
      if (location) commits.push(() => Object.assign(old.value.meta.source, location));
      return old.value;
    };
  }

  return {
    wrap,
    query<T>(declare: () => T) {
      return withQueryInputs(queries, declare);
    },
    // One save can reach the world module through several of its imports. Vite reports each
    // in the same turn, so ask once for all of them.
    restartWorld(dependencies: string[] = []) {
      if (changedImports) return void changedImports.push(...dependencies);
      const changed = (changedImports = [...dependencies]);
      queueMicrotask(() => {
        changedImports = undefined;
        if (changed.length === 0) restart(new IncompatibleEdit('World initialization changed.'));
        else
          restart(
            new IncompatibleEdit(
              `World initialization depends on ${changed.join(', ')}, which changed.`
            ),
            changed
          );
      });
    },
    listen(world: World, method: keyof World & string) {
      if (incompatible) return () => () => {};
      const subscribe = world[method] as Factory;
      if (!world[$internal]) return subscribe.bind(world);
      return (...args: any[]) => {
        const callback = args.pop();
        if (typeof callback !== 'function' || args.some((arg) => arg == null))
          throw new TypeError(`[koota] Invalid ${method} subscription in ${url}.`);
        let stop: (() => void) | undefined;
        let cancelled = false;
        function start() {
          if (cancelled) return;
          // A listener of its own keeps this subscription apart from others of the same callback.
          const listener = (...values: any[]) => callback(...values);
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
        subscriptions.push(start);
        state.cleanup.push(cancel);
        return cancel;
      };
    },
    commit(others?: string[]) {
      if (incompatible) return restart(incompatible);
      if (previous) {
        for (const name of previous.bindings.keys()) {
          if (!state.bindings.has(name))
            return restart(new IncompatibleEdit(`${name} was removed or renamed in ${url}.`));
        }
      }
      try {
        for (const prepare of preparations) commits.push(prepare());
        withQueryInputs(queries, () =>
          refreshActions(actions, changingTraits.size > 0 || claimed.size > 0)
        );
      } catch (error) {
        return restart(error);
      }
      for (const publish of commits) publish();

      // Attaching a listener can permanently register traits. Wait for the new definitions.
      for (const [query, next] of queries) {
        if (!same(query.value.parameters, next.parameters)) replaced.add(query.value);
        query.replace(next);
      }
      try {
        for (const start of subscriptions) start();
      } catch (error) {
        for (const stop of state.cleanup.splice(0)) stop();
        throw error;
      }
      if (previous) for (const stop of previous.cleanup.splice(0)) stop();
      if (previous && others && !state.noted) {
        state.noted = true;
        console.warn(
          `[koota] ${url.split('?')[0]} also exports ${others.join(', ') || 'other values'}, so its edits pass to the modules that import it. Keep Koota declarations in a module that exports nothing else to update them in place.`
        );
      }
      hot.data.koota = state;
      for (const trait of changingTraits) {
        const listeners = trait[$internal].schemaListeners;
        if (listeners) for (const refresh of listeners) refresh();
      }
    },
  };
}
