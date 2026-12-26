import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { cx } from './cx';
import styles from './page-stack.module.css';

/** A page that is no longer on screen. */
interface LeftPage {
  page: HTMLElement;
  height: number;
  /** An element is at its top again once it was taken off the page. */
  scrolled: (readonly [Element, number])[];
}

interface PageProps {
  onLeave: (left: LeftPage) => void;
  children: ReactNode;
}

function Page({ onLeave, children }: PageProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const page = ref.current!;
    return () => {
      const scrolled = [...page.querySelectorAll('*')]
        .filter((element) => element.scrollTop > 0)
        .map((element) => [element, element.scrollTop] as const);
      onLeave({ page, height: page.offsetHeight, scrolled });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} className={styles.page}>
      {children}
    </div>
  );
}

/**
 * Slides one page over another, or off it on the way back. The lines of the header stay on their
 * bar, where one fades into the other.
 */
function slide(stack: HTMLElement, layer: HTMLElement, left: LeftPage, isForward: boolean) {
  const next = stack.lastElementChild!;
  const { page, height, scrolled } = left;
  layer.className = cx(styles.left, isForward && styles.under);
  layer.inert = true;
  layer.replaceChildren(page);
  for (const [element, top] of scrolled) element.scrollTop = top;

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
    stack.animate({ height: [`${height}px`, `${stack.offsetHeight}px`] }, timing),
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
  page: string;
  /** Pages of one tab slide, and another tab shows at once. */
  tab: string;
  /** How many pages lead to this one. */
  depth: number;
  /** The line of the page in the header and what is below it. */
  children: ReactNode;
}

/** Shows one page at a time. A page that leads deeper slides in from the right, and out on the way back. */
export function PageStack({ page, tab, depth, children }: PageStackProps) {
  const stackRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const last = useRef({ tab, depth });
  const left = useRef<LeftPage | null>(null);

  useLayoutEffect(() => {
    const from = left.current;
    const { tab: lastTab, depth: lastDepth } = last.current;
    left.current = null;
    if (!from || tab !== lastTab || depth === lastDepth) return;
    if (!('animate' in from.page) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    return slide(stackRef.current!, layerRef.current!, from, depth > lastDepth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  useLayoutEffect(() => {
    last.current = { tab, depth };
  });

  return (
    <div ref={stackRef} className={styles.stack}>
      <div ref={layerRef} className={styles.left} />
      <Page key={page} onLeave={(page) => (left.current = page)}>
        {children}
      </Page>
    </div>
  );
}
