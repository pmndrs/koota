/**
 * Tells which things to show as empty, from whether each one is right now. It takes two seconds
 * with nothing in it, so what fills and empties all the time does not flicker.
 */
export function createEmptyCheck<T>(): (item: T, isEmpty: boolean) => boolean {
  const lastFilled = new Map<T, number>();
  return (item, isEmpty) => {
    const now = performance.now();
    if (!isEmpty) lastFilled.set(item, now);
    return now - (lastFilled.get(item) ?? -Infinity) > 2000;
  };
}
