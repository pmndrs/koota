import { createContext, useContext, useEffect, useState } from 'react';

/** What a screen keeps for when the panel goes back to it. */
export const KeptState = createContext<Map<string, unknown> | null>(null);

/**
 * State that a screen still has when the panel goes back to it. No other on the screen has the same
 * key, and without one it is not kept.
 */
export function useKeptState<T>(key: string | undefined, initial: T | (() => T)) {
  const kept = useContext(KeptState);
  const [value, setValue] = useState<T>(
    key !== undefined && kept?.has(key) ? (kept.get(key) as T) : initial
  );

  useEffect(() => {
    if (key !== undefined) kept?.set(key, value);
  }, [kept, key, value]);

  return [value, setValue] as const;
}
