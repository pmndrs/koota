/** Every view that is following the world. */
const views = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/**
 * Calls a view ten times a second until it is stopped. One timer serves the whole panel, and it
 * only runs while a view is open.
 */
export function onTick(view: () => void): () => void {
  views.add(view);
  timer ??= setInterval(() => {
    for (const refresh of views) refresh();
  }, 100);

  return () => {
    views.delete(view);
    if (views.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}
