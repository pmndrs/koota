import { h, listen } from './element';
import { getScale } from './get-scale';
import { KeptState } from './kept-state';
import { observeSize } from './observe-size';
import { onShown } from './refresh';
import styles from './scroll-area.module.css';
import { append, type Child, createContext, onLeave } from './view';

/** What scrolls in the nearest scroll area. */
export const Viewport = createContext<HTMLElement | null>(null);

interface ScrollAreaProps {
  /** Tells it from others on its screen, to be as far down when the panel goes back there. */
  keptAs?: string;
}

/** Scrolls its content under a slim thumb that shows on hover and takes no space. */
export function ScrollArea({ keptAs }: ScrollAreaProps, build: () => Child): HTMLElement {
  const content = h('div', { class: styles.content });
  const viewport = h('div', { class: styles.viewport, 'data-viewport': '' }, content);
  Viewport.give(viewport, () => append(content, build()));

  const kept = KeptState.get();
  if (kept && keptAs !== undefined) {
    onShown(() => {
      if (kept.map.has(keptAs)) viewport.scrollTop = kept.map.get(keptAs) as number;
    });
    onLeave(() => kept.map.set(keptAs, viewport.scrollTop));
  }

  let grab = { y: 0, scrollTop: 0 };
  const thumb = h('div', {
    class: styles.thumb,
    onpointerdown: (e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      grab = { y: e.clientY, scrollTop: viewport.scrollTop };
    },
    onpointermove: (e) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const track = viewport.clientHeight - e.currentTarget.offsetHeight;
      const scrollable = viewport.scrollHeight - viewport.clientHeight;
      const moved = (e.clientY - grab.y) / getScale(viewport);
      viewport.scrollTop = grab.scrollTop + (moved / track) * scrollable;
    },
  });

  const update = () => {
    const { scrollTop, scrollHeight, clientHeight } = viewport;
    const height = Math.max(clientHeight ** 2 / scrollHeight, 18);
    const progress = scrollTop / (scrollHeight - clientHeight);
    thumb.hidden = scrollHeight <= clientHeight;
    thumb.style.height = `${height}px`;
    thumb.style.transform = `translateY(${progress * (clientHeight - height)}px)`;
  };
  observeSize([viewport, content], update);
  listen(viewport, 'scroll', update, { passive: true });

  return h('div', { class: styles.root }, viewport, thumb);
}
