import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import type { ReactNode } from 'react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Empty } from './row';
import { useScrollRef } from './scroll-area';
import { KeptState } from './use-kept-state';

/** Offset of an element inside a scroll viewport, unaffected by transforms. */
function offsetWithin(element: HTMLElement, viewport: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node && node !== viewport) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

interface VirtualListProps<T> {
  items: readonly T[];
  keyOf: (item: T, index: number) => string | number;
  /** Renders one Row. */
  renderRow: (item: T) => ReactNode;
  emptyMessage: string;
  /** Whether some rows take several lines, so each has to be measured. A screen has one such list. */
  isUneven?: boolean;
  /** The item to bring into view, each time it is another one. */
  activeKey?: string | number | null;
}

/**
 * A list that only renders the rows in view, however many there are. It scrolls with the area
 * around it, so it can sit below other content.
 */
export function VirtualList<T>({
  items,
  keyOf,
  renderRow,
  emptyMessage,
  isUneven = false,
  activeKey = null,
}: VirtualListProps<T>) {
  const scrollRef = useScrollRef();
  const listRef = useRef<HTMLDivElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [scrollMargin, setScrollMargin] = useState(0);
  const kept = useContext(KeptState);

  // The area around the list is there one render later than what is in it. From then on anything
  // above the list can change its height.
  useLayoutEffect(() => {
    if (!isReady) return setIsReady(true);
    const viewport = scrollRef.current!;
    const update = () => {
      if (listRef.current) setScrollMargin(offsetWithin(listRef.current, viewport));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport.firstElementChild!);
    return () => observer.disconnect();
  }, [isReady, scrollRef]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    // The height of a row in the theme.
    estimateSize: () => 23,
    // A measured height belongs to its item, wherever others that come and go move it.
    ...(isUneven && {
      getItemKey: (index: number) => keyOf(items[index], index),
      // A screen can only be as far down as it was while its rows are as tall.
      initialMeasurementsCache: kept?.get('rows') as VirtualItem[] | undefined,
    }),
    overscan: 10,
    scrollMargin,
  });

  useLayoutEffect(() => {
    if (!isUneven) return;
    return () => {
      kept?.set('rows', virtualizer.takeSnapshot());
    };
  }, [isUneven, kept, virtualizer]);

  useEffect(() => {
    if (activeKey === null) return;
    const index = items.findIndex((item, i) => keyOf(item, i) === activeKey);
    if (index !== -1) virtualizer.scrollToIndex(index);
    // Items that come and go must not move the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  if (items.length === 0) return <Empty>{emptyMessage}</Empty>;

  // The rows in view follow each other in the page, so one that changes its height moves the others
  // at once. Only the room of the rows out of view is worked out.
  const rows = virtualizer.getVirtualItems();
  const above = rows.length > 0 ? rows[0].start - scrollMargin : 0;
  const below = rows.length > 0 ? rows[rows.length - 1].end - scrollMargin : 0;

  return (
    <div
      ref={listRef}
      style={{ paddingTop: above, paddingBottom: virtualizer.getTotalSize() - below }}
    >
      {rows.map(({ index }) => (
        <div
          key={keyOf(items[index], index)}
          ref={isUneven ? virtualizer.measureElement : undefined}
          data-index={index}
        >
          {renderRow(items[index])}
        </div>
      ))}
    </div>
  );
}
