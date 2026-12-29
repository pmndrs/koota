import { cx } from './cx';
import { h } from './element';
import styles from './page-stack.module.css';
import {
  type Child,
  createPart,
  endPart,
  getContexts,
  onLeave,
  onRefresh,
  refreshPart,
} from './view';

/** How far down everything in a page is. It is at its top again once it was taken off the page. */
function readScroll(page: HTMLElement) {
  return [...page.querySelectorAll('[data-viewport]')].map(
    (viewport) => [viewport, viewport.scrollTop] as const
  );
}

/**
 * Slides one page over another, or off it on the way back. The lines of the header stay on their
 * bar, where one fades into the other.
 */
function slide(next: Element, page: Element, layer: HTMLElement, isForward: boolean) {
  layer.className = cx(styles.left, isForward && styles.under) as string;
  layer.inert = true;

  const [upper, lower] = isForward ? [next, page] : [page, next];
  // A list of worlds has no line in the header. It is gone before the line of the other shows there.
  const [upperLine, lowerLine] = [upper, lower].map((page) =>
    page.childElementCount > 1 ? page.firstElementChild : null
  );
  const timing = { duration: 400, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
  /** Takes the frames of the way forward, which run the other way round on the way back. */
  const play = (element: Element, frames: Keyframe[]) => {
    if (!isForward) {
      frames.reverse();
      for (const frame of frames) {
        if (typeof frame.offset === 'number') frame.offset = 1 - frame.offset;
      }
    }
    return element.animate(frames, timing);
  };

  const animations = [
    play(upper.lastElementChild!, [{ transform: 'translateX(100%)' }, { transform: 'none' }]),
    play(lower.lastElementChild!, [
      { transform: 'none', opacity: 1 },
      ...(lowerLine ? [] : [{ opacity: 0, offset: 0.4 }]),
      { transform: 'translateX(-30%)', opacity: lowerLine ? 0.5 : 0 },
    ]),
  ];
  if (upperLine) {
    animations.push(
      play(upperLine, [
        { transform: 'translateX(50%)', opacity: 0 },
        { opacity: 0, offset: 0.4 },
        { transform: 'none', opacity: 1 },
      ])
    );
  }
  if (lowerLine) {
    animations.push(
      play(lowerLine, [
        { transform: 'none', opacity: 1 },
        { opacity: 0, offset: 0.55 },
        { transform: 'translateX(-25%)', opacity: 0 },
      ])
    );
  }

  const stop = () => {
    for (const animation of animations) animation.cancel();
    layer.replaceChildren();
  };
  animations[0].onfinish = stop;
  return stop;
}

interface PageStackProps {
  /** Tells the pages apart. */
  page: () => string;
  /** Pages of one path slide, and the start of another shows at once. */
  path: () => string;
  /** How many pages lead to this one. */
  depth: () => number;
}

/**
 * Shows one page at a time, which is its line in the header and what is below it. A page that leads
 * deeper slides in from the right, and out on the way back.
 */
export function PageStack(props: PageStackProps, build: () => Child): HTMLElement {
  const contexts = getContexts();
  const layer = h('div', { class: styles.left });
  const stack = h('div', { class: styles.stack }, layer);
  const read = () => ({ page: props.page(), path: props.path(), depth: props.depth() });
  const show = () => {
    const element = h('div', { class: styles.page });
    const part = createPart(contexts, build);
    element.append(part.content);
    stack.append(element);
    return { ...part, element };
  };

  let at = read();
  let shown = show();
  let stop = () => {};
  onRefresh(() => {
    const [from, left] = [at, shown];
    at = read();
    if (at.page === from.page) return refreshPart(shown);

    stop();
    endPart(left);
    const scrolled = readScroll(left.element);
    left.element.remove();
    shown = show();
    const slides =
      at.path === from.path &&
      at.depth !== from.depth &&
      'animate' in stack &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!slides) return;
    layer.replaceChildren(left.element);
    for (const [viewport, top] of scrolled) viewport.scrollTop = top;
    stop = slide(shown.element, left.element, layer, at.depth > from.depth);
  });
  onLeave(() => {
    stop();
    endPart(shown);
  });
  return stack;
}
