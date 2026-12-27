import { flushSync } from 'react-dom';

/** Every view that is following the world. */
const views = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Runs the views and what they render, then rests for thirty times as long as that took. The panel
 * so keeps to a small part of the app's time, and falls behind in a huge world instead of slowing
 * it down.
 */
function run() {
  const start = performance.now();
  try {
    flushSync(() => {
      for (const refresh of views) refresh();
    });
  } finally {
    if (views.size > 0) wait(30 * (performance.now() - start));
  }
}

function wait(rest: number) {
  clearTimeout(timer);
  timer = setTimeout(run, Math.min(2000, Math.max(100, rest)));
}

/**
 * Calls a view up to ten times a second until it is stopped. One timer serves the whole panel, and
 * it only runs while a view is open.
 */
export function onTick(view: () => void): () => void {
  views.add(view);
  if (timer === undefined) wait(0);

  return () => {
    views.delete(view);
    if (views.size > 0) return;
    clearTimeout(timer);
    timer = undefined;
  };
}
