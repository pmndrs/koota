// A refresh brings the page up to date, all of it at once and in order. It follows on whatever a
// user does and on each tick of the clock.

/** What brings the views on the page up to date. */
const updates = new Set<() => void>();
let shown: (() => void)[] = [];
let isStale = false;
let isRefreshing = false;
/** How many handlers are running, since one can set off another. */
let depth = 0;
let refreshes = 0;
let readings = 0;

/** Runs an update with each refresh, until the function it returns is called. */
export function keepFresh(update: () => void): () => void {
  updates.add(update);
  isStale = true;
  return () => updates.delete(update);
}

/** Runs once the part that is being built is on the page, after what is inside of it. */
export function onShown(callback: () => void) {
  shown.push(callback);
}

function updateAll() {
  isStale = false;
  isRefreshing = true;
  refreshes++;
  try {
    for (const update of updates) update();
  } finally {
    isRefreshing = false;
  }
}

function refresh() {
  // What is new on the page can have more to show once it is there.
  for (let i = 0; (isStale || shown.length > 0) && i < 10; i++) {
    if (isStale) updateAll();
    const callbacks = shown;
    shown = [];
    for (const callback of callbacks) callback();
  }
}

/** Refreshes the page once it is done, if anything it shows has changed. */
export function batch(change: () => void) {
  // An input that a refresh takes off the page still says that it was left.
  if (isRefreshing) return;
  depth++;
  try {
    change();
    if (depth === 1 && isStale) refresh();
  } finally {
    depth--;
  }
}

/** Does something that can change anything, so all of it is read again. */
export function act(change: () => void) {
  batch(() => {
    try {
      change();
    } finally {
      readings++;
      isStale = true;
    }
  });
}

/** Has the page refreshed, at the end of the handler that runs or else in a moment. */
export function invalidate() {
  if (!isStale && depth === 0) queueMicrotask(() => batch(() => {}));
  isStale = true;
}

/** Reads something once for each refresh, for all that show it. */
export function once<T>(read: () => T): () => T {
  let last = -1;
  let value: T;
  return () => {
    // A handler can have changed what it reads.
    if (!isRefreshing) return read();
    if (last !== refreshes) value = read();
    last = refreshes;
    return value;
  };
}

/** Reads something once until the next time that everything is read again. */
export function oncePerReading<T>(read: () => T): () => T {
  let last = -1;
  let value: T;
  return () => {
    if (last !== readings) value = read();
    last = readings;
    return value;
  };
}

/** What was read, for a function that may leave out the last of it. */
type From<D> = D extends unknown[] ? D : never;

/** Works something out again only when any of what it comes from is another value. */
export function derive<D extends unknown[] | [], T>(
  read: () => D,
  compute: (...from: From<D>) => T
): () => T {
  let last: D | undefined;
  let value: T;
  return () => {
    const from = read();
    if (last === undefined || from.some((item, i) => !Object.is(item, last![i]))) {
      value = compute(...(from as From<D>));
      last = from;
    }
    return value;
  };
}

export interface State<T> {
  (): T;
  set: (value: T) => void;
}

/** A value of a view itself. Setting another one refreshes the page. */
export function createState<T>(initial: T): State<T> {
  let value = initial;
  const set = (next: T) => {
    if (Object.is(next, value)) return;
    value = next;
    invalidate();
  };
  return Object.assign(() => value, { set });
}
