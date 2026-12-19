import { $internal } from '../internal';
import type { World } from '../world/types';
import type { Query, QuerySubscriber } from './types';

type Stop = () => void;
type Follow = (next: Query, rollback: Stop[]) => Stop | undefined;
type QueryInputs = ReadonlyMap<ReturnType<typeof replaceableQuery>, Query>;
const followers = new WeakMap<Query, Set<Follow>>();
let inputs: QueryInputs | undefined;

/** Synchronous initializers can bind views to the new terms before the module commits. */
export function withQueryInputs(queries: QueryInputs, initialize: () => void) {
  const outer = inputs;
  inputs = queries;
  try {
    initialize();
  } finally {
    inputs = outer;
  }
}

/** Module subscriptions follow the declaration even when another module owns the listener. */
export function followQuery(
  world: World,
  method: 'onEnter' | 'onExit',
  key: Query,
  listener: QuerySubscriber
) {
  const listeners = followers.get(key);
  let stop = world[method](key, listener);
  if (!listeners) return stop;
  const ctx = world[$internal];
  const index = ctx.entityIndex;
  const follow: Follow = (next, rollback) => {
    // Reset and destroy discard the index and its subscriptions together.
    if (ctx.entityIndex !== index) {
      listeners.delete(follow);
      return;
    }
    const cancel = world[method](next, listener);
    rollback.push(cancel);
    return () => {
      stop();
      stop = cancel;
    };
  };
  listeners.add(follow);
  return () => {
    listeners.delete(follow);
    stop();
  };
}

/** Each declaration follows one immutable interned query at a time. */
export function replaceableQuery(current: Query) {
  function read(): Query {
    return inputs?.get(binding) ?? current;
  }
  const value: Query = {
    ...current,
    get id() {
      return read().id;
    },
    get hash() {
      return read().hash;
    },
    get parameters() {
      return read().parameters;
    },
  };
  const listeners = new Set<Follow>();
  followers.set(value, listeners);

  function prepare(next: Query, rollback: Stop[]) {
    if (next === current) return;
    // A different projection of the same membership already shares its subscriptions.
    const moves =
      next.id === current.id ? [] : Array.from(listeners, (follow) => follow(next, rollback));
    return () => {
      current = next;
      for (const move of moves) move?.();
    };
  }
  const binding = { value, prepare };
  return binding;
}
