import { act } from './ui/refresh';

const callbacks = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Lets everything that follows the app catch up and refreshes the page, then rests for thirty times
 * as long as that took. The panel so keeps to a small part of the app's time, and falls behind in a
 * huge world instead of slowing it down.
 */
function run() {
  const start = performance.now();
  try {
    act(() => {
      for (const callback of callbacks) callback();
    });
  } finally {
    if (callbacks.size > 0) wait(30 * (performance.now() - start));
  }
}

function wait(rest: number) {
  clearTimeout(timer);
  timer = setTimeout(run, Math.min(2000, Math.max(100, rest)));
}

/** Calls back before each refresh, up to ten times a second, until it is stopped. */
export function onTick(callback: () => void): () => void {
  callbacks.add(callback);
  if (timer === undefined) wait(0);

  return () => {
    callbacks.delete(callback);
    if (callbacks.size > 0) return;
    clearTimeout(timer);
    timer = undefined;
  };
}
