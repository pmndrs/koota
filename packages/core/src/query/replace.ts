import { $internal, $querySnapshot } from '../internal';
import type { World } from '../world/types';
import type { Query, QuerySubscriber } from './types';

type Follow = (next: Query) => void;
type QueryInputs = ReadonlyMap<ReturnType<typeof replaceableQuery>, Query>;
const followers = new WeakMap<Query, Set<Follow>>();
let inputs: QueryInputs | undefined;

/** Query declarations and action initializers read the pending terms during a synchronous edit. */
export function withQueryInputs<T>(queries: QueryInputs, initialize: () => T): T {
  const outer = inputs;
  inputs = queries;
  try {
    return initialize();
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
  const follow: Follow = (next) => {
    // Reset and destroy discard the index and its subscriptions together.
    if (ctx.entityIndex !== index) {
      listeners.delete(follow);
      return;
    }
    const replacement = world[method](next, listener);
    stop();
    stop = replacement;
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
  Object.defineProperty(value, $querySnapshot, { get: read });
  followers.set(value, listeners);

  function replace(next: Query) {
    // A different projection of the same membership already shares its subscriptions.
    const moved = next.id !== current.id;
    current = next;
    if (moved) for (const follow of listeners) follow(next);
  }
  const binding = { value, replace };
  return binding;
}
