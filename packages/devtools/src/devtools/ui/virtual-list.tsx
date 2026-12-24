import { useVirtualizer } from '@tanstack/react-virtual';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Empty } from './row';
import { useScrollRef } from './scroll-area';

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
  items: T[];
  keyOf: (item: T, index: number) => string | number;
  /** Renders one Row. */
  renderRow: (item: T) => ReactNode;
  emptyMessage: string;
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
  activeKey = null,
}: VirtualListProps<T>) {
  const scrollRef = useScrollRef();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    if (listRef.current) setScrollMargin(offsetWithin(listRef.current, scrollRef.current!));
  });

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    // The height of a row in the theme.
    estimateSize: () => 23,
    overscan: 10,
    scrollMargin,
  });

  useEffect(() => {
    if (activeKey === null) return;
    const index = items.findIndex((item, i) => keyOf(item, i) === activeKey);
    if (index !== -1) virtualizer.scrollToIndex(index);
    // Items that come and go must not move the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  if (items.length === 0) return <Empty>{emptyMessage}</Empty>;

  return (
    <div ref={listRef} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(({ index, start }) => (
        <div
          key={keyOf(items[index], index)}
          style={{ position: 'absolute', top: start - scrollMargin, width: '100%' }}
        >
          {renderRow(items[index])}
        </div>
      ))}
    </div>
  );
}
