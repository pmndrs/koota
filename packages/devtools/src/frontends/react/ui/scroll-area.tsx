import type { PointerEvent, ReactNode, RefObject } from 'react';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { getScale } from './get-scale';
import styles from './scroll-area.module.css';
import { KeptState } from './use-kept-state';

const ScrollContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

/** The viewport of the nearest scroll area. */
export function useScrollRef() {
  const ref = useContext(ScrollContext);
  if (!ref) throw new Error('useScrollRef must be used within a <ScrollArea>');
  return ref;
}

interface ScrollAreaProps {
  /** Tells it from others on its screen, to be as far down when the panel goes back there. */
  keptAs?: string;
  children: ReactNode;
}

/** Scrolls its content under a slim thumb that shows on hover and takes no space. */
export function ScrollArea({ keptAs, children }: ScrollAreaProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const grab = useRef({ y: 0, scrollTop: 0 });
  const kept = useContext(KeptState);

  useLayoutEffect(() => {
    if (!kept || keptAs === undefined) return;
    const viewport = viewportRef.current!;
    if (kept.has(keptAs)) viewport.scrollTop = kept.get(keptAs) as number;
    return () => {
      kept.set(keptAs, viewport.scrollTop);
    };
  }, [kept, keptAs]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current!;
    const thumb = thumbRef.current!;

    const update = () => {
      const { scrollTop, scrollHeight, clientHeight } = viewport;
      const height = Math.max(clientHeight ** 2 / scrollHeight, 18);
      const progress = scrollTop / (scrollHeight - clientHeight);
      thumb.hidden = scrollHeight <= clientHeight;
      thumb.style.height = `${height}px`;
      thumb.style.transform = `translateY(${progress * (clientHeight - height)}px)`;
    };

    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(contentRef.current!);
    viewport.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', update);
    };
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { y: e.clientY, scrollTop: viewportRef.current!.scrollTop };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const viewport = viewportRef.current!;
    const track = viewport.clientHeight - e.currentTarget.offsetHeight;
    const scrollable = viewport.scrollHeight - viewport.clientHeight;
    const moved = (e.clientY - grab.current.y) / getScale(viewport);
    viewport.scrollTop = grab.current.scrollTop + (moved / track) * scrollable;
  };

  return (
    <ScrollContext.Provider value={viewportRef}>
      <div className={styles.root}>
        <div ref={viewportRef} className={styles.viewport}>
          <div ref={contentRef} className={styles.content}>
            {children}
          </div>
        </div>
        <div
          ref={thumbRef}
          className={styles.thumb}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
        />
      </div>
    </ScrollContext.Provider>
  );
}
