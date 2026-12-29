import { h, listen } from './element';
import { observeSize } from './observe-size';
import { createState, derive, onShown } from './refresh';
import { Empty } from './row';
import { createEvenRows, createUnevenRows } from './row-layout';
import { Viewport } from './scroll-area';
import { bind, type Child, each, type Live, when } from './view';

/** Offset of an element inside a scroll viewport, unaffected by transforms. */
function getOffset(element: HTMLElement, viewport: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node && node !== viewport) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

interface VirtualListProps<T> {
  /** They come as another array when any of them is another one. */
  items: () => readonly T[];
  keyOf: (item: T, index: number) => unknown;
  emptyMessage: Live<string>;
  /** Whether the rows are not all as tall, so each has to be measured. */
  isUneven?: boolean;
  /** For rows that are all as tall, and not as tall as in the theme. */
  rowHeight?: number;
  /** The item to bring into view, each time it is another one. */
  activeKey?: () => unknown;
}

/**
 * A list that only has the rows in view, however many there are. It scrolls with the area around
 * it, so it can sit below other content.
 */
export function VirtualList<T>(
  props: VirtualListProps<T>,
  buildRow: (item: T, live: () => T) => Child
): Child {
  const { items, emptyMessage } = props;
  return when(
    () => items().length > 0,
    () => Rows(props, buildRow),
    () => Empty(emptyMessage)
  );
}

function Rows<T>(
  { items, keyOf, isUneven, rowHeight, activeKey }: VirtualListProps<T>,
  buildRow: (item: T, live: () => T) => Child
): HTMLElement {
  const viewport = Viewport.get()!;
  const getKeys = derive(
    () => [items()],
    (items) => items.map(keyOf)
  );
  const layout = isUneven ? createUnevenRows(viewport, getKeys) : createEvenRows(rowHeight);

  // The rows on the page, with a few out of view on each side. There are none until there is room.
  const first = createState(0);
  const end = createState(0);
  const getShown = derive(
    () => [items(), first(), end()],
    (items, first, end) => items.slice(first, end)
  );
  const update = () => {
    const { scrollTop, clientHeight } = viewport;
    const top = scrollTop - getOffset(list, viewport);
    first.set(clientHeight && Math.max(0, layout.indexAt(top) - 10));
    // It is still zero for a list that starts far below.
    end.set(clientHeight && Math.max(0, layout.indexAt(top + clientHeight) + 11));
  };

  // They follow each other in the page, so one that changes its height moves the others at once.
  // Only the room of the rows out of view is worked out.
  const startOf = (index: number) => layout.startOf(Math.min(index, items().length));
  const list = h(
    'div',
    {
      style: {
        ...(rowHeight && { '--row-height': `${rowHeight}px` }),
        'overflow-anchor': 'none',
        'padding-top': () => `${startOf(first())}px`,
        'padding-bottom': () => `${startOf(items().length) - startOf(end())}px`,
      },
    },
    each(
      getShown,
      (item, i) => keyOf(item, first() + i),
      (item, live) => {
        if (!layout.watch) return buildRow(item, live);
        const row = h('div', {}, buildRow(item, live));
        layout.watch(row, keyOf(item, items().indexOf(item)));
        return row;
      }
    )
  );

  onShown(update);
  observeSize([viewport, viewport.firstElementChild!], update);
  listen(viewport, 'scroll', update, { passive: true });

  if (activeKey) {
    bind(activeKey, (key) => {
      const reveal = () => {
        const index = getKeys().indexOf(key);
        if (index === -1) return;
        const top = getOffset(list, viewport) + layout.startOf(index);
        const bottom = top + layout.startOf(index + 1) - layout.startOf(index);
        if (bottom > viewport.scrollTop + viewport.clientHeight) {
          viewport.scrollTop = bottom - viewport.clientHeight;
        } else if (top < viewport.scrollTop) {
          viewport.scrollTop = top;
        }
      };
      // Once the area is as far down as it was before.
      onShown(() => onShown(reveal));
    });
  }

  return list;
}
