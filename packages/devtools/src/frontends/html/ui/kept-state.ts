import { createState, type State } from './refresh';
import { createContext } from './view';

/** What a screen keeps for when the panel goes back to it. */
export const KeptState = createContext<{ map: Map<string, unknown> } | null>(null);

/**
 * State that a screen still has when the panel goes back to it. No other on the screen has the same
 * key, and without one it is not kept.
 */
export function createKeptState<T>(key: string | undefined, initial: T): State<T> {
  const kept = KeptState.get();
  if (!kept || key === undefined) return createState(initial);
  const state = createState(kept.map.has(key) ? (kept.map.get(key) as T) : initial);
  const set = (value: T) => {
    kept.map.set(key, value);
    state.set(value);
  };
  kept.map.set(key, state());
  return Object.assign(() => state(), { set });
}
