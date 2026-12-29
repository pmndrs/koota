import { listen } from './element';
import { batch, createState } from './refresh';
import { Tooltip } from './tooltip';
import { type Child, onLeave, when } from './view';

/**
 * What there is to say about an element: its `data-tooltip`, or for one with `data-cut` its whole
 * text while there is no room for that.
 */
function getText(element: HTMLElement): string | undefined {
  const { tooltip, cut } = element.dataset;
  // What a button has opened says enough.
  if (tooltip) return element.getAttribute('aria-expanded') === 'true' ? undefined : tooltip;
  if (cut === undefined || element.scrollWidth <= element.clientWidth) return undefined;
  return cut || element.textContent;
}

function findAnchor(from: Element | null | undefined): HTMLElement | null {
  const element = from?.closest<HTMLElement>('[data-tooltip], [data-cut]');
  return !element || getText(element) ? (element ?? null) : findAnchor(element.parentElement);
}

/**
 * The tooltips of everything in the panel. The first one waits until the mouse has rested on it.
 * From then on each one shows at once, until the mouse has been off them for a moment.
 */
export function Tooltips(panel: HTMLElement): Child {
  const anchor = createState<HTMLElement | null>(null);
  const isOn = createState(false);
  const isFocused = createState(false);
  let title: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pointAt = (next: HTMLElement | null) => {
    const last = anchor();
    if (next === last) return;
    // The browser would show the title of the element, or else of one that it is in.
    if (last && title === null) last.removeAttribute('title');
    else if (last) last.title = title!;
    title = next && next.getAttribute('title');
    if (next) next.title = '';
    anchor.set(next);
  };

  const move = (next: HTMLElement | null) => {
    // Leaving counts once, or a mouse that keeps moving would put off the end.
    if (next || anchor()) {
      clearTimeout(timer);
      timer = setTimeout(() => batch(() => isOn.set(next !== null)), next ? 500 : 300);
    }
    pointAt(next);
    isFocused.set(false);
  };

  const follow = (e: MouseEvent) => move(findAnchor(e.target as Element));
  listen(panel, 'mousemove', follow);
  // The page can also move under a mouse that rests.
  listen(panel, 'mouseover', follow);
  listen(panel, 'mouseleave', () => move(null));
  listen(panel, 'focusin', (e) => {
    const target = e.target as HTMLElement;
    if (!target.dataset.tooltip || !target.matches(':focus-visible')) return;
    pointAt(target);
    isFocused.set(true);
  });
  listen(panel, 'focusout', () => {
    if (isFocused()) pointAt(null);
    isFocused.set(false);
  });
  onLeave(() => clearTimeout(timer));

  const getShown = () => {
    const element = anchor();
    if (!element || !(isOn() || isFocused())) return null;
    return element.isConnected && getText(element) ? element : null;
  };
  return when(getShown, (anchor) => Tooltip({ anchor }, () => getText(anchor) ?? ''));
}
