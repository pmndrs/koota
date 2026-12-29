import { KeptState } from './kept-state';
import { batch, createState, derive } from './refresh';
import { onLeave } from './view';

/** Where the rows of a list are, from the top of the list. */
export interface RowLayout {
  /** Where a row starts. The one after the last row starts where the list ends. */
  startOf: (index: number) => number;
  indexAt: (y: number) => number;
  /** Follows how tall a row is while it is on the page. */
  watch?: (row: HTMLElement, key: unknown) => void;
}

/** The height of a row in the theme. */
const ROW = 23;

export function createEvenRows(height = ROW): RowLayout {
  return {
    startOf: (index) => index * height,
    indexAt: (y) => Math.floor(y / height),
  };
}

/** For rows that are not all as tall. A screen has one such list. */
export function createUnevenRows(viewport: HTMLElement, getKeys: () => unknown[]): RowLayout {
  // A screen can only be as far down as it was while its rows are as tall.
  const kept = KeptState.get()?.map;
  const heights = (kept?.get('rows') ?? new Map()) as Map<unknown, number>;
  kept?.set('rows', heights);
  const version = createState(0);

  const getStarts = derive(
    () => [getKeys(), version()],
    (keys) => {
      const starts = [0];
      keys.forEach((key, i) => starts.push(starts[i] + (heights.get(key) ?? ROW)));
      return starts;
    }
  );

  const keys = new WeakMap<Element, unknown>();
  const observer = new ResizeObserver((entries) => {
    let above = 0;
    for (const { target } of entries) {
      const key = keys.get(target);
      const height = (target as HTMLElement).offsetHeight;
      const change = height - (heights.get(key) ?? ROW);
      if (height === 0 || change === 0) continue;
      const isAbove = target.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().top;
      if (isAbove) above += change;
      heights.set(key, height);
    }
    batch(() => version.set(version() + 1));
    // What is in view stays where it is.
    if (above !== 0) viewport.scrollTop += above;
  });
  onLeave(() => observer.disconnect());

  return {
    startOf: (index) => getStarts()[index],
    indexAt: (y) => {
      const after = getStarts().findIndex((start) => start > y);
      return after === -1 ? getKeys().length : after - 1;
    },
    watch: (row, key) => {
      keys.set(row, key);
      observer.observe(row);
      onLeave(() => observer.unobserve(row));
    },
  };
}
