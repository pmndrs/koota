import { createKeptState } from '../ui/kept-state';

/** Keep a table open while it scrolls out of view or its detail page is in front. */
export function createExpandedTables(key: string) {
  const expanded = createKeptState<ReadonlySet<number>>(key, new Set());
  const toggle = (id: number) => {
    const next = new Set(expanded());
    if (!next.delete(id)) next.add(id);
    expanded.set(next);
  };
  return { expanded, toggle };
}
